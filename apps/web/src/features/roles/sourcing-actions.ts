"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  archiveSourcingChatThread,
  activateRoleForSourcing,
  createSourcingChatThread,
  loadRoleSourcingActivation,
  loadSourcingWorkspace,
  renameSourcingChatThread,
  requestSourcingChatTurn,
  requestSourcingRun,
  requestSourcingRunRescore,
  restoreSourcingChatThread,
  setSourcingStrategyApproval,
  stopSourcingChatTurn,
  stopSourcingRun,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  isSourcingChecklistV2Spec,
  sourcingChatAnswersSchema,
  sourcingRunDefaultCostCapMicroUsd,
  type SourcingChatAnswer,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { refresh } from "next/cache";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  SourcingActivationActionState,
  SourcingApprovalActionState,
  SourcingChatActionState,
  SourcingChatAnswerActionState,
  SourcingChatStopActionState,
  SourcingProposalApproveActionState,
  SourcingRunActionState,
  SourcingRescoreActionState,
  SourcingRunStopActionState,
  SourcingThreadActionState,
} from "@/features/roles/sourcing-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

/**
 * The Sourcing tab's server actions. The browser posts identifiers and the
 * Member's own words only -- never a spec: each command re-reads what it needs
 * and calls a guarded door, which re-checks it under lock.
 */

const maximumPostgresBigint = BigInt("9223372036854775807");
const decimalLockPattern = /^(?:0|[1-9][0-9]{0,18})$/u;
// The range check runs after a failed pattern too, and `BigInt` throws on a
// string that is not a number, so the refinement tests the pattern itself.
const decimalLockSchema = z
  .string()
  .refine(
    (value) =>
      decimalLockPattern.test(value) && BigInt(value) <= maximumPostgresBigint,
  );

const activationInputSchema = z
  .object({
    roleId: z.uuid(),
    roleLockVersion: decimalLockSchema,
    timeZone: z.string().min(1).max(255),
    companyId: z.uuid(),
    roleBrainVersionId: z.uuid(),
    companyBrainVersionId: z.union([z.literal(""), z.uuid()]),
    strategyId: z.uuid(),
    strategyVersionId: z.uuid(),
    strategyLockVersion: decimalLockSchema,
    idempotencyKey: z.uuid(),
  })
  .strict();

/** The posted view fence is passed unchanged to the protected transition. */
export async function activateRoleForSourcingAction(
  _previousState: SourcingActivationActionState,
  formData: FormData,
): Promise<SourcingActivationActionState> {
  const actor = await requireActiveMember();
  const input = activationInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "roleId",
        "roleLockVersion",
        "timeZone",
        "companyId",
        "roleBrainVersionId",
        "companyBrainVersionId",
        "strategyId",
        "strategyVersionId",
        "strategyLockVersion",
        "idempotencyKey",
      ]),
    ),
  );
  if (!input.success)
    return Object.freeze({ status: "error", code: "invalid-request" });
  const data = input.data;
  const result = await executeSourcingCommand((database) =>
    activateRoleForSourcing(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: data.roleId,
      expectedRoleLockVersion: BigInt(data.roleLockVersion),
      reviewedTimeZone: data.timeZone,
      expectedCompanyId: data.companyId,
      expectedRoleBrainVersionId: data.roleBrainVersionId,
      expectedCompanyBrainVersionId: data.companyBrainVersionId || null,
      expectedStrategyId: data.strategyId,
      expectedStrategyVersionId: data.strategyVersionId,
      expectedStrategyLockVersion: BigInt(data.strategyLockVersion),
      idempotencyKey: data.idempotencyKey,
      correlationId: randomUUID(),
    }),
  );
  if (result === null)
    return Object.freeze({ status: "error", code: "unavailable" });
  if (result.outcome === "actor_forbidden") return redirect("/not-authorized");
  if (result.outcome === "activated" || result.outcome === "replayed") {
    refresh();
    return Object.freeze({ status: "success" });
  }
  if (result.outcome === "conflict") {
    refresh();
  }
  const codes = {
    invalid_request: "invalid-request",
    conflict: "conflict",
    role_not_found: "not-found",
    role_inactive: "role-inactive",
    company_inactive: "company-inactive",
    time_zone_missing: "time-zone-missing",
    role_brain_not_approved: "role-brain-not-approved",
    strategy_not_approved: "strategy-not-approved",
    strategy_empty: "strategy-empty",
  } as const;
  return Object.freeze({ status: "error", code: codes[result.outcome] });
}
function exactFormData(
  formData: FormData,
  expectedKeys: ReadonlySet<string>,
): Record<string, FormDataEntryValue> | null {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== expectedKeys.size ||
    keys.some(
      (key) => !expectedKeys.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }

  return Object.fromEntries(keys.map((key) => [key, formData.get(key)!]));
}

async function executeSourcingCommand<T>(
  operation: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await operation(database);
    await database.close();
    return result;
  } catch {
    await database?.close().catch(() => undefined);
    return null;
  }
}

type SourcingSession = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

const approvalInputSchema = z
  .object({
    approved: z.enum(["false", "true"]),
    lockVersion: z.union([z.literal(""), decimalLockSchema]),
    roleId: z.uuid(),
    /** PRO-327. The chat whose current version is approved or withdrawn. */
    threadId: z.uuid(),
    versionId: z.uuid(),
  })
  .strict();

function approvalState(
  value: Exclude<SourcingApprovalActionState, { status: "idle" }>,
): SourcingApprovalActionState {
  return Object.freeze(value);
}

/**
 * Approve, or withdraw approval of, the Role's exact current strategy
 * version.
 *
 * The button is one form with an inverted hidden `approved` field, so a
 * conflict -- someone else's edit or chat turn landed first -- refreshes
 * the page exactly like a chip removal's does, before the CPL is told
 * anything: the card they see next already reflects who actually won.
 */
export async function setSourcingStrategyApprovalAction(
  _previousState: SourcingApprovalActionState,
  formData: FormData,
): Promise<SourcingApprovalActionState> {
  const actor = await requireActiveMember();
  const input = approvalInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["approved", "lockVersion", "roleId", "threadId", "versionId"]),
    ),
  );
  if (!input.success) {
    return approvalState({ code: "invalid-request", status: "error" });
  }

  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const result = await executeSourcingCommand(async (database) => {
    return setSourcingStrategyApproval(database, {
      ...session,
      approved: input.data.approved === "true",
      correlationId: randomUUID(),
      expectedCurrentVersionId: input.data.versionId,
      expectedLockVersion:
        input.data.lockVersion === "" ? null : BigInt(input.data.lockVersion),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
    });
  });
  if (result === null)
    return approvalState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_workspace_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_workspace_conflict":
        // A concurrent edit or approval landed first: refresh so the CPL sees
        // the version and pointer that are actually current.
        refresh();
        return approvalState({ code: "conflict", status: "error" });
      case "sourcing_workspace_role_locked":
        return approvalState({ code: "role-locked", status: "error" });
      case "sourcing_workspace_role_brain_not_approved":
        return approvalState({
          code: "role-brain-not-approved",
          status: "error",
        });
      case "sourcing_workspace_role_not_found":
      case "sourcing_workspace_thread_not_found":
        return approvalState({ code: "not-found", status: "error" });
      case "sourcing_workspace_thread_archived":
        refresh();
        return approvalState({ code: "conflict", status: "error" });
      case "sourcing_workspace_strategy_empty":
        return approvalState({ code: "strategy-empty", status: "error" });
      case "sourcing_workspace_run_active":
        return approvalState({ code: "run-active", status: "error" });
      case "sourcing_workspace_invalid_spec":
        return approvalState({ code: "invalid-request", status: "error" });
    }
  }

  refresh();
  return approvalState({
    approved: result.outcome === "approved",
    status: "success",
  });
}

const approveProposalInputSchema = z
  .object({
    idempotencyKey: z.uuid(),
    /** The strategy's lock version the card was drawn with. */
    lockVersion: decimalLockSchema,
    roleId: z.uuid(),
    /** The Role's lock version when the card was drawn for a draft Role; empty
     * for an active one. */
    roleLockVersion: z.union([z.literal(""), decimalLockSchema]),
    /** PRO-327. The chat whose proposal is approved. */
    threadId: z.uuid(),
    /** The zone the Member chose for a draft Role; empty for an active one. */
    timeZone: z.string().max(255),
    /** The version the card shows: the only one this action approves. */
    versionId: z.uuid(),
  })
  .strict();

function proposalApproveState(
  value: Exclude<SourcingProposalApproveActionState, { status: "idle" }>,
): SourcingProposalApproveActionState {
  return Object.freeze(value);
}

type ProposalApproveFlow =
  | Readonly<{ step: "activation_read"; outcome: string }>
  | Readonly<{
      step: "approval";
      approval: Extract<
        Awaited<ReturnType<typeof setSourcingStrategyApproval>>,
        { ok: false }
      >;
    }>
  | Readonly<{
      step: "activation";
      outcome: Exclude<
        Awaited<ReturnType<typeof activateRoleForSourcing>>["outcome"],
        "activated" | "replayed"
      >;
    }>
  | Readonly<{
      step: "run";
      run: Awaited<ReturnType<typeof requestSourcingRun>>;
    }>
  | Readonly<{ step: "time_zone_missing" }>;

const activationFailureReasons = {
  company_inactive: "company-inactive",
  conflict: "conflict",
  invalid_request: "conflict",
  role_brain_not_approved: "role-brain-not-approved",
  role_inactive: "role-inactive",
  strategy_empty: "strategy-not-approved",
  strategy_not_approved: "strategy-not-approved",
  time_zone_missing: "time-zone-missing",
} as const;

/**
 * Approve the proposal card's exact version, activate a draft Role, and start
 * the search, in one action.
 *
 * The browser posts the version the card shows and the lock version it was
 * drawn with, so a newer version or a concurrent approval is refused at the
 * door rather than approving something the Member did not read. The three
 * steps run in the one order the doors accept -- approve, activate, request --
 * each re-checked under its own lock. A later step can be refused after an
 * earlier one landed; the page is then refreshed so the card reads what is
 * stored, and the error names only the step that failed. A draft Role's time
 * zone is checked before anything is written, so a missing zone approves
 * nothing.
 *
 * The search starts with the default dollar cap and the plan's own variants:
 * the browser chooses neither.
 */
export async function approveSourcingProposalAction(
  _previousState: SourcingProposalApproveActionState,
  formData: FormData,
): Promise<SourcingProposalApproveActionState> {
  const actor = await requireActiveMember();
  const input = approveProposalInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "idempotencyKey",
        "lockVersion",
        "roleId",
        "roleLockVersion",
        "threadId",
        "timeZone",
        "versionId",
      ]),
    ),
  );
  if (!input.success) {
    return proposalApproveState({ code: "invalid-request", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const data = input.data;
  let approvalLanded = false;

  const flow = await executeSourcingCommand(
    async (
      database,
    ): Promise<
      ProposalApproveFlow | { step: "done"; outboxEventId: string | null }
    > => {
      const before = await loadRoleSourcingActivation(
        database,
        session,
        data.roleId,
        data.threadId,
      );
      if (before.outcome !== "loaded") {
        return Object.freeze({
          step: "activation_read",
          outcome: before.outcome,
        });
      }
      const isDraft = before.snapshot.roleStatus === "draft";
      if (
        isDraft &&
        (data.timeZone.trim() === "" || data.roleLockVersion === "")
      ) {
        return Object.freeze({ step: "time_zone_missing" });
      }

      const approval = await setSourcingStrategyApproval(database, {
        ...session,
        approved: true,
        correlationId,
        expectedCurrentVersionId: data.versionId,
        expectedLockVersion: BigInt(data.lockVersion),
        roleId: data.roleId,
        strategyId: data.threadId,
      });
      if (!approval.ok) return Object.freeze({ step: "approval", approval });
      approvalLanded = true;

      if (isDraft) {
        const snapshot = before.snapshot;
        if (snapshot.roleBrainVersionId === null) {
          return Object.freeze({
            step: "activation",
            outcome: "role_brain_not_approved",
          });
        }
        const activation = await activateRoleForSourcing(database, {
          ...session,
          correlationId,
          expectedCompanyBrainVersionId: snapshot.companyBrainVersionId,
          expectedCompanyId: snapshot.companyId,
          expectedRoleBrainVersionId: snapshot.roleBrainVersionId,
          expectedRoleLockVersion: BigInt(data.roleLockVersion),
          expectedStrategyId: data.threadId,
          expectedStrategyLockVersion: approval.lockVersion,
          expectedStrategyVersionId: data.versionId,
          idempotencyKey: data.idempotencyKey,
          reviewedTimeZone: data.timeZone.trim(),
          roleId: data.roleId,
        });
        if (
          activation.outcome !== "activated" &&
          activation.outcome !== "replayed"
        ) {
          return Object.freeze({
            step: "activation",
            outcome: activation.outcome,
          });
        }
      }

      const run = await requestExaRun(database, {
        actor: session,
        correlationId,
        idempotencyKey: data.idempotencyKey,
        poolAsOfDateUtc: utcToday(),
        roleId: data.roleId,
        strategyId: data.threadId,
        versionId: data.versionId,
        versionLockVersion: approval.lockVersion,
      });
      if (!run.ok) return Object.freeze({ step: "run", run });
      return Object.freeze({
        step: "done" as const,
        outboxEventId: run.run.outboxEventId,
      });
    },
  );
  // The approval is stored whatever the later steps did, and the card reads it
  // from the page: refresh before saying anything else.
  if (approvalLanded) refresh();
  if (flow === null) {
    return proposalApproveState({ code: "unavailable", status: "error" });
  }

  switch (flow.step) {
    case "done":
      if (flow.outboxEventId !== null) {
        scheduleCommittedOutboxWake({
          correlationId,
          outboxEventId: flow.outboxEventId,
        });
      }
      return proposalApproveState({ status: "success" });
    case "time_zone_missing":
      return proposalApproveState({
        code: "activation-failed",
        reason: "time-zone-missing",
        status: "error",
      });
    case "activation_read":
      return flow.outcome === "actor_forbidden"
        ? redirect("/not-authorized")
        : proposalApproveState({ code: "not-found", status: "error" });
    case "approval":
      return proposalApprovalRefusal(flow.approval.error.code);
    case "activation":
      if (flow.outcome === "actor_forbidden") {
        return redirect("/not-authorized");
      }
      if (flow.outcome === "role_not_found") {
        return proposalApproveState({ code: "not-found", status: "error" });
      }
      return proposalApproveState({
        code: "activation-failed",
        reason: activationFailureReasons[flow.outcome],
        status: "error",
      });
    case "run":
      if (flow.run.ok) {
        return proposalApproveState({ code: "unavailable", status: "error" });
      }
      return proposalRunRefusal(flow.run.error, data.threadId);
  }
}

function proposalApprovalRefusal(
  code: Extract<
    Awaited<ReturnType<typeof setSourcingStrategyApproval>>,
    { ok: false }
  >["error"]["code"],
): SourcingProposalApproveActionState {
  switch (code) {
    case "sourcing_workspace_forbidden":
      return redirect("/not-authorized");
    case "sourcing_workspace_conflict":
    case "sourcing_workspace_thread_archived":
      // Someone else's edit or turn landed first: show the Member the version
      // that is current now before telling them theirs was not.
      refresh();
      return proposalApproveState({
        code: "not-current-version",
        status: "error",
      });
    case "sourcing_workspace_role_locked":
      return proposalApproveState({ code: "role-locked", status: "error" });
    case "sourcing_workspace_role_brain_not_approved":
      return proposalApproveState({
        code: "role-brain-not-approved",
        status: "error",
      });
    case "sourcing_workspace_role_not_found":
    case "sourcing_workspace_thread_not_found":
      return proposalApproveState({ code: "not-found", status: "error" });
    case "sourcing_workspace_run_active":
      return proposalApproveState({ code: "run-active", status: "error" });
    case "sourcing_workspace_strategy_empty":
    case "sourcing_workspace_invalid_spec":
      return proposalApproveState({ code: "invalid-request", status: "error" });
  }
}

function proposalRunRefusal(
  error: Extract<
    Awaited<ReturnType<typeof requestSourcingRun>>,
    { ok: false }
  >["error"],
  threadId: string,
): SourcingProposalApproveActionState {
  switch (error.code) {
    case "sourcing_run_forbidden":
      return redirect("/not-authorized");
    case "run_active":
      // The Role runs one search at a time: say whose it is, because only the
      // owner chat can stop it.
      return proposalApproveState({
        code:
          error.blockingStrategyId !== undefined &&
          error.blockingStrategyId !== null &&
          error.blockingStrategyId !== threadId
            ? "other-thread-run-active"
            : "run-active",
        status: "error",
      });
    case "sourcing_run_plan_missing":
      return proposalApproveState({ code: "plan-missing", status: "error" });
    case "role_brain_not_approved":
      return proposalApproveState({
        code: "role-brain-not-approved",
        status: "error",
      });
    case "role_locked":
      return proposalApproveState({ code: "role-locked", status: "error" });
    case "sourcing_run_role_not_found":
    case "sourcing_run_thread_not_found":
      return proposalApproveState({ code: "not-found", status: "error" });
    case "sourcing_run_conflict":
    case "sourcing_run_pool_changed":
    case "sourcing_run_thread_archived":
    case "sourcing_run_not_approved":
    case "sourcing_strategy_not_approved":
    case "sourcing_run_continuation_unavailable":
    case "sourcing_run_plan_exhausted":
      refresh();
      return proposalApproveState({
        code: "not-current-version",
        status: "error",
      });
    case "sourcing_run_spec_invalid":
      return proposalApproveState({ code: "invalid-request", status: "error" });
  }
}

const maximumChatMessageLength = 4000;

const sendMessageInputSchema = z
  .object({
    idempotencyKey: z.uuid(),
    message: z.string().trim().min(1).max(maximumChatMessageLength),
    roleId: z.uuid(),
    /** PRO-327. The chat the message goes to; empty when the Role had no open
     * chat when the Member loaded the page, so the first message opens one. */
    threadId: z.union([z.literal(""), z.uuid()]),
  })
  .strict();

function chatState(
  value: Exclude<SourcingChatActionState, { status: "idle" }>,
): SourcingChatActionState {
  return Object.freeze(value);
}

function chatRefusal(
  code:
    | "role_locked"
    | "sourcing_chat_turn_forbidden"
    | "sourcing_chat_turn_role_not_found"
    | "sourcing_chat_turn_thread_not_found",
  kind: "conflict" | "forbidden" | "not_found",
) {
  return Object.freeze({
    error: Object.freeze({ code, kind }),
    ok: false as const,
  });
}

const chatThreadNotFound = chatRefusal(
  "sourcing_chat_turn_thread_not_found",
  "not_found",
);

/**
 * The thread a message goes to: the one the form names. An empty id means the
 * Role had no open chat when the Member loaded the page; a thread is created
 * before its first turn rather than by it, so the first message opens the
 * Role's first one -- or goes to the chat that has appeared since, never a
 * second. The creating key is derived from the message's own, so a retried
 * send finds the thread already there instead of opening another.
 */
async function threadForMessage(
  database: Database,
  session: SourcingSession,
  roleId: string,
  threadId: string,
  idempotencyKey: string,
  correlationId: string,
  openFirstThread: boolean,
) {
  if (threadId !== "") {
    return Object.freeze({ ok: true as const, strategyId: threadId });
  }
  if (!openFirstThread) return chatThreadNotFound;
  const existing = await loadSourcingWorkspace(database, session, roleId, null);
  if (!existing.ok) {
    switch (existing.error.code) {
      case "sourcing_workspace_forbidden":
        return chatRefusal("sourcing_chat_turn_forbidden", "forbidden");
      case "sourcing_workspace_role_not_found":
        return chatRefusal("sourcing_chat_turn_role_not_found", "not_found");
      default:
        return chatThreadNotFound;
    }
  }
  if (existing.snapshot.strategyId !== null) {
    return Object.freeze({
      ok: true as const,
      strategyId: existing.snapshot.strategyId,
    });
  }
  const created = await createSourcingChatThread(database, {
    ...session,
    correlationId,
    idempotencyKey: `thread:${idempotencyKey}`,
    roleId,
  });
  if (created.ok) {
    return Object.freeze({ ok: true as const, strategyId: created.strategyId });
  }
  switch (created.error.code) {
    case "sourcing_workspace_forbidden":
      return chatRefusal("sourcing_chat_turn_forbidden", "forbidden");
    case "sourcing_workspace_role_locked":
      return chatRefusal("role_locked", "conflict");
    case "sourcing_workspace_role_not_found":
      return chatRefusal("sourcing_chat_turn_role_not_found", "not_found");
    default:
      return chatThreadNotFound;
  }
}

/**
 * Send a sourcing chat message.
 *
 * The idempotency key is minted per submission in the client, following
 * `sourcing-strategy.tsx`'s chip removal: a key shared across retries would
 * let a lost response for one message replay as the answer to another.
 * Success schedules the same outbox wake `saveCampaignSequenceAction`'s
 * sibling drafting request uses and refreshes the page; the chat's own
 * poller picks up the persisted turn once the worker answers it.
 */
export async function sendSourcingMessageAction(
  _previousState: SourcingChatActionState,
  formData: FormData,
): Promise<SourcingChatActionState> {
  const actor = await requireActiveMember();
  const input = sendMessageInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["idempotencyKey", "message", "roleId", "threadId"]),
    ),
  );
  if (!input.success) {
    return chatState({ code: "invalid-request", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const result = await executeSourcingCommand(async (database) => {
    const thread = await threadForMessage(
      database,
      session,
      input.data.roleId,
      input.data.threadId,
      input.data.idempotencyKey,
      correlationId,
      true,
    );
    if (!thread.ok) return thread;
    return requestSourcingChatTurn(database, {
      ...session,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      message: input.data.message,
      roleId: input.data.roleId,
      strategyId: thread.strategyId,
    });
  });
  if (result === null)
    return chatState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_chat_turn_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_chat_turn_conflict":
        return chatState({ code: "turn-in-flight", status: "error" });
      case "role_brain_not_approved":
        return chatState({ code: "role-brain-not-approved", status: "error" });
      case "role_locked":
        return chatState({ code: "role-locked", status: "error" });
      case "sourcing_chat_turn_role_not_found":
      case "sourcing_chat_turn_thread_not_found":
        return chatState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_thread_archived":
        return chatState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_unavailable":
        return chatState({ code: "unavailable", status: "error" });
      // S4 (PRO-304): this action never sends `questionTurnId`/`answers`
      // yet -- answering a question bundle is S4b's UI -- so these two
      // refusals cannot actually occur here today. Mapped to the existing
      // catch-all rather than left unhandled, so a future caller that does
      // supply them fails closed on a real state instead of falling through
      // to the `ok: true` branch below.
      case "sourcing_chat_turn_answers_invalid":
      case "sourcing_chat_turn_question_stale":
      // A message turn is never refused for an empty strategy or as a retired
      // analysis; only an analysis is. Fails closed like the two above.
      case "sourcing_chat_turn_analysis_retired":
      case "sourcing_chat_turn_strategy_empty":
      case "sourcing_chat_turn_strategy_not_checklist":
        return chatState({ code: "invalid-request", status: "error" });
    }
  }

  scheduleCommittedOutboxWake({
    correlationId,
    outboxEventId: result.turn.outboxEventId,
  });
  refresh();
  return chatState({ status: "sent" });
}

const stopMessageInputSchema = z
  .object({
    roleId: z.uuid(),
    threadId: z.uuid(),
    turnId: z.uuid(),
  })
  .strict();

function chatStopState(
  value: Exclude<SourcingChatStopActionState, { status: "idle" }>,
): SourcingChatStopActionState {
  return Object.freeze(value);
}

/**
 * PRO-454. Stop a message before the agent finishes it.
 *
 * The browser names the Role, the chat and the turn and nothing else; the door
 * checks that the turn belongs to that chat and Role and that the Member may
 * act on it. Success returns the Member's own words so the composer can put
 * them back, and refreshes the page so the turn leaves the conversation.
 * Pressing Stop on a turn that finished first is refused rather than undone;
 * the refresh then shows its answer.
 */
export async function stopSourcingMessageAction(
  _previousState: SourcingChatStopActionState,
  formData: FormData,
): Promise<SourcingChatStopActionState> {
  const actor = await requireActiveMember();
  const input = stopMessageInputSchema.safeParse(
    exactFormData(formData, new Set(["roleId", "threadId", "turnId"])),
  );
  if (!input.success) {
    return chatStopState({ code: "invalid-request", status: "error" });
  }

  const result = await executeSourcingCommand((database) =>
    stopSourcingChatTurn(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
      turnId: input.data.turnId,
    }),
  );
  if (result === null) {
    return chatStopState({ code: "unavailable", status: "error" });
  }

  if (!result.ok) {
    if (result.error.code === "sourcing_chat_turn_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_chat_turn_already_settled":
        refresh();
        return chatStopState({ code: "already-finished", status: "error" });
      case "sourcing_chat_turn_not_found":
        return chatStopState({ code: "not-found", status: "error" });
      case "role_locked":
        return chatStopState({ code: "role-locked", status: "error" });
      case "sourcing_chat_turn_invalid":
        return chatStopState({ code: "invalid-request", status: "error" });
    }
  }

  refresh();
  return chatStopState({
    memberMessage: result.memberMessage,
    status: "stopped",
  });
}

// Three answers of the longest typed text, with the escaping that text may need.
const maximumAnswersJsonLength = 4_000;

const answerQuestionsInputSchema = z
  .object({
    /** JSON-encoded `SourcingChatAnswer[]`, re-validated against
     * `sourcingChatAnswersSchema` below rather than trusted from this shape
     * alone -- the browser posts a bounded string, never a typed field, so
     * `exactFormData` can keep treating every action's fields as plain form
     * values. */
    answers: z.string().min(1).max(maximumAnswersJsonLength),
    idempotencyKey: z.uuid(),
    questionTurnId: z.uuid(),
    roleId: z.uuid(),
    /** PRO-327. The chat the question was asked in. */
    threadId: z.uuid(),
  })
  .strict();

function chatAnswerState(
  value: Exclude<SourcingChatAnswerActionState, { status: "idle" }>,
): SourcingChatAnswerActionState {
  return Object.freeze(value);
}

/**
 * Answer a bundled clarifying question the agent asked instead of guessing.
 *
 * The browser posts the exact question turn it is answering and its chosen
 * option ids only, JSON-encoded and re-validated here against
 * `sourcingChatAnswersSchema`: `private.request_sourcing_chat_turn`'s
 * answering overload is the one place that resolves an option id back to its
 * stored prompt and label text, so a stale or malformed answer set is refused
 * rather than trusted from the browser's own render of the bundle.
 */
export async function answerSourcingChatQuestionsAction(
  _previousState: SourcingChatAnswerActionState,
  formData: FormData,
): Promise<SourcingChatAnswerActionState> {
  const actor = await requireActiveMember();
  const input = answerQuestionsInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "answers",
        "idempotencyKey",
        "questionTurnId",
        "roleId",
        "threadId",
      ]),
    ),
  );
  if (!input.success) {
    return chatAnswerState({ code: "invalid-request", status: "error" });
  }

  let parsedAnswers: readonly SourcingChatAnswer[];
  try {
    const decoded = sourcingChatAnswersSchema.safeParse(
      JSON.parse(input.data.answers),
    );
    if (!decoded.success) {
      return chatAnswerState({ code: "answers-invalid", status: "error" });
    }
    parsedAnswers = decoded.data;
  } catch {
    return chatAnswerState({ code: "answers-invalid", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const result = await executeSourcingCommand(async (database) => {
    // Answering responds to a turn that already lives on a thread.
    const thread = await threadForMessage(
      database,
      session,
      input.data.roleId,
      input.data.threadId,
      input.data.idempotencyKey,
      correlationId,
      false,
    );
    if (!thread.ok) return thread;
    const strategyId = thread.strategyId;
    return requestSourcingChatTurn(database, {
      ...session,
      answers: parsedAnswers,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      message: "",
      questionTurnId: input.data.questionTurnId,
      roleId: input.data.roleId,
      strategyId,
    });
  });
  if (result === null)
    return chatAnswerState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_chat_turn_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_chat_turn_conflict":
        return chatAnswerState({ code: "turn-in-flight", status: "error" });
      case "role_brain_not_approved":
        return chatAnswerState({
          code: "role-brain-not-approved",
          status: "error",
        });
      case "role_locked":
        return chatAnswerState({ code: "role-locked", status: "error" });
      case "sourcing_chat_turn_role_not_found":
      case "sourcing_chat_turn_thread_not_found":
        return chatAnswerState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_thread_archived":
        return chatAnswerState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_unavailable":
        return chatAnswerState({ code: "unavailable", status: "error" });
      case "sourcing_chat_turn_question_stale":
        return chatAnswerState({
          code: "question-turn-stale",
          status: "error",
        });
      case "sourcing_chat_turn_answers_invalid":
        return chatAnswerState({ code: "answers-invalid", status: "error" });
      // Only an analysis is refused for an empty strategy or as retired; an
      // answer always follows a turn that asked, so this cannot occur. Fails
      // closed.
      case "sourcing_chat_turn_analysis_retired":
      case "sourcing_chat_turn_strategy_empty":
      case "sourcing_chat_turn_strategy_not_checklist":
        return chatAnswerState({ code: "invalid-request", status: "error" });
    }
  }

  scheduleCommittedOutboxWake({
    correlationId,
    outboxEventId: result.turn.outboxEventId,
  });
  refresh();
  return chatAnswerState({ status: "sent" });
}

function runState(
  value: Exclude<SourcingRunActionState, { status: "idle" }>,
): SourcingRunActionState {
  return Object.freeze(value);
}

/** What a search is asked for when the Member presses Approve, Try again or
 * Find more: the default dollar cap, the plan's own variant count (the door
 * bounds it) and fifty matches. The browser never chooses them. */
const exaRunRequestedMatchCount = 50 as const;

type ExaRunRequest = Readonly<{
  actor: SourcingSession;
  correlationId: string;
  idempotencyKey: string;
  parentRunId?: string;
  poolAsOfDateUtc: string;
  roleId: string;
  strategyId: string;
  versionId: string;
  versionLockVersion: bigint | null;
}>;

function requestExaRun(database: Database, request: ExaRunRequest) {
  return requestSourcingRun(database, {
    actorAuthUserId: request.actor.actorAuthUserId,
    actorMemberId: request.actor.actorMemberId,
    batchSize: 100,
    correlationId: request.correlationId,
    costCapMicroUsd: sourcingRunDefaultCostCapMicroUsd,
    creditCapMilli: null,
    idempotencyKey: request.idempotencyKey,
    ...(request.parentRunId === undefined
      ? {}
      : { parentRunId: request.parentRunId }),
    poolAsOfDateUtc: request.poolAsOfDateUtc,
    providerQuery: null,
    queryVariantCap: null,
    requestedMatchCount: exaRunRequestedMatchCount,
    roleId: request.roleId,
    source: "exa_search",
    strategyId: request.strategyId,
    versionId: request.versionId,
    versionLockVersion: request.versionLockVersion,
  });
}

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function syntheticRunRefusal(
  code:
    "sourcing_run_continuation_unavailable" | "sourcing_strategy_not_approved",
) {
  return Object.freeze({
    error: Object.freeze({ code, kind: "conflict" as const }),
    ok: false as const,
  });
}

const retrySearchInputSchema = z
  .object({
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
    /** PRO-327. The chat whose current version is searched. */
    threadId: z.uuid(),
  })
  .strict();

/**
 * Maps a refused workspace read or run request to what the run controls tell
 * the Member. A forbidden outcome leaves the page; a conflict refreshes it so
 * the Member sees who won. An outcome this build does not know is
 * `unavailable`, never success.
 */
function runRefusal(
  code:
    | RequestSourcingRunFailureCode
    | "sourcing_workspace_forbidden"
    | "sourcing_workspace_role_not_found"
    | "sourcing_workspace_thread_not_found",
): SourcingRunActionState {
  switch (code) {
    case "sourcing_workspace_forbidden":
    case "sourcing_run_forbidden":
      return redirect("/not-authorized");
    case "sourcing_run_conflict":
    case "sourcing_run_pool_changed":
      refresh();
      return runState({ code: "conflict", status: "error" });
    case "sourcing_run_thread_archived":
      refresh();
      return runState({ code: "conflict", status: "error" });
    case "sourcing_run_not_approved":
    case "sourcing_strategy_not_approved":
      return runState({ code: "strategy-not-approved", status: "error" });
    case "sourcing_run_role_not_found":
    case "sourcing_workspace_role_not_found":
    case "sourcing_workspace_thread_not_found":
    case "sourcing_run_thread_not_found":
      return runState({ code: "not-found", status: "error" });
    case "sourcing_run_spec_invalid":
      return runState({ code: "invalid-request", status: "error" });
    case "role_brain_not_approved":
      return runState({ code: "role-brain-not-approved", status: "error" });
    case "role_locked":
      return runState({ code: "role-locked", status: "error" });
    case "run_active":
      return runState({ code: "run-active", status: "error" });
    case "sourcing_run_continuation_unavailable":
      return runState({ code: "continuation-unavailable", status: "error" });
    case "sourcing_run_plan_exhausted":
      return runState({ code: "plan-exhausted", status: "error" });
    case "sourcing_run_plan_missing":
      return runState({ code: "plan-missing", status: "error" });
  }
}

type RequestSourcingRunFailureCode = Extract<
  Awaited<ReturnType<typeof requestSourcingRun>>,
  { ok: false }
>["error"]["code"];

/**
 * Try again: request the chat's approved version again as a fresh Exa search.
 *
 * The browser posts identifiers only. This re-reads the workspace and searches
 * the version the thread currently has, and only while that is the approved
 * one: a stale browser can never smuggle another version into the request. The
 * worker runs the stored query plan; the request carries no query of its own.
 */
export async function runSourcingSearchAction(
  _previousState: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const input = retrySearchInputSchema.safeParse(
    exactFormData(formData, new Set(["idempotencyKey", "roleId", "threadId"])),
  );
  if (!input.success) {
    return runState({ code: "invalid-request", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };

  const result = await executeSourcingCommand(async (database) => {
    const workspace = await loadSourcingWorkspace(
      database,
      session,
      input.data.roleId,
      input.data.threadId,
    );
    if (!workspace.ok) return workspace;
    const snapshot = workspace.snapshot;
    if (
      snapshot.currentVersion === null ||
      snapshot.currentVersionId === null ||
      snapshot.strategyId === null ||
      !isSourcingChecklistV2Spec(snapshot.currentVersion.spec) ||
      snapshot.latestApprovedVersionId !== snapshot.currentVersionId
    ) {
      return syntheticRunRefusal("sourcing_strategy_not_approved");
    }
    return requestExaRun(database, {
      actor: session,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      poolAsOfDateUtc: utcToday(),
      roleId: input.data.roleId,
      strategyId: snapshot.strategyId,
      versionId: snapshot.currentVersionId,
      versionLockVersion: snapshot.lockVersion,
    });
  });
  if (result === null) {
    return runState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return runRefusal(result.error.code);

  // A replay's request already had its outbox row dispatched or is already
  // due its own periodic sweep; there is nothing fresh to wake.
  if (result.run.outboxEventId !== null) {
    scheduleCommittedOutboxWake({
      correlationId,
      outboxEventId: result.run.outboxEventId,
    });
  }
  refresh();
  return runState({ status: "queued" });
}

/**
 * Find more: continues the chat's newest Exa search into a child run that
 * issues the next query variants of the same plan. The browser posts
 * identifiers only. The continuation inherits the lineage's pinned pool date,
 * and the request door is the authority on whether the parent can still be
 * continued; this action only covers there being an Exa run to continue.
 */
export async function findMoreSourcingMatchesAction(
  _previousState: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const input = retrySearchInputSchema.safeParse(
    exactFormData(formData, new Set(["idempotencyKey", "roleId", "threadId"])),
  );
  if (!input.success) {
    return runState({ code: "invalid-request", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };

  const result = await executeSourcingCommand(async (database) => {
    const workspace = await loadSourcingWorkspace(
      database,
      session,
      input.data.roleId,
      input.data.threadId,
    );
    if (!workspace.ok) return workspace;
    const snapshot = workspace.snapshot;
    const latestRun = snapshot.latestRun;
    if (
      snapshot.strategyId === null ||
      snapshot.currentVersionId === null ||
      latestRun === null ||
      latestRun.source !== "exa_search"
    ) {
      return syntheticRunRefusal("sourcing_run_continuation_unavailable");
    }
    return requestExaRun(database, {
      actor: session,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      parentRunId: latestRun.id,
      poolAsOfDateUtc: latestRun.lineageScanPoolAsOfDate ?? utcToday(),
      roleId: input.data.roleId,
      strategyId: snapshot.strategyId,
      versionId: snapshot.currentVersionId,
      versionLockVersion: snapshot.lockVersion,
    });
  });
  if (result === null) {
    return runState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return runRefusal(result.error.code);

  if (result.run.outboxEventId !== null) {
    scheduleCommittedOutboxWake({
      correlationId,
      outboxEventId: result.run.outboxEventId,
    });
  }
  refresh();
  return runState({ status: "queued" });
}

const rescoreInputSchema = z
  .object({
    expectedEvaluationJobId: z.union([z.literal(""), z.uuid()]),
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
    runId: z.uuid(),
  })
  .strict();

/** Repair only the exact run's missing evaluations; the search is never repeated. */
export async function requestSourcingRunRescoreAction(
  _previousState: SourcingRescoreActionState,
  formData: FormData,
): Promise<SourcingRescoreActionState> {
  const actor = await requireActiveMember();
  const input = rescoreInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["expectedEvaluationJobId", "idempotencyKey", "roleId", "runId"]),
    ),
  );
  if (!input.success)
    return Object.freeze({ status: "error", code: "invalid-request" });

  const correlationId = randomUUID();
  const result = await executeSourcingCommand((database) =>
    requestSourcingRunRescore(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      expectedEvaluationJobId: input.data.expectedEvaluationJobId || null,
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
      runId: input.data.runId,
    }),
  );
  if (result === null)
    return Object.freeze({ status: "error", code: "unavailable" });
  if (result.outcome === "actor_forbidden") return redirect("/not-authorized");
  if (result.outcome === "created" && result.outboxEventId !== null) {
    scheduleCommittedOutboxWake({
      correlationId,
      outboxEventId: result.outboxEventId,
    });
  }
  if (
    result.outcome === "created" ||
    result.outcome === "replayed" ||
    result.outcome === "completed" ||
    result.outcome === "already_complete"
  ) {
    refresh();
    if (result.outcome === "created" || result.outcome === "replayed") {
      return result.jobId === null
        ? Object.freeze({ status: "error", code: "unavailable" })
        : Object.freeze({
            status: "queued",
            jobId: result.jobId,
            runId: input.data.runId,
            expectedEvaluationJobId: input.data.expectedEvaluationJobId || null,
          });
    }
    return Object.freeze({ status: "complete" });
  }
  const codes = {
    invalid_request: "invalid-request",
    role_not_found: "not-found",
    role_inactive: "not-repairable",
    run_not_found: "not-found",
    run_active: "run-active",
    source_unavailable: "source-unavailable",
    not_repairable: "not-repairable",
    conflict: "conflict",
  } as const;
  return Object.freeze({ status: "error", code: codes[result.outcome] });
}

const stopRunInputSchema = z
  .object({ roleId: z.uuid(), runId: z.uuid() })
  .strict();

function runStopState(
  value: Exclude<SourcingRunStopActionState, { status: "idle" }>,
): SourcingRunStopActionState {
  return Object.freeze(value);
}

/**
 * PRO-454. Stop a search before it finishes, to save the provider credits the
 * rest of it would spend.
 *
 * The browser names the Role and the run; the door checks that the run belongs
 * to the Role and that the Member may act on it. A search that finished first
 * is refused rather than undone, and the refresh then shows its results.
 */
export async function stopSourcingRunAction(
  _previousState: SourcingRunStopActionState,
  formData: FormData,
): Promise<SourcingRunStopActionState> {
  const actor = await requireActiveMember();
  const input = stopRunInputSchema.safeParse(
    exactFormData(formData, new Set(["roleId", "runId"])),
  );
  if (!input.success) {
    return runStopState({ code: "invalid-request", status: "error" });
  }

  const result = await executeSourcingCommand((database) =>
    stopSourcingRun(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      runId: input.data.runId,
    }),
  );
  if (result === null) {
    return runStopState({ code: "unavailable", status: "error" });
  }

  if (!result.ok) {
    switch (result.error.code) {
      case "sourcing_run_forbidden":
        return redirect("/not-authorized");
      case "sourcing_run_already_finished":
        refresh();
        return runStopState({ code: "already-finished", status: "error" });
      case "sourcing_run_not_found":
        return runStopState({ code: "not-found", status: "error" });
      case "sourcing_run_not_stoppable":
        return runStopState({ code: "not-stoppable", status: "error" });
      case "role_locked":
        return runStopState({ code: "role-locked", status: "error" });
      case "sourcing_run_invalid":
        return runStopState({ code: "invalid-request", status: "error" });
    }
  }

  refresh();
  return runStopState({ status: "stopped" });
}

// ---------------------------------------------------------------------------
// PRO-327: the chat selector's commands
// ---------------------------------------------------------------------------

function threadState(
  value: Exclude<SourcingThreadActionState, { status: "idle" }>,
): SourcingThreadActionState {
  return Object.freeze(value);
}

type SourcingThreadRefusalCode =
  | "sourcing_workspace_conflict"
  | "sourcing_workspace_forbidden"
  | "sourcing_workspace_invalid_spec"
  | "sourcing_workspace_role_locked"
  | "sourcing_workspace_role_not_found"
  | "sourcing_workspace_run_active"
  | "sourcing_workspace_thread_archived"
  | "sourcing_workspace_thread_limit"
  | "sourcing_workspace_thread_not_found"
  | "sourcing_workspace_turn_in_flight";

/** The one mapping from a thread door's refusal to what the chat selector reads. */
function threadRefusal(
  code: SourcingThreadRefusalCode,
): SourcingThreadActionState {
  if (code === "sourcing_workspace_forbidden") {
    return redirect("/not-authorized");
  }
  switch (code) {
    case "sourcing_workspace_conflict":
    case "sourcing_workspace_thread_archived":
      // Another Member's rename or archive landed first: show the chat list as it
      // is now, so the Member sees who won before being told they lost.
      refresh();
      return threadState({ code: "conflict", status: "error" });
    case "sourcing_workspace_invalid_spec":
      return threadState({ code: "invalid-request", status: "error" });
    case "sourcing_workspace_role_locked":
      return threadState({ code: "role-locked", status: "error" });
    case "sourcing_workspace_role_not_found":
    case "sourcing_workspace_thread_not_found":
      return threadState({ code: "not-found", status: "error" });
    case "sourcing_workspace_run_active":
      return threadState({ code: "run-active", status: "error" });
    case "sourcing_workspace_thread_limit":
      return threadState({ code: "thread-limit", status: "error" });
    case "sourcing_workspace_turn_in_flight":
      return threadState({ code: "turn-in-flight", status: "error" });
  }
}

function sourcingThreadHref(roleId: string, threadId: string | ""): Route {
  return (
    threadId === ""
      ? `/roles/${roleId}/sourcing`
      : `/roles/${roleId}/sourcing?thread=${threadId}`
  ) as Route;
}

const createThreadInputSchema = z
  .object({ idempotencyKey: z.uuid(), roleId: z.uuid() })
  .strict();

/**
 * Open a blank chat and land on it. Each press carries its own key, minted in
 * the client, so a lost response replays the chat it made rather than opening
 * a second.
 */
export async function createSourcingChatThreadAction(
  _previousState: SourcingThreadActionState,
  formData: FormData,
): Promise<SourcingThreadActionState> {
  const actor = await requireActiveMember();
  const input = createThreadInputSchema.safeParse(
    exactFormData(formData, new Set(["idempotencyKey", "roleId"])),
  );
  if (!input.success) {
    return threadState({ code: "invalid-request", status: "error" });
  }
  const result = await executeSourcingCommand((database) =>
    createSourcingChatThread(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
    }),
  );
  if (result === null) {
    return threadState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return threadRefusal(result.error.code);
  refresh();
  return redirect(sourcingThreadHref(input.data.roleId, result.strategyId));
}

const renameThreadInputSchema = z
  .object({
    lockVersion: decimalLockSchema,
    roleId: z.uuid(),
    threadId: z.uuid(),
    // The database trims, bounds and rejects control characters; this only
    // keeps an absurd body out of the request.
    title: z.string().max(400),
  })
  .strict();

/** Rename an open chat on the lock the Member read it with. */
export async function renameSourcingChatThreadAction(
  _previousState: SourcingThreadActionState,
  formData: FormData,
): Promise<SourcingThreadActionState> {
  const actor = await requireActiveMember();
  const input = renameThreadInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["lockVersion", "roleId", "threadId", "title"]),
    ),
  );
  if (!input.success) {
    return threadState({ code: "invalid-request", status: "error" });
  }
  const result = await executeSourcingCommand((database) =>
    renameSourcingChatThread(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(input.data.lockVersion),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
      title: input.data.title,
    }),
  );
  if (result === null) {
    return threadState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return threadRefusal(result.error.code);
  refresh();
  return threadState({ status: "success" });
}

const archiveThreadInputSchema = z
  .object({
    /** The chat to land on afterwards; empty for none. */
    landOnThreadId: z.union([z.literal(""), z.uuid()]),
    roleId: z.uuid(),
    threadId: z.uuid(),
  })
  .strict();

/**
 * Close a chat's tab: archive it, refused while it has a turn or a search in
 * flight. On success the Member lands on the chat the selector chose, which is
 * the one they were already on when they closed a different tab.
 */
export async function archiveSourcingChatThreadAction(
  _previousState: SourcingThreadActionState,
  formData: FormData,
): Promise<SourcingThreadActionState> {
  const actor = await requireActiveMember();
  const input = archiveThreadInputSchema.safeParse(
    exactFormData(formData, new Set(["landOnThreadId", "roleId", "threadId"])),
  );
  if (!input.success) {
    return threadState({ code: "invalid-request", status: "error" });
  }
  const result = await executeSourcingCommand((database) =>
    archiveSourcingChatThread(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
    }),
  );
  if (result === null) {
    return threadState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return threadRefusal(result.error.code);
  refresh();
  return redirect(
    sourcingThreadHref(input.data.roleId, input.data.landOnThreadId),
  );
}

const restoreThreadInputSchema = z
  .object({ roleId: z.uuid(), threadId: z.uuid() })
  .strict();

/** Reopen an archived chat, refused above ten open chats, and land on it. */
export async function restoreSourcingChatThreadAction(
  _previousState: SourcingThreadActionState,
  formData: FormData,
): Promise<SourcingThreadActionState> {
  const actor = await requireActiveMember();
  const input = restoreThreadInputSchema.safeParse(
    exactFormData(formData, new Set(["roleId", "threadId"])),
  );
  if (!input.success) {
    return threadState({ code: "invalid-request", status: "error" });
  }
  const result = await executeSourcingCommand((database) =>
    restoreSourcingChatThread(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
    }),
  );
  if (result === null) {
    return threadState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return threadRefusal(result.error.code);
  refresh();
  return redirect(sourcingThreadHref(input.data.roleId, input.data.threadId));
}
