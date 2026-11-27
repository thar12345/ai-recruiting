import type {
  AutonomousSourcingActor,
  AutonomousSourcingCyclePort,
  AutonomousSourcingCycleFailureCode,
  AutonomousSourcingCycleStatus,
  AutonomousSourcingCycleSummary,
  AutonomousSourcingCycleWorkerPort,
  AutonomousSourcingLookupRecordedOutcome,
  AutonomousSourcingPendingLookup,
  AutonomousSourcingRoleSummary,
  AutonomousSourcingRoleView,
  AutonomousSourcingSpend,
  AutonomousSourcingStartBlocker,
  AutonomousSourcingStopReason,
  AutonomousSourcingTargetCompanyView,
  AutonomousSourcingTargetStatus,
  AutonomousSourcingTargetStatusReason,
  BeginAutonomousSourcingTargetLookupCommand,
  BeginAutonomousSourcingTargetLookupPortResult,
  ClaimAutonomousSourcingCyclePortResult,
  DeadLetterAutonomousSourcingCyclePortResult,
  FailAutonomousSourcingCyclePortResult,
  FinalizeAutonomousSourcingCyclePortResult,
  LoadAutonomousSourcingRolePortResult,
  RecordAutonomousSourcingTargetLookupCommand,
  RecordAutonomousSourcingTargetLookupPortResult,
  ReleaseAutonomousSourcingCyclePortResult,
  RequestAutonomousSourcingCycleCommand,
  RequestAutonomousSourcingCycleOutcome,
  RequestAutonomousSourcingCycleResult,
} from "@provena/application";

import {
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingCycleQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a company item is free text.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing cycle database result.");
}

const startBlockers = [
  "not_enabled",
  "paused",
  "role_inactive",
  "role_brain_not_approved",
  "company_brain_missing",
  "client_stage_unknown",
  "seniority_band_missing",
  "cycle_active",
  "sourcing_search_active",
  "monthly_cap_reached",
  "no_target_companies",
] as const satisfies readonly AutonomousSourcingStartBlocker[];
const pauseReasons = [
  "queue_full",
  "targets_exhausted",
  "low_approval",
  "monthly_cap_reached",
  "role_inactive",
  "role_brain_not_approved",
] as const satisfies readonly NonNullable<
  AutonomousSourcingRoleSummary["pauseReason"]
>[];
const stopReasons = [
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "provider_rate_limited",
  "provider_unavailable",
  "lookup_budget_exhausted",
  "persona_prompt_unavailable",
  "persona_agent_unavailable",
  "persona_budget_exhausted",
  "sourcing_search_active",
  "search_budget_exhausted",
  "judge_prompt_unavailable",
  "judge_unavailable",
  "judge_budget_exhausted",
] as const satisfies readonly AutonomousSourcingStopReason[];
const cycleStatuses = [
  "queued",
  "planning",
  "searching",
  "judging",
  "reviewing",
  "completed",
  "failed",
] as const satisfies readonly AutonomousSourcingCycleStatus[];
const cycleTriggers = ["switch_on", "threshold", "manual"] as const;
const targetStatuses = [
  "pending_lookup",
  "not_found",
  "queued",
  "searching",
  "exhausted",
  "dropped",
] as const satisfies readonly AutonomousSourcingTargetStatus[];
const targetStatusReasons = [
  "no_match",
  "lookup_failed",
  "lookup_ambiguous",
  "lookup_interrupted",
  "query_refused",
  "duplicate_company",
] as const satisfies readonly AutonomousSourcingTargetStatusReason[];
const lookupErrorCodes = [
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
] as const;
const recordedOutcomes = [
  "resolved",
  "unresolved",
  "failed",
  "ambiguous",
  "not_sent",
] as const satisfies readonly AutonomousSourcingLookupRecordedOutcome[];
const failureCodes = [
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
] as const satisfies readonly AutonomousSourcingCycleFailureCode[];

/** The Role read lists at most this many companies; the door sets `truncated` beyond it. */
const maximumTargets = 200;
/** A cycle reads at most this many Role Brain items. */
const maximumPendingLookups = 50;
const maximumCostMicroUsd = 1_000_000_000;

const roleKeys = [
  "outcome",
  "roleJson",
  "cycleJson",
  "spendJson",
  "targetsJson",
  "targetsTruncated",
] as const;
const roleSummaryKeys = [
  "roleId",
  "roleTitle",
  "companyId",
  "companyName",
  "enabled",
  "pauseReason",
  "startBlocker",
] as const;
const cycleKeys = [
  "cycleId",
  "cycleNumber",
  "status",
  "trigger",
  "stopReason",
  "failureReason",
  "costMicroUsd",
  "startedAt",
  "completedAt",
  "roleBrainVersionId",
] as const;
const spendKeys = [
  "monthSpendMicroUsd",
  "monthlyCapMicroUsd",
  "cycleCapMicroUsd",
  "policyVersionId",
] as const;
const targetKeys = [
  "targetCompanyId",
  "sourceText",
  "name",
  "domain",
  "status",
  "statusReason",
  "lookupCostMicroUsd",
] as const;
const requestKeys = [
  "outcome",
  "cycleId",
  "cycleNumber",
  "outboxEventId",
  "wasReplayed",
  "decisionsSinceCycle",
  "decisionBatchMin",
] as const;
const requestOutcomes = [
  "requested",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "idempotency_conflict",
  "too_few_decisions",
  "waiting_for_learning",
  ...startBlockers,
] as const satisfies readonly RequestAutonomousSourcingCycleOutcome[];

function readSummary(value: unknown): AutonomousSourcingRoleSummary {
  const record = readRecord(value, roleSummaryKeys);
  const enabled = readBoolean(record.enabled);
  const pauseReason = readNullableMember(record.pauseReason, pauseReasons);
  // The settings table pauses only a Role that is switched on.
  if (pauseReason !== null && !enabled) fail();
  return Object.freeze({
    companyId: readUuid(record.companyId),
    companyName: readNonEmptyString(record.companyName),
    enabled,
    pauseReason,
    roleId: readUuid(record.roleId),
    roleTitle: readNonEmptyString(record.roleTitle),
    startBlocker: readNullableMember(record.startBlocker, startBlockers),
  });
}

function readCycle(value: unknown): AutonomousSourcingCycleSummary {
  const record = readRecord(value, cycleKeys);
  const status = readMember(record.status, cycleStatuses);
  const stopReason = readNullableMember(record.stopReason, stopReasons);
  const failureReason = readNullableString(record.failureReason);
  const startedAt =
    record.startedAt === null
      ? null
      : new Date(readTimestampText(record.startedAt));
  const completedAt =
    record.completedAt === null
      ? null
      : new Date(readTimestampText(record.completedAt));
  const ended = status === "completed" || status === "failed";
  // The tables allow a stop reason on a completed cycle and a failure reason on
  // a failed one, and an end time exactly when the cycle ended.
  if (stopReason !== null && status !== "completed") fail();
  if (failureReason !== null && (status !== "failed" || failureReason === "")) {
    fail();
  }
  if (ended !== (completedAt !== null)) fail();
  return Object.freeze({
    completedAt,
    costMicroUsd: readInteger(record.costMicroUsd, 0),
    cycleId: readUuid(record.cycleId),
    cycleNumber: readInteger(record.cycleNumber, 1),
    failureReason,
    roleBrainVersionId: readUuid(record.roleBrainVersionId),
    startedAt,
    status,
    stopReason,
    trigger: readMember(record.trigger, cycleTriggers),
  });
}

function readSpend(value: unknown): AutonomousSourcingSpend {
  const record = readRecord(value, spendKeys);
  return Object.freeze({
    cycleCapMicroUsd: readInteger(record.cycleCapMicroUsd, 1),
    monthSpendMicroUsd: readInteger(record.monthSpendMicroUsd, 0),
    monthlyCapMicroUsd: readInteger(record.monthlyCapMicroUsd, 1),
    policyVersionId: readUuid(record.policyVersionId),
  });
}

function readTarget(value: unknown): AutonomousSourcingTargetCompanyView {
  const record = readRecord(value, targetKeys);
  const status = readMember(record.status, targetStatuses);
  const statusReason = readNullableMember(
    record.statusReason,
    targetStatusReasons,
  );
  // A reason is kept only for a company that is not found or dropped.
  if (statusReason !== null && status !== "not_found" && status !== "dropped") {
    fail();
  }
  const domain = readNullableString(record.domain);
  if (domain === "") fail();
  return Object.freeze({
    domain,
    lookupCostMicroUsd: readNullableInteger(
      record.lookupCostMicroUsd,
      0,
      maximumCostMicroUsd,
    ),
    name: readNonEmptyString(record.name),
    sourceText: readNonEmptyString(record.sourceText),
    status,
    statusReason,
    targetCompanyId: readUuid(record.targetCompanyId),
  });
}

function readRoleView(
  row: Readonly<Record<string, unknown>>,
): AutonomousSourcingRoleView {
  if (!Array.isArray(row.targetsJson)) fail();
  if (row.targetsJson.length > maximumTargets) fail();
  const targets = row.targetsJson.map(readTarget);
  if (
    new Set(targets.map((target) => target.targetCompanyId)).size !==
    targets.length
  ) {
    fail();
  }
  const cycle = row.cycleJson === null ? null : readCycle(row.cycleJson);
  // The list belongs to a cycle's Role Brain version, so it is empty without one.
  if (cycle === null && targets.length > 0) fail();
  const targetsTruncated = readBoolean(row.targetsTruncated);
  if (targetsTruncated && targets.length !== maximumTargets) fail();
  return Object.freeze({
    cycle,
    role: readSummary(row.roleJson),
    spend: readSpend(row.spendJson),
    targets: Object.freeze(targets),
    targetsTruncated,
  });
}

/** The web doors: read one Role's page and start a cycle. */
export function createAutonomousSourcingCycleRepository(
  execute: AutonomousSourcingCycleQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingCyclePort {
  return Object.freeze({
    async loadAutonomousSourcingRole(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingRolePortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.role_json as "roleJson",
            loaded.cycle_json as "cycleJson", loaded.spend_json as "spendJson",
            loaded.targets_json as "targetsJson",
            loaded.targets_truncated as "targetsTruncated"
          from private.load_autonomous_sourcing_role_v2(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, roleKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (
            row.roleJson !== null ||
            row.cycleJson !== null ||
            row.spendJson !== null ||
            row.targetsJson !== null ||
            row.targetsTruncated !== null
          ) {
            throw new Error();
          }
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readRoleView(row),
        });
      } catch {
        throw createError();
      }
    },
    async requestAutonomousSourcingCycle(
      command: RequestAutonomousSourcingCycleCommand,
    ): Promise<RequestAutonomousSourcingCycleResult> {
      try {
        const memberId = normalizeUuidInput(command.actorMemberId);
        const authUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          memberId === null ||
          authUserId === null ||
          roleId === null ||
          idempotencyKey === null ||
          correlationId === null
        ) {
          throw new Error();
        }
        const rows = await execute`
          select requested.outcome, requested.cycle_id as "cycleId",
            requested.cycle_number as "cycleNumber",
            requested.outbox_event_id as "outboxEventId",
            requested.was_replayed as "wasReplayed",
            requested.decisions_since_cycle as "decisionsSinceCycle",
            requested.decision_batch_min as "decisionBatchMin"
          from private.request_autonomous_sourcing_cycle_v3(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as requested
        `;
        const row = readSingleRow(rows, requestKeys);
        const outcome = readMember(row.outcome, requestOutcomes);
        const wasReplayed = readBoolean(row.wasReplayed);
        if (wasReplayed !== (outcome === "replayed")) throw new Error();
        const decisionsSinceCycle = readNullableInteger(
          row.decisionsSinceCycle,
          0,
        );
        const decisionBatchMin = readNullableInteger(
          row.decisionBatchMin,
          1,
          100,
        );
        // The batch is read with the policy, which a request refused before it
        // got that far never reads. Too few decisions needs both, and says so.
        if (
          outcome === "too_few_decisions" &&
          (decisionsSinceCycle === null ||
            decisionBatchMin === null ||
            decisionsSinceCycle >= decisionBatchMin)
        ) {
          throw new Error();
        }
        const carriesCycle = outcome === "requested" || outcome === "replayed";
        if (!carriesCycle) {
          if (
            row.cycleId !== null ||
            row.cycleNumber !== null ||
            row.outboxEventId !== null
          ) {
            throw new Error();
          }
          return Object.freeze({
            cycleId: null,
            cycleNumber: null,
            decisionBatchMin,
            decisionsSinceCycle,
            outboxEventId: null,
            outcome,
            wasReplayed,
          });
        }
        return Object.freeze({
          cycleId: readUuid(row.cycleId),
          cycleNumber: readInteger(row.cycleNumber, 1),
          decisionBatchMin,
          decisionsSinceCycle,
          outboxEventId: readUuid(row.outboxEventId),
          outcome,
          wasReplayed,
        });
      } catch {
        throw createError();
      }
    },
  });
}

const claimKeys = [
  "outcome",
  "cycleId",
  "roleId",
  "companyId",
  "claimToken",
  "leaseExpiresAt",
  "pendingLookupsJson",
] as const;
const pendingKeys = ["targetCompanyId", "queryText"] as const;
const beginKeys = ["outcome", "lookupId"] as const;
const beginOutcomes = [
  "admitted",
  "skipped",
  "already_dispatched",
  "stale",
  "not_found",
  "invalid_request",
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
] as const;
const recordOutcomes = [
  "recorded",
  "late_cost_recorded",
  "unchanged",
  "invalid_request",
  "not_found",
] as const;
const releaseOutcomes = ["released", "stale", "invalid_state"] as const;
const finalizeKeys = [
  "outcome",
  "targetsCount",
  "resolvedCount",
  "unresolvedCount",
  "pendingCount",
] as const;
const finalizeOutcomes = [
  "completed",
  "replayed",
  "stale",
  "invalid_state",
  "invalid_request",
] as const;
const failOutcomes = ["failed", "stale", "invalid_request"] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;
const deadLetterOutcomes = [
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const;

function readPendingLookup(value: unknown): AutonomousSourcingPendingLookup {
  const record = readRecord(value, pendingKeys);
  const queryText = readNonEmptyString(record.queryText);
  if (queryText.length > 200) fail();
  return Object.freeze({
    queryText,
    targetCompanyId: readUuid(record.targetCompanyId),
  });
}

function readClaim(
  row: Readonly<Record<string, unknown>>,
): ClaimAutonomousSourcingCyclePortResult {
  const outcome = readMember(row.outcome, [
    "claimed",
    "busy",
    "stale",
    "not_found",
  ] as const);
  if (outcome === "claimed") {
    if (!Array.isArray(row.pendingLookupsJson)) fail();
    if (row.pendingLookupsJson.length > maximumPendingLookups) fail();
    const pendingLookups = row.pendingLookupsJson.map(readPendingLookup);
    if (
      new Set(pendingLookups.map((pending) => pending.targetCompanyId)).size !==
      pendingLookups.length
    ) {
      fail();
    }
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      companyId: readUuid(row.companyId),
      cycleId: readUuid(row.cycleId),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      pendingLookups: Object.freeze(pendingLookups),
      roleId: readUuid(row.roleId),
    });
  }
  if (
    row.roleId !== null ||
    row.companyId !== null ||
    row.claimToken !== null ||
    row.pendingLookupsJson !== null
  ) {
    fail();
  }
  if (outcome === "busy") {
    readUuid(row.cycleId);
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  if (outcome === "stale") {
    readUuid(row.cycleId);
    return Object.freeze({ outcome });
  }
  if (row.cycleId !== null) fail();
  return Object.freeze({ outcome });
}

function readBegin(
  row: Readonly<Record<string, unknown>>,
): BeginAutonomousSourcingTargetLookupPortResult {
  const outcome = readMember(row.outcome, beginOutcomes);
  if (outcome === "admitted") {
    return Object.freeze({ lookupId: readUuid(row.lookupId), outcome });
  }
  if (row.lookupId !== null) fail();
  return Object.freeze({ outcome });
}

function readCount(value: unknown): number {
  return readInteger(value, 0, 1_000);
}

function readFinalize(
  row: Readonly<Record<string, unknown>>,
): FinalizeAutonomousSourcingCyclePortResult {
  const outcome = readMember(row.outcome, finalizeOutcomes);
  if (outcome === "completed" || outcome === "replayed") {
    const targetsCount = readCount(row.targetsCount);
    const resolvedCount = readCount(row.resolvedCount);
    const unresolvedCount = readCount(row.unresolvedCount);
    const pendingCount = readCount(row.pendingCount);
    if (resolvedCount + unresolvedCount + pendingCount > targetsCount) fail();
    return Object.freeze({
      outcome,
      pendingCount,
      resolvedCount,
      targetsCount,
      unresolvedCount,
    });
  }
  if (
    row.targetsCount !== null ||
    row.resolvedCount !== null ||
    row.unresolvedCount !== null ||
    row.pendingCount !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

function readDeadLetter(
  row: Readonly<Record<string, unknown>>,
): DeadLetterAutonomousSourcingCyclePortResult {
  const outcome = readMember(row.outcome, deadLetterOutcomes);
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  if (row.retryAt !== null) fail();
  return Object.freeze({ outcome });
}

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireMember<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    throw new Error();
  }
  return value as T;
}

/** The text and cost operands of one record, checked before anything is sent. */
function recordOperands(command: RecordAutonomousSourcingTargetLookupCommand) {
  const outcome = requireMember(command.outcome, recordedOutcomes);
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(command.errorCode, lookupErrorCodes);
  if (
    !Number.isSafeInteger(command.costMicroUsd) ||
    command.costMicroUsd < 0 ||
    command.costMicroUsd > maximumCostMicroUsd ||
    typeof command.costReported !== "boolean"
  ) {
    throw new Error();
  }
  const text = (value: string | null, maximum: number): string | null => {
    if (value === null) return null;
    if (
      typeof value !== "string" ||
      value.trim() === "" ||
      value.length > maximum
    ) {
      throw new Error();
    }
    return value;
  };
  return {
    costMicroUsd: command.costMicroUsd,
    costReported: command.costReported,
    domain: text(command.domain, 253),
    errorCode,
    lookupId: requireUuid(command.lookupId),
    name: text(command.name, 500),
    outcome,
    providerCompanyId: text(command.providerCompanyId, 64),
  };
}

/** The worker doors around the claim, the paid lookup and the cycle's end. */
export function createAutonomousSourcingCycleWorkerRepository(
  execute: AutonomousSourcingCycleQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingCycleWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimAutonomousSourcingCycle: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select claimed.outcome, claimed.cycle_id as "cycleId",
            claimed.role_id as "roleId", claimed.company_id as "companyId",
            claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.pending_lookups_json as "pendingLookupsJson"
          from private.claim_autonomous_sourcing_cycle(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(readSingleRow(rows, claimKeys));
      }),
    beginAutonomousSourcingTargetLookup: (
      command: BeginAutonomousSourcingTargetLookupCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const targetCompanyId = requireUuid(command.targetCompanyId);
        const skipReason =
          command.skipReason === null
            ? null
            : requireMember(command.skipReason, ["query_refused"] as const);
        const rows = await execute`
          select begun.outcome, begun.lookup_id as "lookupId"
          from private.begin_autonomous_sourcing_target_lookup(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${targetCompanyId}::pg_catalog.uuid,
            ${skipReason}::pg_catalog.text) as begun
        `;
        return readBegin(readSingleRow(rows, beginKeys));
      }),
    recordAutonomousSourcingTargetLookup: (
      command: RecordAutonomousSourcingTargetLookupCommand,
    ) =>
      run(async (): Promise<RecordAutonomousSourcingTargetLookupPortResult> => {
        const operands = recordOperands(command);
        const rows = await execute`
          select recorded.outcome
          from private.record_autonomous_sourcing_target_lookup(
            ${operands.lookupId}::pg_catalog.uuid,
            ${operands.outcome}::pg_catalog.text,
            ${operands.providerCompanyId}::pg_catalog.text,
            ${operands.name}::pg_catalog.text,
            ${operands.domain}::pg_catalog.text,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costReported}::pg_catalog.bool,
            ${operands.errorCode}::pg_catalog.text) as recorded
        `;
        const row = readSingleRow(rows, ["outcome"]);
        return Object.freeze({
          outcome: readMember(row.outcome, recordOutcomes),
        });
      }),
    releaseAutonomousSourcingCycle: (
      command: Readonly<{ cycleId: string; claimToken: string }>,
    ) =>
      run(async (): Promise<ReleaseAutonomousSourcingCyclePortResult> => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select released.outcome
          from private.release_autonomous_sourcing_cycle(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as released
        `;
        const row = readSingleRow(rows, ["outcome"]);
        return Object.freeze({
          outcome: readMember(row.outcome, releaseOutcomes),
        });
      }),
    finalizeAutonomousSourcingCycle: (
      command: Readonly<{
        cycleId: string;
        claimToken: string;
        stopReason: AutonomousSourcingStopReason | null;
      }>,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const stopReason =
          command.stopReason === null
            ? null
            : requireMember(command.stopReason, stopReasons);
        const rows = await execute`
          select finalized.outcome, finalized.targets_count as "targetsCount",
            finalized.resolved_count as "resolvedCount",
            finalized.unresolved_count as "unresolvedCount",
            finalized.pending_count as "pendingCount"
          from private.finalize_autonomous_sourcing_cycle(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${stopReason}::pg_catalog.text) as finalized
        `;
        return readFinalize(readSingleRow(rows, finalizeKeys));
      }),
    failAutonomousSourcingCycle: (
      command: Readonly<{
        cycleId: string;
        claimToken: string;
        errorCode: AutonomousSourcingCycleFailureCode;
      }>,
    ) =>
      run(async (): Promise<FailAutonomousSourcingCyclePortResult> => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const errorCode = requireMember(command.errorCode, failureCodes);
        const rows = await execute`
          select failed.outcome
          from private.fail_autonomous_sourcing_cycle(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${errorCode}::pg_catalog.text) as failed
        `;
        const row = readSingleRow(rows, ["outcome"]);
        return Object.freeze({
          outcome: readMember(row.outcome, failOutcomes),
        });
      }),
    deadLetterAutonomousSourcingCycle: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select dead_lettered.outcome, dead_lettered.retry_at as "retryAt"
          from private.dead_letter_autonomous_sourcing_cycle(
            ${id}::pg_catalog.uuid) as dead_lettered
        `;
        return readDeadLetter(readSingleRow(rows, deadLetterKeys));
      }),
  });
}
