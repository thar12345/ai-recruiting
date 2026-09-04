"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  confirmStrategyChangeProposal,
  loadStrategyConversation,
  loadStrategyWorkspace,
  rejectStrategyChangeProposal,
  retryStrategyAgentTurn,
  submitStrategyAgentMessage,
  type ConfirmStrategyChangeProposalResult,
  type RejectStrategyChangeProposalResult,
  type RequestStrategyAgentTurnResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  normalizeStrategyAgentMemberMessage,
  strategyAgentMemberMessageMaximumCodePoints,
} from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  StrategyAgentActionErrorCode,
  StrategyAgentActionState,
  StrategyAgentOlderPageState,
  StrategyAgentProposalActionKeys,
} from "@/features/roles/strategy/strategy-agent-action-state";
import { projectStrategyAgentConversationPage } from "@/features/roles/strategy/strategy-agent-data";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const lowercaseSha256Pattern = /^[0-9a-f]{64}$/u;
const canonicalUuidSchema = z.string().regex(canonicalUuidPattern);
const checksumSchema = z.string().regex(lowercaseSha256Pattern);
const nullableUuidSchema = z
  .union([canonicalUuidSchema, z.literal("")])
  .transform((value) => (value === "" ? null : value));
const safeIntegerSchema = z
  .string()
  .max(16)
  .regex(/^(?:0|[1-9][0-9]*)$/u)
  .transform(Number)
  .refine(Number.isSafeInteger);
const positiveSafeIntegerSchema = safeIntegerSchema.refine(
  (value) => value >= 1,
);

const exactBaseShape = {
  expectedCompanyBrainVersionId: canonicalUuidSchema,
  expectedContentChecksum: checksumSchema,
  expectedCurrentVersionId: canonicalUuidSchema,
  expectedRoleBrainVersionId: canonicalUuidSchema,
  expectedRootLockVersion: safeIntegerSchema,
  idempotencyKey: canonicalUuidSchema,
  roleId: canonicalUuidSchema,
} as const;

const submitSchema = z
  .object({
    ...exactBaseShape,
    conversationId: nullableUuidSchema,
    // Bound raw multipart input before the canonical code-point validation.
    message: z.string().max(strategyAgentMemberMessageMaximumCodePoints * 2),
  })
  .strict();
const retrySchema = z
  .object({ ...exactBaseShape, terminalJobId: canonicalUuidSchema })
  .strict();
const rejectSchema = z
  .object({
    idempotencyKey: canonicalUuidSchema,
    proposalChecksum: checksumSchema,
    proposalId: canonicalUuidSchema,
    roleId: canonicalUuidSchema,
  })
  .strict();
const confirmSchema = rejectSchema
  .extend({
    expectedContentChecksum: checksumSchema,
    expectedCurrentVersionId: canonicalUuidSchema,
    expectedRootLockVersion: safeIntegerSchema,
    warningAcknowledged: z
      .enum(["false", "true"])
      .transform((value) => value === "true"),
  })
  .strict();
const olderPageSchema = z
  .object({
    beforeMessageId: canonicalUuidSchema,
    beforeSequenceNumber: positiveSafeIntegerSchema,
    roleId: canonicalUuidSchema,
  })
  .strict();

const submitKeys = new Set([
  ...Object.keys(exactBaseShape),
  "conversationId",
  "message",
]);
const retryKeys = new Set([...Object.keys(exactBaseShape), "terminalJobId"]);
const rejectKeys = new Set([
  "idempotencyKey",
  "proposalChecksum",
  "proposalId",
  "roleId",
]);
const confirmKeys = new Set([
  ...rejectKeys,
  "expectedContentChecksum",
  "expectedCurrentVersionId",
  "expectedRootLockVersion",
  "warningAcknowledged",
]);
const olderPageKeys = new Set([
  "beforeMessageId",
  "beforeSequenceNumber",
  "roleId",
]);

function exactInput(formData: FormData, keys: ReadonlySet<string>): unknown {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  return Object.fromEntries(submitted.map((key) => [key, formData.get(key)]));
}

function failed(
  code: StrategyAgentActionErrorCode,
  correlationId: string,
): StrategyAgentActionState {
  return Object.freeze({ code, correlationId, status: "error" });
}

function commandErrorCode(
  error: Extract<RequestStrategyAgentTurnResult, { ok: false }>["error"],
): StrategyAgentActionErrorCode {
  switch (error.code) {
    case "strategy_agent_active":
      return "active";
    case "strategy_agent_conversation_conflict":
    case "strategy_agent_conflict":
      return "conflict";
    case "strategy_agent_history_integrity_failed":
      return "unavailable";
    case "strategy_agent_input_too_large":
      return "input_too_large";
    case "strategy_agent_invalid_request":
      return "invalid";
    case "strategy_agent_prompt_unavailable":
      return "prompt_unavailable";
    case "strategy_agent_rate_limited":
      return "rate_limited";
    case "strategy_agent_retry_unavailable":
      return "not_retryable";
    case "strategy_agent_role_not_found":
      return "not_found";
    case "strategy_agent_stale":
      return "stale";
    case "strategy_agent_unavailable":
      return "unavailable";
    case "strategy_agent_forbidden":
      redirect("/not-authorized");
  }
}

function proposalErrorCode(
  error: Extract<
    ConfirmStrategyChangeProposalResult | RejectStrategyChangeProposalResult,
    { ok: false }
  >["error"],
): StrategyAgentActionErrorCode {
  switch (error.code) {
    case "strategy_proposal_already_terminal":
      return "proposal_not_pending";
    case "strategy_proposal_conflict":
      return "conflict";
    case "strategy_proposal_invalid_content":
      return "invalid_content";
    case "strategy_proposal_invalid_request":
      return "invalid";
    case "strategy_proposal_not_found":
    case "strategy_proposal_role_not_found":
      return "not_found";
    case "strategy_proposal_warning_acknowledgement_required":
      return "warning_acknowledgement_required";
    case "strategy_proposal_forbidden":
      redirect("/not-authorized");
  }
}

async function execute<T>(
  run: (database: Database, correlationId: string) => Promise<T>,
  failureMessage: string,
): Promise<Readonly<{ correlationId: string; result: T | null }>> {
  const correlationId = randomUUID();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return Object.freeze({
      correlationId,
      result: await run(database, correlationId),
    });
  } catch {
    webLogger.error({ correlation_id: correlationId }, failureMessage);
    return Object.freeze({ correlationId, result: null });
  } finally {
    await database?.close().catch(() => undefined);
  }
}

function finishTurn(
  execution: Readonly<{
    correlationId: string;
    result: RequestStrategyAgentTurnResult | null;
  }>,
  roleId: string,
  kind: "retried" | "submitted",
  actionKey: string,
): StrategyAgentActionState {
  const { correlationId, result } = execution;
  if (result === null) return failed("unavailable", correlationId);
  if (!result.ok) {
    webLogger.warn(
      { correlation_id: correlationId, error_code: result.error.code },
      "strategy_agent_command_rejected",
    );
    return failed(commandErrorCode(result.error), correlationId);
  }
  scheduleCommittedOutboxWake({
    correlationId: result.turn.correlationId,
    outboxEventId: result.turn.outboxEventId,
  });
  revalidatePath(`/roles/${roleId}/sourcing`);
  return Object.freeze({ actionKey, kind, status: "success" });
}

/** Persist one exact Member message before best-effort A4 outbox wake-up. */
export async function submitStrategyAgentMessageAction(
  _previousState: StrategyAgentActionState,
  formData: FormData,
): Promise<StrategyAgentActionState> {
  const actor = await requireActiveMember();
  const parsed = submitSchema.safeParse(exactInput(formData, submitKeys));
  const message = parsed.success
    ? normalizeStrategyAgentMemberMessage(parsed.data.message)
    : null;
  if (!parsed.success || message === null) {
    const correlationId = randomUUID();
    webLogger.warn(
      { correlation_id: correlationId },
      "strategy_agent_message_form_rejected",
    );
    return failed("invalid", correlationId);
  }

  const execution = await execute(
    (database, correlationId) =>
      submitStrategyAgentMessage(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId,
        expectedCompanyBrainVersionId:
          parsed.data.expectedCompanyBrainVersionId,
        expectedContentChecksum: parsed.data.expectedContentChecksum,
        expectedCurrentVersionId: parsed.data.expectedCurrentVersionId,
        expectedRoleBrainVersionId: parsed.data.expectedRoleBrainVersionId,
        expectedRootLockVersion: parsed.data.expectedRootLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        conversationId: parsed.data.conversationId,
        message,
        roleId: parsed.data.roleId,
      }),
    "strategy_agent_message_command_unavailable",
  );
  return finishTurn(
    execution,
    parsed.data.roleId,
    "submitted",
    parsed.data.idempotencyKey,
  );
}

/** Retry only the exact eligible terminal turn before best-effort wake-up. */
export async function retryStrategyAgentTurnAction(
  _previousState: StrategyAgentActionState,
  formData: FormData,
): Promise<StrategyAgentActionState> {
  const actor = await requireActiveMember();
  const parsed = retrySchema.safeParse(exactInput(formData, retryKeys));
  if (!parsed.success) {
    const correlationId = randomUUID();
    webLogger.warn(
      { correlation_id: correlationId },
      "strategy_agent_retry_form_rejected",
    );
    return failed("invalid", correlationId);
  }
  const execution = await execute(
    (database, correlationId) =>
      retryStrategyAgentTurn(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId,
        expectedCompanyBrainVersionId:
          parsed.data.expectedCompanyBrainVersionId,
        expectedContentChecksum: parsed.data.expectedContentChecksum,
        expectedCurrentVersionId: parsed.data.expectedCurrentVersionId,
        expectedRoleBrainVersionId: parsed.data.expectedRoleBrainVersionId,
        expectedRootLockVersion: parsed.data.expectedRootLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        roleId: parsed.data.roleId,
        terminalJobId: parsed.data.terminalJobId,
      }),
    "strategy_agent_retry_command_unavailable",
  );
  return finishTurn(
    execution,
    parsed.data.roleId,
    "retried",
    parsed.data.idempotencyKey,
  );
}

/** Apply the exact durable proposal; proposal decisions do not wake an outbox. */
export async function confirmStrategyChangeProposalAction(
  _previousState: StrategyAgentActionState,
  formData: FormData,
): Promise<StrategyAgentActionState> {
  const actor = await requireActiveMember();
  const parsed = confirmSchema.safeParse(exactInput(formData, confirmKeys));
  if (!parsed.success) {
    return failed("invalid", randomUUID());
  }
  const execution = await execute(
    (database, correlationId) =>
      confirmStrategyChangeProposal(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId,
        expectedContentChecksum: parsed.data.expectedContentChecksum,
        expectedCurrentVersionId: parsed.data.expectedCurrentVersionId,
        expectedRootLockVersion: parsed.data.expectedRootLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        proposalChecksum: parsed.data.proposalChecksum,
        proposalId: parsed.data.proposalId,
        roleId: parsed.data.roleId,
        warningAcknowledged: parsed.data.warningAcknowledged,
      }),
    "strategy_agent_proposal_confirm_unavailable",
  );
  if (execution.result === null) {
    return failed("unavailable", execution.correlationId);
  }
  if (!execution.result.ok) {
    return failed(
      proposalErrorCode(execution.result.error),
      execution.correlationId,
    );
  }
  revalidatePath(`/roles/${parsed.data.roleId}/sourcing`);
  const kind =
    execution.result.resolution.proposalStatus === "confirmed"
      ? ("confirmed" as const)
      : execution.result.resolution.proposalStatus === "no_change"
        ? ("proposal_no_change" as const)
        : ("proposal_stale" as const);
  return Object.freeze({
    actionKey: parsed.data.idempotencyKey,
    kind,
    status: "success",
  });
}

/** Reject the exact durable proposal; no Strategy version or outbox is added. */
export async function rejectStrategyChangeProposalAction(
  _previousState: StrategyAgentActionState,
  formData: FormData,
): Promise<StrategyAgentActionState> {
  const actor = await requireActiveMember();
  const parsed = rejectSchema.safeParse(exactInput(formData, rejectKeys));
  if (!parsed.success) {
    return failed("invalid", randomUUID());
  }
  const execution = await execute(
    (database, correlationId) =>
      rejectStrategyChangeProposal(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId,
        idempotencyKey: parsed.data.idempotencyKey,
        proposalChecksum: parsed.data.proposalChecksum,
        proposalId: parsed.data.proposalId,
        roleId: parsed.data.roleId,
      }),
    "strategy_agent_proposal_reject_unavailable",
  );
  if (execution.result === null) {
    return failed("unavailable", execution.correlationId);
  }
  if (!execution.result.ok) {
    return failed(
      proposalErrorCode(execution.result.error),
      execution.correlationId,
    );
  }
  revalidatePath(`/roles/${parsed.data.roleId}/sourcing`);
  return Object.freeze({
    actionKey: parsed.data.idempotencyKey,
    kind: "rejected",
    status: "success",
  });
}

/** Load one protected historical page scoped to the current Role. */
export async function loadOlderStrategyAgentMessagesAction(
  formData: FormData,
): Promise<StrategyAgentOlderPageState> {
  const actor = await requireActiveMember();
  const parsed = olderPageSchema.safeParse(exactInput(formData, olderPageKeys));
  const correlationId = randomUUID();
  if (!parsed.success) {
    return Object.freeze({ correlationId, status: "error" });
  }
  const execution = await execute(
    (database) =>
      Promise.all([
        loadStrategyConversation(database, {
          actorAuthUserId: actor.authUserId,
          actorMemberId: actor.id,
          beforeMessageId: parsed.data.beforeMessageId,
          beforeSequenceNumber: parsed.data.beforeSequenceNumber,
          roleId: parsed.data.roleId,
        }),
        loadStrategyWorkspace(database, {
          actorAuthUserId: actor.authUserId,
          actorMemberId: actor.id,
          roleId: parsed.data.roleId,
        }),
      ] as const),
    "strategy_agent_history_load_unavailable",
  );
  if (execution.result === null) {
    return Object.freeze({
      correlationId: execution.correlationId,
      status: "error",
    });
  }
  const [conversationResult, workspaceResult] = execution.result;
  if (!conversationResult.ok || !workspaceResult.ok) {
    if (
      (!conversationResult.ok &&
        conversationResult.error.kind === "forbidden") ||
      (!workspaceResult.ok && workspaceResult.error.kind === "forbidden")
    ) {
      redirect("/not-authorized");
    }
    return Object.freeze({
      correlationId: execution.correlationId,
      status: "error",
    });
  }
  const page = projectStrategyAgentConversationPage(
    parsed.data.roleId,
    conversationResult.conversation,
    workspaceResult.workspace,
  );
  const canResolveProposals =
    workspaceResult.workspace.company.status === "active" &&
    workspaceResult.workspace.role.status !== "archived";
  const proposalActionKeys: StrategyAgentProposalActionKeys = Object.freeze(
    Object.fromEntries(
      canResolveProposals
        ? page.messages.flatMap((message) =>
            message.proposal?.status === "pending"
              ? [
                  [
                    message.proposal.id,
                    Object.freeze({
                      confirm: randomUUID(),
                      reject: randomUUID(),
                    }),
                  ],
                ]
              : [],
          )
        : [],
    ),
  );
  return Object.freeze({
    page,
    proposalActionKeys,
    status: "success",
  });
}
