import type {
  LoadSourcingRunPreparationCommand,
  LoadSourcingRunPreparationResult,
  LoadSourcingRunSummaryCommand,
  LoadSourcingRunSummaryPortResult,
  PersistRoleSourcingActivationCommand,
  PersistSourcingRunCommand,
  RoleSourcingActivationPortResult,
  RoleSourcingActivationStore,
  SourcingRunCommandPortResult,
  SourcingRunCommandStore,
  SourcingRunReadStore,
  SourcingRunExecutionPolicy,
  StrategyIndexedValueCheck,
} from "@provena/application";

export type SourcingRunQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type SourcingRunRepository = RoleSourcingActivationStore &
  SourcingRunCommandStore &
  SourcingRunReadStore;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function checksum(value: unknown): string | null {
  return typeof value === "string" && checksumPattern.test(value)
    ? value
    : null;
}

function safeInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function executionPolicy(value: unknown): SourcingRunExecutionPolicy | null {
  const policy = record(value);
  if (policy?.outcome === "unavailable") {
    return Object.freeze({ outcome: "unavailable" });
  }
  if (
    policy?.outcome !== "available" ||
    typeof policy.scoringCostPolicyId !== "string" ||
    !/^[a-z0-9][a-z0-9._:-]{0,127}$/u.test(policy.scoringCostPolicyId) ||
    safeInteger(policy.scoringReservationMilliUsdPerCandidate) === null ||
    (policy.scoringReservationMilliUsdPerCandidate as number) <= 0
  ) {
    return null;
  }
  return Object.freeze({
    outcome: "available",
    scoringCostPolicyId: policy.scoringCostPolicyId,
    scoringReservationMilliUsdPerCandidate:
      policy.scoringReservationMilliUsdPerCandidate as number,
  });
}

function date(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
}

function nullableDate(value: unknown): Date | null | undefined {
  return value === null ? null : (date(value) ?? undefined);
}

function singleResult(rows: unknown): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Invalid sourcing database result.");
  }
  const row = record(rows[0]);
  if (row === null || Object.keys(row).length !== 1) {
    throw new Error("Invalid sourcing database result.");
  }
  const result = record(row.result);
  if (result === null || result.schemaVersion !== 1) {
    throw new Error("Invalid sourcing database result.");
  }
  return result;
}

function indexedChecks(
  value: unknown,
): readonly StrategyIndexedValueCheck[] | null {
  if (!Array.isArray(value)) return null;
  const checks: StrategyIndexedValueCheck[] = [];
  for (const candidate of value) {
    const item = record(candidate);
    if (
      item === null ||
      typeof item.field !== "string" ||
      typeof item.filterId !== "string" ||
      typeof item.requestedValue !== "string" ||
      !["exact", "mismatch", "unverified"].includes(String(item.status)) ||
      !Array.isArray(item.suggestions) ||
      item.suggestions.some((suggestion) => typeof suggestion !== "string")
    ) {
      return null;
    }
    checks.push({
      field: item.field as StrategyIndexedValueCheck["field"],
      filterId: item.filterId,
      requestedValue: item.requestedValue,
      status: item.status as StrategyIndexedValueCheck["status"],
      suggestions: Object.freeze([...(item.suggestions as string[])]),
    });
  }
  return Object.freeze(checks);
}

function mapActivation(
  value: Record<string, unknown>,
): RoleSourcingActivationPortResult {
  if (value.outcome === "activated" || value.outcome === "replayed") {
    const roleId = uuid(value.roleId);
    const roleLockVersion = safeInteger(value.roleLockVersion);
    const activatedAt = date(value.activatedAt);
    if (
      roleId === null ||
      roleLockVersion === null ||
      activatedAt === null ||
      typeof value.replayed !== "boolean"
    ) {
      throw new Error("Invalid sourcing activation result.");
    }
    return Object.freeze({
      activatedAt,
      outcome: value.outcome,
      replayed: value.replayed,
      roleId,
      roleLockVersion,
      schemaVersion: 1 as const,
    });
  }
  const outcome = String(value.outcome);
  if (
    [
      "already_active",
      "company_brain_unavailable",
      "forbidden",
      "idempotency_conflict",
      "inactive",
      "invalid_input",
      "not_found",
      "role_brain_not_approved",
      "stale",
      "strategy_missing",
      "strategy_requires_compatibility_review",
      "strategy_unapproved",
      "strategy_upstream_stale",
      "time_zone_required",
    ].includes(outcome)
  ) {
    return Object.freeze({
      outcome: outcome as Exclude<
        RoleSourcingActivationPortResult["outcome"],
        "activated" | "replayed"
      >,
      schemaVersion: 1 as const,
    });
  }
  throw new Error("Invalid sourcing activation outcome.");
}

function mapPreparation(
  value: Record<string, unknown>,
): LoadSourcingRunPreparationResult {
  if (value.outcome === "forbidden")
    return Object.freeze({ outcome: "forbidden" });
  if (value.outcome === "not_found")
    return Object.freeze({ outcome: "not_found" });
  if (value.outcome !== "ready" && value.outcome !== "account_unavailable")
    return Object.freeze({ outcome: "unavailable" });

  const roleId = uuid(value.roleId);
  const companyId = uuid(value.companyId);
  const strategyId = uuid(value.strategyId);
  const strategyVersionId = uuid(value.strategyVersionId);
  const approvalId = uuid(value.strategyApprovalId);
  const roleBrainVersionId = uuid(value.roleBrainVersionId);
  const companyBrainVersionId = uuid(value.companyBrainVersionId);
  const strategyRootLockVersion = safeInteger(value.strategyRootLockVersion);
  const roleLockVersion = safeInteger(value.roleLockVersion);
  const contentChecksum = checksum(value.strategyContentChecksum);
  const groundingChecksum = checksum(value.strategyGroundingChecksum);
  const checks = indexedChecks(value.indexedValueChecks);
  const policy = executionPolicy(value.executionPolicy);
  const feedbackReadiness = record(value.feedbackReadiness);
  const maximumExclusions = safeInteger(value.maximumExclusions);
  if (
    roleId === null ||
    companyId === null ||
    strategyId === null ||
    strategyVersionId === null ||
    approvalId === null ||
    roleBrainVersionId === null ||
    companyBrainVersionId === null ||
    strategyRootLockVersion === null ||
    roleLockVersion === null ||
    contentChecksum === null ||
    groundingChecksum === null ||
    value.filtersSchemaVersion !== 2 ||
    value.criteriaSchemaVersion !== 1 ||
    value.mappingContractId !==
      "crust-person-search-2025-11-01.strategy-filters-v2" ||
    typeof value.asOfDateUtc !== "string" ||
    !datePattern.test(value.asOfDateUtc) ||
    checks === null ||
    !Array.isArray(value.excludedLinkedInProfileUrls) ||
    value.excludedLinkedInProfileUrls.some(
      (item) => typeof item !== "string",
    ) ||
    policy === null ||
    feedbackReadiness === null ||
    maximumExclusions === null ||
    maximumExclusions > 5_000
  ) {
    throw new Error("Invalid sourcing preparation result.");
  }
  const feedback =
    feedbackReadiness.outcome === "first_crust_run"
      ? ({ outcome: "first_crust_run" } as const)
      : feedbackReadiness.outcome === "required"
        ? ({ outcome: "required" } as const)
        : feedbackReadiness.outcome === "stale"
          ? ({ outcome: "stale" } as const)
          : feedbackReadiness.outcome === "accepted" &&
              uuid(feedbackReadiness.strategyFeedbackReviewId) !== null
            ? ({
                outcome: "accepted" as const,
                strategyFeedbackReviewId: uuid(
                  feedbackReadiness.strategyFeedbackReviewId,
                ) as string,
              } as const)
            : null;
  if (feedback === null)
    throw new Error("Invalid sourcing feedback readiness.");
  return Object.freeze({
    outcome: "loaded" as const,
    preparation: Object.freeze({
      accountContext: value.capabilityContext,
      approved: true,
      asOfDateUtc: value.asOfDateUtc,
      excludedLinkedInProfileUrls: Object.freeze([
        ...(value.excludedLinkedInProfileUrls as string[]),
      ]),
      executionPolicy: policy,
      feedbackReadiness: Object.freeze(feedback),
      indexedValueChecks: checks,
      maximumExclusions,
      roleActive: value.roleStatus === "active",
      roleLockVersion,
      searchAdmissionProof: value.searchAdmissionProof,
      strategy: Object.freeze({
        content: value.content,
        identity: Object.freeze({
          approvalId,
          companyBrainVersionId,
          companyId,
          contentChecksum,
          criteriaSchemaVersion: 1 as const,
          filtersSchemaVersion: 2 as const,
          groundingChecksum,
          mappingContractId:
            "crust-person-search-2025-11-01.strategy-filters-v2" as const,
          roleBrainVersionId,
          strategyId,
          strategyRootLockVersion,
          strategyVersionId,
        }),
      }),
      upstreamCurrent: true,
    }),
  });
}

function mapStart(
  value: Record<string, unknown>,
): SourcingRunCommandPortResult {
  if (value.outcome === "created" || value.outcome === "replayed") {
    const sourcingRunId = uuid(value.sourcingRunId);
    const jobRunId = uuid(value.jobRunId);
    const outboxEventId = uuid(value.outboxEventId);
    const correlationId = uuid(value.correlationId);
    const roleId = uuid(value.roleId);
    const requestHash = checksum(value.requestHash);
    const runNumber = safeInteger(value.runNumber);
    const requestedBatchSize = safeInteger(value.requestedBatchSize);
    if (
      sourcingRunId === null ||
      jobRunId === null ||
      outboxEventId === null ||
      correlationId === null ||
      roleId === null ||
      requestHash === null ||
      runNumber === null ||
      runNumber < 1 ||
      requestedBatchSize === null ||
      requestedBatchSize < 100 ||
      requestedBatchSize > 500 ||
      value.status !== "queued" ||
      typeof value.replayed !== "boolean"
    ) {
      throw new Error("Invalid sourcing start result.");
    }
    return Object.freeze({
      correlationId,
      jobRunId,
      outboxEventId,
      outcome: value.outcome,
      replayed: value.replayed,
      requestedBatchSize,
      requestHash,
      roleId,
      runNumber,
      schemaVersion: 1 as const,
      sourcingRunId,
      status: "queued" as const,
    });
  }
  const outcome = String(value.outcome);
  if (
    [
      "already_active",
      "capability_stale",
      "company_brain_unavailable",
      "exclusion_capacity_reached",
      "feedback_review_mismatch",
      "feedback_required",
      "feedback_review_required",
      "forbidden",
      "idempotency_conflict",
      "inactive",
      "indexed_values_stale",
      "invalid_input",
      "not_found",
      "previous_run_incomplete",
      "role_brain_not_approved",
      "stale",
      "stale_request",
      "strategy_missing",
      "strategy_requires_compatibility_review",
      "strategy_unapproved",
      "strategy_upstream_stale",
    ].includes(outcome)
  ) {
    return Object.freeze({
      outcome: outcome as Exclude<
        SourcingRunCommandPortResult["outcome"],
        "created" | "replayed"
      >,
      schemaVersion: 1 as const,
    });
  }
  throw new Error("Invalid sourcing start outcome.");
}

function mapSummary(
  value: Record<string, unknown>,
): LoadSourcingRunSummaryPortResult {
  if (value.outcome === "forbidden") {
    return Object.freeze({ outcome: "forbidden", schemaVersion: 1 as const });
  }
  if (value.outcome === "not_found") {
    return Object.freeze({ outcome: "not_found", schemaVersion: 1 as const });
  }
  if (value.outcome !== "ready")
    throw new Error("Invalid sourcing summary outcome.");
  const roleId = uuid(value.roleId);
  const roleStatuses = ["active", "archived", "draft", "paused"] as const;
  if (
    roleId === null ||
    !roleStatuses.includes(value.roleStatus as (typeof roleStatuses)[number])
  ) {
    throw new Error("Invalid sourcing summary.");
  }
  if (value.latestRun === null) {
    return Object.freeze({
      latestRun: null,
      outcome: "ready" as const,
      roleId,
      roleStatus: value.roleStatus as (typeof roleStatuses)[number],
      schemaVersion: 1 as const,
    });
  }
  const run = record(value.latestRun);
  if (run === null) throw new Error("Invalid sourcing summary.");
  const runId = uuid(run.id);
  const runNumber = safeInteger(run.runNumber);
  const requestedBatchSize = safeInteger(run.requestedBatchSize);
  const returnedCount = safeInteger(run.returnedCount);
  const netNewCount = safeInteger(run.netNewCount);
  const qualifiedCount = safeInteger(run.qualifiedCount);
  const createdAt = date(run.createdAt);
  const startedAt = nullableDate(run.startedAt);
  const completedAt = nullableDate(run.completedAt);
  const roleBrainVersionId = uuid(run.roleBrainVersionId);
  const companyBrainVersionId = uuid(run.companyBrainVersionId);
  const strategyVersionId = uuid(run.strategyVersionId);
  const requestHash = checksum(run.requestHash);
  const strategyFeedbackReviewId =
    run.strategyFeedbackReviewId === null
      ? null
      : uuid(run.strategyFeedbackReviewId);
  const statuses = [
    "queued",
    "running",
    "evaluating",
    "partially_completed",
    "completed",
    "failed",
    "cancelled",
  ] as const;
  if (
    runId === null ||
    runNumber === null ||
    runNumber < 1 ||
    requestedBatchSize === null ||
    returnedCount === null ||
    netNewCount === null ||
    qualifiedCount === null ||
    createdAt === null ||
    startedAt === undefined ||
    completedAt === undefined ||
    roleBrainVersionId === null ||
    companyBrainVersionId === null ||
    strategyVersionId === null ||
    requestHash === null ||
    (strategyFeedbackReviewId === null &&
      run.strategyFeedbackReviewId !== null) ||
    typeof run.asOfDateUtc !== "string" ||
    !datePattern.test(run.asOfDateUtc) ||
    !statuses.includes(run.status as (typeof statuses)[number]) ||
    (run.failureCode !== null && typeof run.failureCode !== "string")
  ) {
    throw new Error("Invalid sourcing summary.");
  }
  return Object.freeze({
    latestRun: Object.freeze({
      asOfDateUtc: run.asOfDateUtc as string,
      companyBrainVersionId,
      completedAt,
      createdAt,
      failureCode: run.failureCode as string | null,
      netNewCount,
      qualifiedCount,
      requestedBatchSize,
      requestHash,
      returnedCount,
      id: runId,
      runNumber,
      roleBrainVersionId,
      startedAt,
      status: run.status as (typeof statuses)[number],
      strategyFeedbackReviewId,
      strategyVersionId,
    }),
    outcome: "ready" as const,
    roleId,
    roleStatus: value.roleStatus as (typeof roleStatuses)[number],
    schemaVersion: 1 as const,
  });
}

export function createSourcingRunRepository(
  execute: SourcingRunQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Sourcing Run database unavailable."),
): SourcingRunRepository {
  return Object.freeze({
    async activateRoleForSourcing(
      command: PersistRoleSourcingActivationCommand,
    ) {
      try {
        const expected = command.expectedStrategy;
        const rows = await execute`
          select private.activate_role_for_sourcing(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.roleId}::pg_catalog.uuid,
            ${command.expectedRoleLockVersion}::bigint,
            ${command.reviewedTimeZone}::pg_catalog.text,
            ${expected.strategyId}::pg_catalog.uuid,
            ${expected.strategyVersionId}::pg_catalog.uuid,
            ${expected.strategyRootLockVersion}::bigint,
            ${expected.contentChecksum}::pg_catalog.text,
            ${expected.groundingChecksum}::pg_catalog.text,
            ${expected.approvalId}::pg_catalog.uuid,
            ${expected.roleBrainVersionId}::pg_catalog.uuid,
            ${expected.companyId}::pg_catalog.uuid,
            ${expected.companyBrainVersionId}::pg_catalog.uuid,
            ${expected.filtersSchemaVersion}::integer,
            ${expected.criteriaSchemaVersion}::integer,
            ${expected.mappingContractId}::pg_catalog.text,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid
          ) as result
        `;
        return mapActivation(singleResult(rows));
      } catch {
        throw createError();
      }
    },

    async loadSourcingRunPreparation(
      command: LoadSourcingRunPreparationCommand,
    ) {
      try {
        const rows = await execute`
          select private.load_sourcing_run_preparation(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.roleId}::pg_catalog.uuid
          ) as result
        `;
        return mapPreparation(singleResult(rows));
      } catch {
        throw createError();
      }
    },

    async startSourcingRun(command: PersistSourcingRunCommand) {
      try {
        const expected = command.expectedStrategy;
        const prepared = command.preparedRequest;
        const rows = await execute`
          select private.request_sourcing_run(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.roleId}::pg_catalog.uuid,
            ${command.expectedRoleLockVersion}::bigint,
            ${expected.strategyId}::pg_catalog.uuid,
            ${expected.strategyVersionId}::pg_catalog.uuid,
            ${expected.strategyRootLockVersion}::bigint,
            ${expected.contentChecksum}::pg_catalog.text,
            ${expected.groundingChecksum}::pg_catalog.text,
            ${expected.approvalId}::pg_catalog.uuid,
            ${expected.roleBrainVersionId}::pg_catalog.uuid,
            ${expected.companyId}::pg_catalog.uuid,
            ${expected.companyBrainVersionId}::pg_catalog.uuid,
            ${expected.filtersSchemaVersion}::integer,
            ${expected.criteriaSchemaVersion}::integer,
            ${expected.mappingContractId}::pg_catalog.text,
            ${command.strategyFeedbackReviewId}::pg_catalog.uuid,
            ${command.requestedBatchSize}::integer,
            ${command.asOfDateUtc}::date,
            ${JSON.stringify(prepared.request)}::pg_catalog.jsonb,
            ${prepared.requestHash}::pg_catalog.text,
            ${prepared.filterHash}::pg_catalog.text,
            ${command.projectionHash}::pg_catalog.text,
            ${command.exclusionHash}::pg_catalog.text,
            ${command.maximumExclusions}::integer,
            ${prepared.serializedRequestBytes}::integer,
            ${JSON.stringify(command.capabilityContext)}::pg_catalog.jsonb,
            ${command.capabilityContextChecksum}::pg_catalog.text,
            ${JSON.stringify(command.searchAdmissionProof)}::pg_catalog.jsonb,
            ${JSON.stringify(command.indexedValueChecks)}::pg_catalog.jsonb,
            ${command.indexedValueChecksChecksum}::pg_catalog.text,
            ${command.scoringCostPolicyId}::pg_catalog.text,
            ${command.scoringMaximumMilliCredits}::bigint,
            ${command.reservedSearchMilliCredits}::bigint,
            ${command.sourcingContractVersion}::integer,
            ${command.scoringPolicyVersion}::integer,
            ${command.thresholdsVersion}::integer,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid
          ) as result
        `;
        return mapStart(singleResult(rows));
      } catch {
        throw createError();
      }
    },

    async loadSourcingRunSummary(command: LoadSourcingRunSummaryCommand) {
      try {
        const rows = await execute`
          select private.load_sourcing_run_summary(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.roleId}::pg_catalog.uuid
          ) as result
        `;
        return mapSummary(singleResult(rows));
      } catch {
        throw createError();
      }
    },
  });
}
