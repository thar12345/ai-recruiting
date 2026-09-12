import type {
  AuthorizeSourcingSearchReplacementResult,
  MarkSourcingSearchAttemptCallingResult,
  ProfessionalSearchRequest,
  SourcingSearchReplacementStore,
  SourcingSearchStore,
} from "@provena/application";

export type SourcingSearchQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type RegisterSourcingRunWorkflowInput = Readonly<{
  sourcingRunId: string;
  expectedCompanyId: string;
  expectedRoleId: string;
  outboxEventId: string;
  workflowRunId: string;
  correlationId: string;
}>;

export type RegisterSourcingRunWorkflowResult =
  | Readonly<{
      outcome: "registered" | "replayed";
      completionRevision: number;
      generation: number;
    }>
  | Readonly<{
      outcome: "not_found" | "stale" | "already_terminal";
    }>;

export type SourcingSearchReceiptProgress = Readonly<{
  nextOrdinal: number;
  returnedCount: number;
  ingestedCount: number;
  quarantinedCount: number;
}>;

export type LoadSourcingSearchReceiptInput = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  routeOrdinal: number;
  correlationId: string;
}>;

export type LoadSourcingRunRoutePlanInput = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  correlationId: string;
}>;

export type LoadSourcingRunRoutePlanResult =
  | Readonly<{
      outcome: "ready";
      routeCount: number;
      /** Routes that resolve a company cohort before their person Search. */
      cohortRouteOrdinals: readonly number[];
    }>
  | Readonly<{ outcome: "not_found" | "stale" }>;

export type FinishSourcingRunRouteRetrievalResult =
  | Readonly<{
      outcome: "evaluating";
      completedRouteCount: number | null;
      failedRouteCount: number | null;
    }>
  | Readonly<{
      outcome: "incomplete" | "no_receipt" | "not_found" | "stale";
    }>;

export type LoadSourcingSearchReceiptResult =
  | (SourcingSearchReceiptProgress &
      Readonly<{ outcome: "ready" | "completed" }>)
  | Readonly<{
      outcome: "pending" | "not_found" | "stale" | "unavailable";
    }>;

export type IngestSourcingSearchReceiptChunkInput = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  routeOrdinal: number;
  maximumRows: number;
  correlationId: string;
}>;

export type IngestSourcingSearchReceiptChunkResult =
  | (SourcingSearchReceiptProgress &
      Readonly<{ outcome: "advanced" | "completed" }>)
  | Readonly<{ outcome: "not_found" | "stale" | "unavailable" }>;

export interface SourcingSearchWorkflowStore {
  readonly registerSourcingRunWorkflow: (
    input: RegisterSourcingRunWorkflowInput,
  ) => Promise<RegisterSourcingRunWorkflowResult>;
  readonly loadSourcingSearchReceipt: (
    input: LoadSourcingSearchReceiptInput,
  ) => Promise<LoadSourcingSearchReceiptResult>;
  readonly ingestSourcingSearchReceiptChunk: (
    input: IngestSourcingSearchReceiptChunkInput,
  ) => Promise<IngestSourcingSearchReceiptChunkResult>;
  readonly loadSourcingRunRoutePlan: (
    input: LoadSourcingRunRoutePlanInput,
  ) => Promise<LoadSourcingRunRoutePlanResult>;
  readonly finishSourcingRunRouteRetrieval: (
    input: LoadSourcingRunRoutePlanInput,
  ) => Promise<FinishSourcingRunRouteRetrievalResult>;
}

export type SourcingSearchRepository = SourcingSearchStore &
  SourcingSearchReplacementStore &
  SourcingSearchWorkflowStore;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;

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

function integer(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function result(rows: unknown): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Invalid Sourcing Search database result.");
  }
  const row = record(rows[0]);
  const value = row === null ? null : record(row.result);
  if (value === null || value.schemaVersion !== 1) {
    throw new Error("Invalid Sourcing Search database result.");
  }
  return value;
}

function closedOutcome<T extends string>(
  value: Record<string, unknown>,
  allowed: readonly T[],
): T {
  if (
    typeof value.outcome !== "string" ||
    !allowed.includes(value.outcome as T)
  )
    throw new Error("Invalid Sourcing Search database outcome.");
  return value.outcome as T;
}

function mapProgress(
  value: Record<string, unknown>,
): SourcingSearchReceiptProgress {
  const nextOrdinal = integer(value.nextOrdinal);
  const returnedCount = integer(value.returnedCount);
  const ingestedCount = integer(value.ingestedCount);
  const quarantinedCount = integer(value.quarantinedCount);
  if (
    nextOrdinal === null ||
    returnedCount === null ||
    ingestedCount === null ||
    quarantinedCount === null ||
    returnedCount > 500 ||
    nextOrdinal > returnedCount ||
    ingestedCount + quarantinedCount !== nextOrdinal
  )
    throw new Error("Invalid Sourcing Search progress result.");
  return Object.freeze({
    ingestedCount,
    nextOrdinal,
    quarantinedCount,
    returnedCount,
  });
}

const reserveFailures = [
  "already_reserved",
  "not_found",
  "stale",
  "cancelled",
  "inactive",
  "capability_unavailable",
  "scoring_policy_unavailable",
  "billing_stopped",
  "insufficient_credit",
  "rate_wait",
  "endpoint_busy",
  "attempt_limit",
  "replacement_authorization_required",
  "unavailable",
] as const;

export function createSourcingSearchRepository(
  execute: SourcingSearchQueryExecutor,
): SourcingSearchRepository {
  return Object.freeze({
    async registerSourcingRunWorkflow(input) {
      const value = result(
        await execute`select private.register_sourcing_run_workflow_v2(
        ${input.sourcingRunId}::uuid, ${input.expectedCompanyId}::uuid,
        ${input.expectedRoleId}::uuid, ${input.outboxEventId}::uuid,
        ${input.workflowRunId}::text, ${input.correlationId}::uuid
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "registered",
        "replayed",
        "not_found",
        "stale",
        "already_terminal",
      ] as const);
      if (outcome !== "registered" && outcome !== "replayed")
        return { outcome };
      const generation = integer(value.generation);
      const completionRevision = integer(value.completionRevision);
      if (
        generation === null ||
        generation < 1 ||
        completionRevision === null ||
        completionRevision < 1
      )
        throw new Error("Invalid Sourcing Search workflow generation.");
      return Object.freeze({ completionRevision, generation, outcome });
    },

    async reserveSourcingSearchAttempt(input) {
      const value = result(
        await execute`select private.reserve_sourcing_search_attempt(
        ${input.sourcingRunId}::uuid, ${input.expectedGeneration}::bigint,
        ${input.routeOrdinal}::integer, ${input.correlationId}::uuid
      ) as result`,
      );
      if (value.outcome !== "reserved") {
        return Object.freeze({
          outcome: closedOutcome(value, reserveFailures),
        });
      }
      const fence = record(value.fence);
      const attemptId = uuid(fence?.attemptId);
      const claimToken = uuid(fence?.claimToken);
      const jobRunId = uuid(fence?.jobRunId);
      const permitId = uuid(fence?.permitId);
      const runId = uuid(fence?.runId);
      const expectedGeneration = integer(fence?.expectedGeneration);
      const attemptNumber = integer(value.attemptNumber);
      const maxCreditsMilli = integer(value.maxCreditsMilli);
      const request = record(value.request);
      if (
        attemptId === null ||
        claimToken === null ||
        jobRunId === null ||
        permitId === null ||
        runId !== input.sourcingRunId.toLowerCase() ||
        expectedGeneration !== input.expectedGeneration ||
        attemptNumber === null ||
        attemptNumber < 1 ||
        attemptNumber > 2 ||
        maxCreditsMilli === null ||
        request === null ||
        typeof value.leaseExpiresAt !== "string" ||
        !Number.isFinite(Date.parse(value.leaseExpiresAt)) ||
        typeof value.requestHash !== "string" ||
        !checksumPattern.test(value.requestHash)
      )
        throw new Error("Invalid Sourcing Search reservation result.");
      return Object.freeze({
        attemptNumber,
        fence: Object.freeze({
          attemptId,
          claimToken,
          expectedGeneration,
          jobRunId,
          permitId,
          routeOrdinal: input.routeOrdinal,
          runId,
        }),
        leaseExpiresAt: value.leaseExpiresAt,
        maxCreditsMilli,
        outcome: "reserved" as const,
        request: request as ProfessionalSearchRequest,
        requestHash: value.requestHash,
      });
    },

    async markSourcingSearchAttemptCalling(input) {
      const value = result(
        await execute`select private.mark_sourcing_search_attempt_calling(
        ${input.fence.attemptId}::uuid, ${input.fence.jobRunId}::uuid,
        ${input.fence.runId}::uuid, ${input.fence.expectedGeneration}::bigint,
        ${input.fence.routeOrdinal}::integer,
        ${input.fence.claimToken}::uuid, ${input.fence.permitId}::uuid,
        ${input.correlationId}::uuid
      ) as result`,
      );
      return Object.freeze({
        outcome: closedOutcome(value, [
          "calling",
          "already_calling",
          "stale",
          "claim_lost",
          "unavailable",
        ] as const),
      }) satisfies MarkSourcingSearchAttemptCallingResult;
    },

    async settleSourcingSearchAttempt(input) {
      const value = result(
        await execute`select private.settle_sourcing_search_attempt(
        ${input.fence.attemptId}::uuid, ${input.fence.jobRunId}::uuid,
        ${input.fence.runId}::uuid, ${input.fence.expectedGeneration}::bigint,
        ${input.fence.routeOrdinal}::integer,
        ${input.fence.claimToken}::uuid, ${input.fence.permitId}::uuid,
        ${input.correlationId}::uuid, ${JSON.stringify(input.result)}::jsonb
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "receipt_stored",
        "failed_before_dispatch",
        "refused",
        "unknown",
        "already_settled",
        "stale",
        "unavailable",
      ] as const);
      if (outcome !== "receipt_stored") return Object.freeze({ outcome });
      const acceptedCount = integer(value.acceptedCount);
      const quarantinedCount = integer(value.quarantinedCount);
      if (acceptedCount === null || quarantinedCount === null)
        throw new Error("Invalid Sourcing Search settlement counts.");
      return Object.freeze({ acceptedCount, outcome, quarantinedCount });
    },

    async authorizeSourcingSearchReplacement(input) {
      const value = result(
        await execute`select private.authorize_sourcing_search_replacement(
        ${input.actorMemberId}::uuid, ${input.actorAuthUserId}::uuid,
        ${input.sourcingRunId}::uuid, ${input.expectedGeneration}::bigint,
        ${input.predecessorAttemptId}::uuid, ${input.reason}::text,
        ${input.idempotencyKey}::uuid, ${input.correlationId}::uuid
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "authorized",
        "replayed",
        "forbidden",
        "not_found",
        "stale",
        "inactive",
        "not_ambiguous",
        "replacement_limit",
        "billing_stopped",
        "insufficient_credit",
        "idempotency_conflict",
        "invalid_input",
        "unavailable",
      ] as const);
      if (outcome !== "authorized" && outcome !== "replayed")
        return Object.freeze({ outcome });
      const sourcingRunId = uuid(value.sourcingRunId);
      const authorizationId = uuid(value.authorizationId);
      const maximumCreditsMilli = integer(value.maximumCreditsMilli);
      if (
        sourcingRunId !== input.sourcingRunId.toLowerCase() ||
        authorizationId === null ||
        maximumCreditsMilli === null
      )
        throw new Error("Invalid Sourcing Search authorization result.");
      return Object.freeze({
        authorizationId,
        maximumCreditsMilli,
        outcome,
        sourcingRunId,
      }) satisfies AuthorizeSourcingSearchReplacementResult;
    },

    async loadSourcingSearchReceipt(input) {
      const value = result(
        await execute`select private.load_sourcing_search_receipt(
        ${input.sourcingRunId}::uuid, ${input.expectedGeneration}::bigint,
        ${input.routeOrdinal}::integer, ${input.correlationId}::uuid
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "ready",
        "pending",
        "completed",
        "not_found",
        "stale",
        "unavailable",
      ] as const);
      return outcome === "ready" || outcome === "completed"
        ? Object.freeze({ outcome, ...mapProgress(value) })
        : Object.freeze({ outcome });
    },

    async ingestSourcingSearchReceiptChunk(input) {
      const value = result(
        await execute`select private.ingest_sourcing_search_receipt_chunk(
        ${input.sourcingRunId}::uuid, ${input.expectedGeneration}::bigint,
        ${input.routeOrdinal}::integer, ${input.maximumRows}::integer,
        ${input.correlationId}::uuid
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "advanced",
        "completed",
        "not_found",
        "stale",
        "unavailable",
      ] as const);
      return outcome === "advanced" || outcome === "completed"
        ? Object.freeze({ outcome, ...mapProgress(value) })
        : Object.freeze({ outcome });
    },

    async loadSourcingRunRoutePlan(input) {
      const value = result(
        await execute`select private.load_sourcing_run_route_plan(
        ${input.sourcingRunId}::uuid, ${input.expectedGeneration}::bigint,
        ${input.correlationId}::uuid
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "ready",
        "not_found",
        "stale",
      ] as const);
      if (outcome !== "ready") return Object.freeze({ outcome });
      const routeCount = integer(value.routeCount);
      const cohortRouteOrdinals = value.cohortRouteOrdinals;
      if (
        routeCount === null ||
        routeCount < 1 ||
        routeCount > 4 ||
        !Array.isArray(cohortRouteOrdinals) ||
        cohortRouteOrdinals.some(
          (ordinal, index) =>
            integer(ordinal) === null ||
            (ordinal as number) >= routeCount ||
            (index > 0 &&
              (cohortRouteOrdinals[index - 1] as number) >= ordinal),
        )
      )
        throw new Error("Invalid Sourcing Run route plan.");
      return Object.freeze({
        cohortRouteOrdinals: Object.freeze([
          ...cohortRouteOrdinals,
        ] as number[]),
        outcome,
        routeCount,
      });
    },

    async finishSourcingRunRouteRetrieval(input) {
      const value = result(
        await execute`select private.finish_sourcing_run_route_retrieval(
        ${input.sourcingRunId}::uuid, ${input.expectedGeneration}::bigint,
        ${input.correlationId}::uuid
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "evaluating",
        "incomplete",
        "no_receipt",
        "not_found",
        "stale",
      ] as const);
      if (outcome !== "evaluating") return Object.freeze({ outcome });
      return Object.freeze({
        completedRouteCount: integer(value.completedRouteCount),
        failedRouteCount: integer(value.failedRouteCount),
        outcome,
      });
    },
  } satisfies SourcingSearchRepository);
}
