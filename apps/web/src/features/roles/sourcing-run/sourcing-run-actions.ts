"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  activateRoleForSourcing,
  cancelSourcingRun,
  closeSourcingRunWithFailures,
  currentStrategyExecutionContract,
  requestSourcingRun,
  retrySourcingRunMissing,
  type ActivateRoleForSourcingResult,
  type RequestSourcingRunResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  activateRoleForSourcingRequestSchema,
  startSourcingRunRequestSchema,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type {
  SourcingRunActionErrorCode,
  SourcingRunActionState,
} from "@/features/roles/sourcing-run/sourcing-run-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const exactStrategyFieldNames = Object.freeze([
  "strategyApprovalId",
  "strategyCompanyBrainVersionId",
  "strategyCompanyId",
  "strategyContentChecksum",
  "strategyGroundingChecksum",
  "strategyRoleBrainVersionId",
  "strategyRootLockVersion",
  "strategyVersionId",
  "strategyId",
] as const);

const activationFieldNames = new Set([
  ...exactStrategyFieldNames,
  "expectedRoleLockVersion",
  "idempotencyKey",
  "reviewedTimeZone",
  "roleId",
]);
const startFieldNames = new Set([
  ...exactStrategyFieldNames,
  "expectedRoleLockVersion",
  "idempotencyKey",
  "requestedBatchSize",
  "roleId",
  "strategyFeedbackReviewId",
]);
const lifecycleFieldNames = new Set([
  "confirmed",
  "expectedCompletionRevision",
  "expectedGeneration",
  "expectedProgressChecksum",
  "idempotencyKey",
  "reason",
  "roleId",
  "sourcingRunId",
]);
const retryFieldNames = new Set([
  ...lifecycleFieldNames,
  "expectedQuoteChecksum",
]);

function exactInput(formData: FormData, keys: ReadonlySet<string>) {
  const names = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    names.length !== keys.size ||
    names.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  const entries = names.map((name) => [name, formData.get(name)] as const);
  if (entries.some(([, value]) => value === null)) return null;
  return Object.fromEntries(entries) as Record<string, FormDataEntryValue>;
}

function strategyFrom(input: Record<string, FormDataEntryValue>) {
  return {
    approvalId: input.strategyApprovalId,
    companyBrainVersionId: input.strategyCompanyBrainVersionId,
    companyId: input.strategyCompanyId,
    contentChecksum: input.strategyContentChecksum,
    criteriaSchemaVersion: 1,
    filtersSchemaVersion: currentStrategyExecutionContract.filtersSchemaVersion,
    groundingChecksum: input.strategyGroundingChecksum,
    mappingContractId: currentStrategyExecutionContract.mappingContractId,
    roleBrainVersionId: input.strategyRoleBrainVersionId,
    strategyId: input.strategyId,
    strategyRootLockVersion: Number(input.strategyRootLockVersion),
    strategyVersionId: input.strategyVersionId,
  };
}

function failed(
  kind:
    "activation" | "cancel" | "close_with_failures" | "retry_missing" | "run",
  code: SourcingRunActionErrorCode,
  correlationId: string,
): SourcingRunActionState {
  return Object.freeze({ code, correlationId, kind, status: "error" });
}

function lifecycleCommand(
  raw: Record<string, FormDataEntryValue>,
  actor: Readonly<{ authUserId: string; id: string }>,
  correlationId: string,
) {
  return Object.freeze({
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
    correlationId,
    expectedCompletionRevision: Number(raw.expectedCompletionRevision),
    expectedGeneration: Number(raw.expectedGeneration),
    expectedProgressChecksum: String(raw.expectedProgressChecksum),
    idempotencyKey: String(raw.idempotencyKey),
    reason: String(raw.reason),
    roleId: String(raw.roleId),
    sourcingRunId: String(raw.sourcingRunId),
  });
}

function lifecycleError(
  kind: "cancel" | "close_with_failures" | "retry_missing",
  outcome: string,
  correlationId: string,
): SourcingRunActionState {
  if (outcome === "forbidden") redirect("/not-authorized");
  const code = (() => {
    switch (outcome) {
      case "already_terminal":
        return "terminal";
      case "billing_stopped":
      case "insufficient_credit":
      case "replacement_limit":
        return "budget_exhausted";
      case "idempotency_conflict":
      case "stale":
        return "conflict";
      case "invalid_request":
        return "invalid";
      case "not_found":
        return "not_found";
      case "not_partial":
      case "not_retryable":
        return "retry_unavailable";
      default:
        return "unavailable";
    }
  })();
  return failed(kind, code, correlationId);
}

async function withDatabase<T>(
  correlationId: string,
  run: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await run(database);
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "sourcing_run_command_unavailable",
    );
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

function activationError(
  result: ActivateRoleForSourcingResult & { ok: false },
  correlationId: string,
): SourcingRunActionState {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  const codes = {
    role_activation_conflict: "conflict",
    role_activation_forbidden: "unavailable",
    role_activation_invalid_request: "invalid",
    role_activation_invalid_state: "inactive",
    role_activation_not_found: "not_found",
    role_activation_strategy_not_ready: "account_not_ready",
  } as const satisfies Record<
    typeof result.error.code,
    SourcingRunActionErrorCode
  >;
  return failed("activation", codes[result.error.code], correlationId);
}

function runError(
  result: RequestSourcingRunResult & { ok: false },
  correlationId: string,
): SourcingRunActionState {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  const codes = {
    sourcing_run_account_not_ready: "account_not_ready",
    sourcing_run_active_exists: "active_exists",
    sourcing_run_capability_proof_invalid: "account_not_ready",
    sourcing_run_conflict: "conflict",
    sourcing_run_execution_unavailable: "unavailable",
    sourcing_run_feedback_required: "feedback_required",
    sourcing_run_feedback_stale: "conflict",
    sourcing_run_forbidden: "unavailable",
    sourcing_run_inactive: "inactive",
    sourcing_run_invalid_request: "invalid",
    sourcing_run_not_found: "not_found",
    sourcing_run_request_invalid: "invalid",
    sourcing_run_stale: "conflict",
    sourcing_run_unavailable: "unavailable",
    sourcing_run_upstream_stale: "conflict",
  } as const satisfies Record<
    typeof result.error.code,
    SourcingRunActionErrorCode
  >;
  return failed("run", codes[result.error.code], correlationId);
}

/** Persist Draft activation only; this action neither emits nor wakes work. */
export async function activateRoleForSourcingAction(
  _previous: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const raw = exactInput(formData, activationFieldNames);
  if (raw === null) return failed("activation", "invalid", correlationId);
  const parsed = activateRoleForSourcingRequestSchema.safeParse({
    correlationId,
    expectedRoleLockVersion: Number(raw.expectedRoleLockVersion),
    expectedStrategy: strategyFrom(raw),
    idempotencyKey: raw.idempotencyKey,
    reviewedTimeZone: raw.reviewedTimeZone,
    roleId: raw.roleId,
  });
  if (!parsed.success) return failed("activation", "invalid", correlationId);

  const result = await withDatabase(correlationId, (database) =>
    activateRoleForSourcing(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      ...parsed.data,
    }),
  );
  if (result === null)
    return failed("activation", "unavailable", correlationId);
  if (!result.ok) return activationError(result, correlationId);

  revalidatePath(`/roles/${parsed.data.roleId}/sourcing`);
  return Object.freeze({
    kind: "activation",
    outcome: result.outcome,
    roleLockVersion: result.activation.roleLockVersion,
    status: "success",
  });
}

/** Persist exact sourcing intent, then wake only the committed outbox row. */
export async function requestSourcingRunAction(
  _previous: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const raw = exactInput(formData, startFieldNames);
  if (raw === null) return failed("run", "invalid", correlationId);
  const parsed = startSourcingRunRequestSchema.safeParse({
    correlationId,
    expectedRoleLockVersion: Number(raw.expectedRoleLockVersion),
    expectedStrategy: strategyFrom(raw),
    idempotencyKey: raw.idempotencyKey,
    requestedBatchSize: Number(raw.requestedBatchSize),
    roleId: raw.roleId,
    strategyFeedbackReviewId:
      raw.strategyFeedbackReviewId === "" ? null : raw.strategyFeedbackReviewId,
  });
  if (!parsed.success) return failed("run", "invalid", correlationId);

  const result = await withDatabase(correlationId, (database) =>
    requestSourcingRun(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      ...parsed.data,
    }),
  );
  if (result === null) return failed("run", "unavailable", correlationId);
  if (!result.ok) return runError(result, correlationId);

  scheduleCommittedOutboxWake({
    correlationId,
    outboxEventId: result.run.outboxEventId,
  });
  revalidatePath(`/roles/${parsed.data.roleId}/sourcing`);
  return Object.freeze({
    kind: "run",
    outcome: result.outcome,
    runId: result.run.sourcingRunId,
    runNumber: result.run.runNumber,
    status: "success",
  });
}

/** Authorize only the server-quoted missing work for the exact latest generation. */
export async function retrySourcingRunMissingAction(
  _previous: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const raw = exactInput(formData, retryFieldNames);
  if (raw === null || raw.confirmed !== "true") {
    return failed("retry_missing", "invalid", correlationId);
  }
  const command = Object.freeze({
    ...lifecycleCommand(raw, actor, correlationId),
    expectedQuoteChecksum: String(raw.expectedQuoteChecksum),
  });
  const result = await withDatabase(correlationId, (database) =>
    retrySourcingRunMissing(database, command),
  );
  if (result === null) {
    return Object.freeze({
      correlationId,
      kind: "retry_missing" as const,
      status: "unconfirmed" as const,
    });
  }
  if (result.outcome === "unavailable") {
    return Object.freeze({
      correlationId,
      kind: "retry_missing" as const,
      status: "unconfirmed" as const,
    });
  }
  if (result.outcome !== "authorized" && result.outcome !== "replayed") {
    return lifecycleError("retry_missing", result.outcome, correlationId);
  }
  revalidatePath(`/roles/${command.roleId}/sourcing`);
  return Object.freeze({
    kind: "retry_missing",
    outcome: result.outcome === "authorized" ? "retried" : "replayed",
    runId: result.sourcingRunId,
    status: "success",
  });
}

/** Close one partial Run without deleting accepted results or cost evidence. */
export async function closeSourcingRunWithFailuresAction(
  _previous: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const raw = exactInput(formData, lifecycleFieldNames);
  if (raw === null || raw.confirmed !== "true") {
    return failed("close_with_failures", "invalid", correlationId);
  }
  const command = lifecycleCommand(raw, actor, correlationId);
  const result = await withDatabase(correlationId, (database) =>
    closeSourcingRunWithFailures(database, command),
  );
  if (result === null)
    return failed("close_with_failures", "unavailable", correlationId);
  if (result.outcome !== "closed" && result.outcome !== "replayed") {
    return lifecycleError("close_with_failures", result.outcome, correlationId);
  }
  revalidatePath(`/roles/${command.roleId}/sourcing`);
  return Object.freeze({
    kind: "close_with_failures",
    outcome: result.outcome,
    runId: result.sourcingRunId,
    status: "success",
  });
}

/** Cancel future claims for one exact active Run while retaining settled evidence. */
export async function cancelSourcingRunAction(
  _previous: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const raw = exactInput(formData, lifecycleFieldNames);
  if (raw === null || raw.confirmed !== "true") {
    return failed("cancel", "invalid", correlationId);
  }
  const command = lifecycleCommand(raw, actor, correlationId);
  const result = await withDatabase(correlationId, (database) =>
    cancelSourcingRun(database, command),
  );
  if (result === null) return failed("cancel", "unavailable", correlationId);
  if (result.outcome !== "cancelled" && result.outcome !== "replayed") {
    return lifecycleError("cancel", result.outcome, correlationId);
  }
  revalidatePath(`/roles/${command.roleId}/sourcing`);
  return Object.freeze({
    kind: "cancel",
    outcome: result.outcome,
    runId: result.sourcingRunId,
    status: "success",
  });
}
