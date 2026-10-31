import {
  sourcingStatusRefusals,
  sourcingStatusTurnStatuses,
} from "@provena/application";
import type {
  SourcingStatus,
  SourcingStatusActor,
  SourcingStatusOutcome,
  SourcingStatusPort,
  SourcingStatusQuery,
  SourcingStatusRefusal,
  SourcingStatusRun,
  SourcingStatusRunScoring,
  SourcingStatusThreadRun,
  SourcingStatusThreadRunCost,
  SourcingStatusTurnStatus,
  SourcingStatusViewedTurn,
} from "@provena/application";

/**
 * Adapts `private.load_sourcing_status` to the application port. The row's
 * keys are checked exactly, so a database revision this adapter was not
 * written for is refused rather than half-read.
 */
export type SourcingStatusQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const rowKeys = [
  "activeRunId",
  "activeRunStatus",
  "otherThreadTurnActive",
  "outcome",
  "runCompletedAt",
  "runEligibleCount",
  "runEvaluationJobId",
  "runHiddenCount",
  "runId",
  "runMatchCount",
  "runNearMissCount",
  "runPendingJudgementCount",
  "runPersistedRescoreBatches",
  "runScoredCount",
  "runStatus",
  "threadRunCostCapMicroUsd",
  "threadRunCostMicroUsd",
  "threadRunId",
  "threadRunMatchCount",
  "threadRunNearMissCount",
  "threadRunNotRecheckedCount",
  "threadRunPendingJudgementCount",
  "threadRunPersistedPages",
  "threadRunPoolTotalCount",
  "threadRunRecheckedCount",
  "threadRunScannedCount",
  "threadRunSource",
  "threadRunStatus",
  "viewedThreadCurrentVersionId",
  "viewedTurnId",
  "viewedTurnProgressDetail",
  "viewedTurnProgressLabel",
  "viewedTurnStatus",
  "viewedTurnUpdatedAt",
] as const;

const refusals: ReadonlySet<string> = new Set(sourcingStatusRefusals);
const turnStatuses: ReadonlySet<string> = new Set(sourcingStatusTurnStatuses);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw new Error("Invalid sourcing status identifier.");
  }
  return value;
}

function readNullableUuid(value: unknown): string | null {
  return value === null ? null : readUuid(value);
}

function readText(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Invalid sourcing status text.");
  }
  return value;
}

function readNullableText(value: unknown): string | null {
  return value === null ? null : readText(value);
}

function readCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid sourcing status count.");
  }
  return value;
}

function readNullableCount(value: unknown): number | null {
  return value === null ? null : readCount(value);
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new Error("Invalid sourcing status flag.");
  }
  return value;
}

function readTimestamp(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error("Invalid sourcing status timestamp.");
  }
  return value;
}

function readActiveRun(
  row: Record<string, unknown>,
): SourcingStatus["activeRun"] {
  if (row.activeRunId === null) {
    if (row.activeRunStatus !== null) {
      throw new Error("Sourcing status names a status without a run.");
    }
    return null;
  }
  return Object.freeze({
    id: readUuid(row.activeRunId),
    status: readText(row.activeRunStatus),
  });
}

function readViewedTurn(
  row: Record<string, unknown>,
): SourcingStatusViewedTurn | null {
  if (row.viewedTurnId === null) {
    if (
      row.viewedTurnStatus !== null ||
      row.viewedTurnProgressLabel !== null ||
      row.viewedTurnProgressDetail !== null ||
      row.viewedTurnUpdatedAt !== null
    ) {
      throw new Error("Sourcing status names a turn field without a turn.");
    }
    return null;
  }
  const status = row.viewedTurnStatus;
  if (typeof status !== "string" || !turnStatuses.has(status)) {
    throw new Error("Invalid sourcing status turn status.");
  }
  return Object.freeze({
    id: readUuid(row.viewedTurnId),
    progressDetail: readNullableText(row.viewedTurnProgressDetail),
    progressLabel: readText(row.viewedTurnProgressLabel),
    status: status as SourcingStatusTurnStatus,
    updatedAt: readTimestamp(row.viewedTurnUpdatedAt),
  });
}

const runScoringKeys = [
  "runEligibleCount",
  "runHiddenCount",
  "runMatchCount",
  "runNearMissCount",
  "runScoredCount",
] as const;

function readRunScoring(
  row: Record<string, unknown>,
  status: string,
): SourcingStatusRunScoring | null {
  if (runScoringKeys.every((key) => row[key] === null)) {
    if (status === "evaluating") {
      throw new Error(
        "Sourcing status lacks the scoring of an evaluating run.",
      );
    }
    return null;
  }
  if (status !== "evaluating") {
    throw new Error("Sourcing status scores a run that is not evaluating.");
  }
  return Object.freeze({
    eligibleCount: readCount(row.runEligibleCount),
    hiddenCount: readCount(row.runHiddenCount),
    matchCount: readCount(row.runMatchCount),
    nearMissCount: readCount(row.runNearMissCount),
    scoredCount: readCount(row.runScoredCount),
  });
}

const threadRunKeys = [
  "threadRunId",
  "threadRunMatchCount",
  "threadRunNearMissCount",
  "threadRunNotRecheckedCount",
  "threadRunPendingJudgementCount",
  "threadRunPersistedPages",
  "threadRunPoolTotalCount",
  "threadRunRecheckedCount",
  "threadRunScannedCount",
  "threadRunStatus",
] as const;

function readThreadRun(
  row: Record<string, unknown>,
): SourcingStatusThreadRun | null {
  if (row.threadRunId === null) {
    if (threadRunKeys.some((key) => row[key] !== null)) {
      throw new Error("Sourcing status names a search field without a search.");
    }
    return null;
  }
  return Object.freeze({
    id: readUuid(row.threadRunId),
    matchCount: readNullableCount(row.threadRunMatchCount),
    nearMissCount: readNullableCount(row.threadRunNearMissCount),
    notRecheckedCount: readNullableCount(row.threadRunNotRecheckedCount),
    pendingJudgementCount: readCount(row.threadRunPendingJudgementCount),
    persistedPages: readCount(row.threadRunPersistedPages),
    poolTotalCount: readNullableCount(row.threadRunPoolTotalCount),
    recheckedCount: readNullableCount(row.threadRunRecheckedCount),
    scannedCount: readNullableCount(row.threadRunScannedCount),
    status: readText(row.threadRunStatus),
  });
}

const threadRunCostKeys = [
  "threadRunCostCapMicroUsd",
  "threadRunCostMicroUsd",
  "threadRunSource",
] as const;

/** A bigint column arrives as a number or a numeric string depending on the
 * driver. */
function readMicroUsd(value: unknown): number {
  return readCount(typeof value === "string" ? Number(value) : value);
}

function readThreadRunCost(
  row: Record<string, unknown>,
): SourcingStatusThreadRunCost | null {
  if (row.threadRunId === null) {
    if (threadRunCostKeys.some((key) => row[key] !== null)) {
      throw new Error("Sourcing status names a cost without a search.");
    }
    return null;
  }
  if (
    row.threadRunSource !== "crust_search" &&
    row.threadRunSource !== "exa_search"
  ) {
    throw new Error("Invalid sourcing status search source.");
  }
  return Object.freeze({
    costCapMicroUsd:
      row.threadRunCostCapMicroUsd === null
        ? null
        : readMicroUsd(row.threadRunCostCapMicroUsd),
    costMicroUsd: readMicroUsd(row.threadRunCostMicroUsd),
    source: row.threadRunSource,
  });
}

function readRun(row: Record<string, unknown>): SourcingStatusRun | null {
  if (row.runId === null) {
    if (
      row.runStatus !== null ||
      row.runCompletedAt !== null ||
      row.runEvaluationJobId !== null ||
      row.runPendingJudgementCount !== null ||
      row.runPersistedRescoreBatches !== null ||
      runScoringKeys.some((key) => row[key] !== null)
    ) {
      throw new Error("Sourcing status names a run field without a run.");
    }
    return null;
  }
  return Object.freeze({
    completedAt:
      row.runCompletedAt === null ? null : readTimestamp(row.runCompletedAt),
    evaluationJobId: readNullableUuid(row.runEvaluationJobId),
    id: readUuid(row.runId),
    pendingJudgementCount: readCount(row.runPendingJudgementCount),
    persistedRescoreBatches: readCount(row.runPersistedRescoreBatches),
    scoring: readRunScoring(row, readText(row.runStatus)),
    status: readText(row.runStatus),
  });
}

function readLoaded(
  row: Record<string, unknown>,
  query: SourcingStatusQuery,
): SourcingStatus {
  const run = readRun(row);
  if (query.runId === null ? run !== null : run === null) {
    throw new Error("Sourcing status run disagrees with the request.");
  }
  if (
    run !== null &&
    query.runId !== null &&
    run.id.toLowerCase() !== query.runId.toLowerCase()
  ) {
    throw new Error("Sourcing status run does not match the request.");
  }
  const viewedTurn = readViewedTurn(row);
  const currentVersionId = readNullableUuid(row.viewedThreadCurrentVersionId);
  const threadRun = readThreadRun(row);
  if (
    query.strategyId === null &&
    (viewedTurn !== null || currentVersionId !== null || threadRun !== null)
  ) {
    throw new Error("Sourcing status names a thread that was not requested.");
  }
  return Object.freeze({
    activeRun: readActiveRun(row),
    otherThreadTurnActive: readBoolean(row.otherThreadTurnActive),
    run,
    threadRun,
    threadRunCost: readThreadRunCost(row),
    viewedThreadCurrentVersionId: currentVersionId,
    viewedTurn,
  });
}

export function createSourcingStatusRepository(
  execute: SourcingStatusQueryExecutor,
  createError: () => Error = () =>
    new Error("Sourcing status database unavailable."),
): SourcingStatusPort {
  return Object.freeze({
    async loadSourcingStatus(
      actor: SourcingStatusActor,
      query: SourcingStatusQuery,
    ): Promise<SourcingStatusOutcome> {
      try {
        // An identifier that is not a UUID names nothing the Member may read,
        // so it is answered without spending a query.
        if (
          !canonicalUuidPattern.test(actor.actorMemberId) ||
          !canonicalUuidPattern.test(actor.actorAuthUserId)
        ) {
          throw new Error("Invalid sourcing status actor.");
        }
        if (!canonicalUuidPattern.test(query.roleId)) {
          return Object.freeze({ outcome: "role_not_found" as const });
        }
        if (
          query.strategyId !== null &&
          !canonicalUuidPattern.test(query.strategyId)
        ) {
          return Object.freeze({ outcome: "thread_not_found" as const });
        }
        if (query.runId !== null && !canonicalUuidPattern.test(query.runId)) {
          return Object.freeze({ outcome: "run_not_found" as const });
        }
        const rows =
          await execute`select outcome, active_run_id as "activeRunId", active_run_status as "activeRunStatus",
          other_thread_turn_active as "otherThreadTurnActive", viewed_turn_id as "viewedTurnId",
          viewed_turn_status as "viewedTurnStatus", viewed_turn_progress_label as "viewedTurnProgressLabel",
          viewed_turn_progress_detail as "viewedTurnProgressDetail", viewed_turn_updated_at as "viewedTurnUpdatedAt",
          viewed_thread_current_version_id as "viewedThreadCurrentVersionId", run_id as "runId", run_status as "runStatus",
          run_completed_at as "runCompletedAt", run_evaluation_job_id as "runEvaluationJobId",
          run_pending_judgement_count as "runPendingJudgementCount", run_persisted_rescore_batches as "runPersistedRescoreBatches",
          thread_run_id as "threadRunId", thread_run_status as "threadRunStatus",
          thread_run_scanned_count as "threadRunScannedCount", thread_run_match_count as "threadRunMatchCount",
          thread_run_near_miss_count as "threadRunNearMissCount", thread_run_pool_total_count as "threadRunPoolTotalCount",
          thread_run_persisted_pages as "threadRunPersistedPages", thread_run_rechecked_count as "threadRunRecheckedCount",
          thread_run_not_rechecked_count as "threadRunNotRecheckedCount",
          thread_run_pending_judgement_count as "threadRunPendingJudgementCount",
          run_eligible_count as "runEligibleCount", run_scored_count as "runScoredCount",
          run_match_count as "runMatchCount", run_near_miss_count as "runNearMissCount", run_hidden_count as "runHiddenCount",
          thread_run_source as "threadRunSource", thread_run_cost_micro_usd as "threadRunCostMicroUsd",
          thread_run_cost_cap_micro_usd as "threadRunCostCapMicroUsd"
          from private.load_sourcing_status_v2(${actor.actorMemberId}::uuid, ${actor.actorAuthUserId}::uuid,
            ${query.roleId}::uuid, ${query.strategyId}::uuid, ${query.runId}::uuid)`;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid sourcing status result.");
        }
        const row: unknown = rows[0];
        if (!isRecord(row) || !hasExactKeys(row, rowKeys)) {
          throw new Error("Invalid sourcing status result shape.");
        }
        if (typeof row.outcome !== "string") {
          throw new Error("Invalid sourcing status outcome.");
        }
        if (row.outcome === "loaded") {
          return Object.freeze({
            outcome: "loaded" as const,
            status: readLoaded(row, query),
          });
        }
        if (!refusals.has(row.outcome)) {
          throw new Error("Unknown sourcing status outcome.");
        }
        // A refusal carries nothing but its outcome.
        for (const key of rowKeys) {
          if (key !== "outcome" && row[key] !== null) {
            throw new Error("Sourcing status refusal carries data.");
          }
        }
        return Object.freeze({
          outcome: row.outcome as SourcingStatusRefusal,
        });
      } catch {
        throw createError();
      }
    },
  });
}
