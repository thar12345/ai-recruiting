import {
  parseAcknowledgeSourcingEvaluationDeliveryResult,
  parseLoadSourcingEvaluationDeliveryPageResult,
  parseMarkSourcingEvaluationDeliveryFailedResult,
  parseRecoverSourcingWorkResult,
  parseReserveSourcingEvaluationDeliveryResult,
  type CancelSourcingRunPortResult,
  type CancelSourcingRunCommand,
  type CloseSourcingRunWithFailuresCommand,
  type CloseSourcingRunWithFailuresPortResult,
  type LoadSourcingEvaluationDeliveryPageCommand,
  type LoadSourcingRunProgressCommand,
  type LoadSourcingRunProgressPortResult,
  type LoadSourcingRunRetryQuoteCommand,
  type LoadSourcingRunRetryQuotePortResult,
  type ReconcileSourcingRunCommand,
  type ReconcileSourcingRunResult,
  type RecoverSourcingWorkCommand,
  type RetrySourcingRunMissingCommand,
  type RetrySourcingRunMissingPortResult,
  type SourcingEvaluationDeliveryTarget,
  type SourcingEvaluationDeliveryStore,
  type SourcingRecoveryStore,
  type SourcingRunControlStore,
  type SourcingRunProgress,
  type SourcingRunProgressCounts,
  type SourcingRunProgressStore,
  type SourcingRunReconciliationStore,
  type SourcingRunRetryQuoteStore,
} from "@provena/application";

export type SourcingBatchQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type SourcingBatchRepository = SourcingEvaluationDeliveryStore &
  SourcingRecoveryStore &
  SourcingRunControlStore &
  SourcingRunProgressStore &
  SourcingRunReconciliationStore &
  SourcingRunRetryQuoteStore;

const checksumPattern = /^[0-9a-f]{64}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function databaseResult(rows: unknown): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1)
    throw new Error("Invalid Sourcing batch database result.");
  const row = record(rows[0]);
  const value = row === null ? null : record(row.result);
  if (value === null || value.schemaVersion !== 1)
    throw new Error("Invalid Sourcing batch database result.");
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== "schemaVersion"),
  );
}

function natural(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function closedOutcome<T extends string>(
  value: Record<string, unknown>,
  allowed: readonly T[],
): T {
  if (
    typeof value.outcome !== "string" ||
    !allowed.includes(value.outcome as T)
  )
    throw new Error("Invalid Sourcing batch database outcome.");
  return value.outcome as T;
}

function counts(value: unknown): SourcingRunProgressCounts {
  const source = record(value);
  const exclusions = record(source?.exclusions);
  const scoring = record(source?.scoring);
  const countKeys = [
    "distinctResults",
    "eligible",
    "limitedEvidence",
    "manualReview",
    "newlySurfaced",
    "quarantined",
    "qualified",
    "returned",
    "tier1",
    "tier2",
    "tier3",
  ] as const;
  const mapped = Object.fromEntries(
    countKeys.map((key) => [key, natural(source?.[key])]),
  ) as Record<(typeof countKeys)[number], number | null>;
  const exclusionKeys = [
    "duplicate",
    "identityConflict",
    "recentContact",
    "suppressed",
    "total",
  ] as const;
  const mappedExclusions = Object.fromEntries(
    exclusionKeys.map((key) => [key, natural(exclusions?.[key])]),
  ) as Record<(typeof exclusionKeys)[number], number | null>;
  const scoringKeys = [
    "cancelled",
    "deadLettered",
    "failed",
    "pending",
    "processing",
    "succeeded",
  ] as const;
  const mappedScoring = Object.fromEntries(
    scoringKeys.map((key) => [key, natural(scoring?.[key])]),
  ) as Record<(typeof scoringKeys)[number], number | null>;
  if (
    source === null ||
    exclusions === null ||
    scoring === null ||
    Object.values(mapped).some((item) => item === null) ||
    Object.values(mappedExclusions).some((item) => item === null) ||
    Object.values(mappedScoring).some((item) => item === null)
  )
    throw new Error("Invalid Sourcing Run counts.");
  return Object.freeze({
    ...(mapped as Record<(typeof countKeys)[number], number>),
    exclusions: Object.freeze(
      mappedExclusions as Record<(typeof exclusionKeys)[number], number>,
    ),
    scoring: Object.freeze(
      mappedScoring as Record<(typeof scoringKeys)[number], number>,
    ),
  });
}

function progress(value: unknown): SourcingRunProgress {
  const source = record(value);
  const costs = record(source?.costs);
  const search = record(costs?.search);
  const scoring = record(costs?.scoring);
  const reviewable = record(source?.currentReviewable);
  const historical =
    source?.historicalCompletion === null
      ? null
      : record(source?.historicalCompletion);
  const completionRevision = natural(source?.completionRevision);
  const generation = natural(source?.generation);
  const sourcingRunId = uuid(source?.sourcingRunId);
  const roleId = uuid(source?.roleId);
  const allowedStatuses = [
    "queued",
    "running",
    "evaluating",
    "partially_completed",
    "completed",
    "failed",
    "cancelled",
  ] as const;
  if (
    source === null ||
    completionRevision === null ||
    completionRevision < 1 ||
    generation === null ||
    generation < 1 ||
    sourcingRunId === null ||
    roleId === null ||
    typeof source.status !== "string" ||
    !allowedStatuses.includes(
      source.status as (typeof allowedStatuses)[number],
    ) ||
    typeof source.countsProvisional !== "boolean" ||
    source.expansionTrigger !== "unavailable" ||
    typeof source.progressChecksum !== "string" ||
    !checksumPattern.test(source.progressChecksum) ||
    costs === null ||
    search === null ||
    scoring === null ||
    reviewable === null
  )
    throw new Error("Invalid Sourcing Run progress.");
  const cost = (item: Record<string, unknown>, key: string): number => {
    const parsed = natural(item[key]);
    if (parsed === null) throw new Error("Invalid Sourcing Run cost.");
    return parsed;
  };
  const reviewableCount = (key: string): number => {
    const parsed = natural(reviewable[key]);
    if (parsed === null) throw new Error("Invalid Sourcing Run review counts.");
    return parsed;
  };
  let historicalCompletion: SourcingRunProgress["historicalCompletion"] = null;
  if (historical !== null) {
    const revision = natural(historical.completionRevision);
    if (
      revision === null ||
      revision < 1 ||
      typeof historical.completedAt !== "string" ||
      !Number.isFinite(Date.parse(historical.completedAt)) ||
      typeof historical.countsChecksum !== "string" ||
      !checksumPattern.test(historical.countsChecksum) ||
      !["cancelled", "completed", "partial_results_retained"].includes(
        String(historical.kind),
      )
    )
      throw new Error("Invalid historical Sourcing completion.");
    historicalCompletion = Object.freeze({
      completedAt: historical.completedAt,
      completionRevision: revision,
      counts: counts(historical.counts),
      countsChecksum: historical.countsChecksum,
      kind: historical.kind as NonNullable<
        SourcingRunProgress["historicalCompletion"]
      >["kind"],
    });
  }
  return Object.freeze({
    completionRevision,
    counts: counts(source.counts),
    countsProvisional: source.countsProvisional,
    costs: Object.freeze({
      scoring: Object.freeze({
        authorizedMilliUsd: cost(scoring, "authorizedMilliUsd"),
        measuredMilliUsd: cost(scoring, "measuredMilliUsd"),
        reservedMilliUsd: cost(scoring, "reservedMilliUsd"),
        unknownMaximumMilliUsd: cost(scoring, "unknownMaximumMilliUsd"),
      }),
      search: Object.freeze({
        authorizedMilliCredits: cost(search, "authorizedMilliCredits"),
        measuredMilliCredits: cost(search, "measuredMilliCredits"),
        unknownMaximumMilliCredits: cost(search, "unknownMaximumMilliCredits"),
      }),
    }),
    currentReviewable: Object.freeze({
      qualified: reviewableCount("qualified"),
      reviewable: reviewableCount("reviewable"),
      suppressedSinceCompletion: reviewableCount("suppressedSinceCompletion"),
    }),
    expansionTrigger: "unavailable",
    generation,
    historicalCompletion,
    progressChecksum: source.progressChecksum,
    roleId,
    sourcingRunId,
    status: source.status as SourcingRunProgress["status"],
  });
}

export function createSourcingBatchRepository(
  execute: SourcingBatchQueryExecutor,
): SourcingBatchRepository {
  return Object.freeze({
    async loadSourcingEvaluationDeliveryPage(
      command: LoadSourcingEvaluationDeliveryPageCommand,
    ) {
      const parsed = parseLoadSourcingEvaluationDeliveryPageResult(
        databaseResult(
          await execute`select private.load_sourcing_evaluation_delivery_page(
            ${command.sourcingRunId}::uuid,
            ${command.expectedCompletionRevision}::bigint,
            ${command.afterWorkItemId}::uuid,
            ${command.maximumRows}::integer,
            ${command.correlationId}::uuid
          ) as result`,
        ),
      );
      if (parsed === null) throw new Error("Invalid delivery page result.");
      return parsed;
    },
    async reserveSourcingEvaluationDelivery(
      target: SourcingEvaluationDeliveryTarget,
    ) {
      const parsed = parseReserveSourcingEvaluationDeliveryResult(
        databaseResult(
          await execute`select private.reserve_sourcing_evaluation_delivery(
            ${target.sourcingRunId}::uuid, ${target.workItemId}::uuid,
            ${target.roleId}::uuid, ${target.generation}::bigint,
            ${target.deliveryOrdinal}::bigint, ${target.correlationId}::uuid
          ) as result`,
        ),
      );
      if (parsed === null)
        throw new Error("Invalid delivery reservation result.");
      return parsed;
    },
    async acknowledgeSourcingEvaluationDelivery(
      target: SourcingEvaluationDeliveryTarget,
    ) {
      const parsed = parseAcknowledgeSourcingEvaluationDeliveryResult(
        databaseResult(
          await execute`select private.acknowledge_sourcing_evaluation_delivery(
            ${target.sourcingRunId}::uuid, ${target.workItemId}::uuid,
            ${target.roleId}::uuid, ${target.generation}::bigint,
            ${target.deliveryOrdinal}::bigint, ${target.correlationId}::uuid
          ) as result`,
        ),
      );
      if (parsed === null)
        throw new Error("Invalid delivery acknowledgement result.");
      return parsed;
    },
    async markSourcingEvaluationDeliveryFailed(
      target: SourcingEvaluationDeliveryTarget,
    ) {
      const parsed = parseMarkSourcingEvaluationDeliveryFailedResult(
        databaseResult(
          await execute`select private.mark_sourcing_evaluation_delivery_failed(
            ${target.sourcingRunId}::uuid, ${target.workItemId}::uuid,
            ${target.roleId}::uuid, ${target.generation}::bigint,
            ${target.deliveryOrdinal}::bigint, ${target.correlationId}::uuid
          ) as result`,
        ),
      );
      if (parsed === null) throw new Error("Invalid delivery failure result.");
      return parsed;
    },
    async recoverSourcingWork(command: RecoverSourcingWorkCommand) {
      const parsed = parseRecoverSourcingWorkResult(
        databaseResult(
          await execute`select private.recover_sourcing_work(
            ${command.runLimit}::integer, ${command.workItemLimit}::integer,
            ${command.correlationId}::uuid
          ) as result`,
        ),
      );
      if (parsed === null) throw new Error("Invalid Sourcing recovery result.");
      return parsed;
    },
    async reconcileSourcingRun(command: ReconcileSourcingRunCommand) {
      const value = databaseResult(
        await execute`select private.reconcile_sourcing_run(
          ${command.sourcingRunId}::uuid, ${command.correlationId}::uuid
        ) as result`,
      );
      const outcome = closedOutcome(value, [
        "reconciled",
        "not_found",
        "stale",
        "unavailable",
      ] as const);
      if (outcome !== "reconciled") return { outcome };
      const completionRevision = natural(value.completionRevision);
      const checksum = value.countsChecksum;
      if (
        completionRevision === null ||
        completionRevision < 1 ||
        !(
          checksum === null ||
          (typeof checksum === "string" && checksumPattern.test(checksum))
        ) ||
        ![
          "cancelled",
          "completed",
          "evaluating",
          "failed",
          "partially_completed",
        ].includes(String(value.status))
      )
        throw new Error("Invalid Sourcing reconciliation result.");
      return Object.freeze({
        completionRevision,
        countsChecksum: checksum,
        outcome,
        status: value.status,
      }) as ReconcileSourcingRunResult;
    },
    async loadSourcingRunProgress(
      command: LoadSourcingRunProgressCommand,
    ): Promise<LoadSourcingRunProgressPortResult> {
      const value = databaseResult(
        await execute`select private.load_sourcing_run_progress(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid, ${command.sourcingRunId}::uuid
        ) as result`,
      );
      const outcome = closedOutcome(value, [
        "available",
        "forbidden",
        "not_found",
      ] as const);
      return outcome === "available"
        ? Object.freeze({ outcome, progress: progress(value.progress) })
        : Object.freeze({ outcome });
    },
    async loadSourcingRunRetryQuote(
      command: LoadSourcingRunRetryQuoteCommand,
    ): Promise<LoadSourcingRunRetryQuotePortResult> {
      const value = databaseResult(
        await execute`select private.load_sourcing_run_retry_quote(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid, ${command.sourcingRunId}::uuid,
          ${command.expectedCompletionRevision}::bigint,
          ${command.expectedGeneration}::bigint,
          ${command.expectedProgressChecksum}::text
        ) as result`,
      );
      const outcome = closedOutcome(value, [
        "available",
        "forbidden",
        "not_found",
        "not_retryable",
        "stale",
      ] as const);
      if (outcome !== "available") return Object.freeze({ outcome });
      const quote = record(value.quote);
      const numberKeys = [
        "additionalScoringMilliUsd",
        "additionalSearchMilliCredits",
        "evaluationReplacementCount",
        "expectedCompletionRevision",
        "expectedGeneration",
        "retainedUnknownScoringMilliUsd",
        "retainedUnknownSearchMilliCredits",
      ] as const;
      const numbers = Object.fromEntries(
        numberKeys.map((key) => [key, natural(quote?.[key])]),
      ) as Record<(typeof numberKeys)[number], number | null>;
      const sourcingRunId = uuid(quote?.sourcingRunId);
      if (
        quote === null ||
        sourcingRunId === null ||
        Object.values(numbers).some((item) => item === null) ||
        numbers.expectedCompletionRevision === 0 ||
        numbers.expectedGeneration === 0 ||
        typeof quote.progressChecksum !== "string" ||
        !checksumPattern.test(quote.progressChecksum) ||
        typeof quote.quoteChecksum !== "string" ||
        !checksumPattern.test(quote.quoteChecksum) ||
        typeof quote.searchReplacementRequired !== "boolean"
      )
        throw new Error("Invalid Sourcing retry quote.");
      return Object.freeze({
        outcome,
        quote: Object.freeze({
          ...(numbers as Record<(typeof numberKeys)[number], number>),
          progressChecksum: quote.progressChecksum,
          quoteChecksum: quote.quoteChecksum,
          searchReplacementRequired: quote.searchReplacementRequired,
          sourcingRunId,
        }),
      });
    },
    async retrySourcingRunMissing(
      command: RetrySourcingRunMissingCommand,
    ): Promise<RetrySourcingRunMissingPortResult> {
      const value = databaseResult(
        await execute`select private.retry_sourcing_run_missing(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid, ${command.sourcingRunId}::uuid,
          ${command.expectedCompletionRevision}::bigint,
          ${command.expectedGeneration}::bigint,
          ${command.expectedProgressChecksum}::text,
          ${command.expectedQuoteChecksum}::text, ${command.reason}::text,
          ${command.idempotencyKey}::uuid, ${command.correlationId}::uuid
        ) as result`,
      );
      const outcome = closedOutcome(value, [
        "authorized",
        "replayed",
        "billing_stopped",
        "forbidden",
        "idempotency_conflict",
        "insufficient_credit",
        "not_found",
        "not_retryable",
        "replacement_limit",
        "stale",
      ] as const);
      if (outcome !== "authorized" && outcome !== "replayed")
        return { outcome };
      const sourcingRunId = uuid(value.sourcingRunId);
      const generation = natural(value.generation);
      const additionalScoringMilliUsd = natural(
        value.additionalScoringMilliUsd,
      );
      const additionalSearchMilliCredits = natural(
        value.additionalSearchMilliCredits,
      );
      const evaluationReplacementCount = natural(
        value.evaluationReplacementCount,
      );
      if (
        sourcingRunId === null ||
        generation === null ||
        generation < 1 ||
        additionalScoringMilliUsd === null ||
        additionalSearchMilliCredits === null ||
        evaluationReplacementCount === null ||
        typeof value.searchReplacementAuthorized !== "boolean"
      )
        throw new Error("Invalid Sourcing retry authorization.");
      return Object.freeze({
        additionalScoringMilliUsd,
        additionalSearchMilliCredits,
        evaluationReplacementCount,
        generation,
        outcome,
        searchReplacementAuthorized: value.searchReplacementAuthorized,
        sourcingRunId,
      });
    },
    async closeSourcingRunWithFailures(
      command: CloseSourcingRunWithFailuresCommand,
    ): Promise<CloseSourcingRunWithFailuresPortResult> {
      const value = databaseResult(
        await execute`select private.close_sourcing_run_with_failures(
        ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
        ${command.roleId}::uuid, ${command.sourcingRunId}::uuid,
        ${command.expectedCompletionRevision}::bigint,
        ${command.expectedGeneration}::bigint,
        ${command.expectedProgressChecksum}::text, ${command.reason}::text,
        ${command.idempotencyKey}::uuid, ${command.correlationId}::uuid
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "closed",
        "replayed",
        "forbidden",
        "idempotency_conflict",
        "not_found",
        "not_partial",
        "stale",
      ] as const);
      if (outcome !== "closed" && outcome !== "replayed") return { outcome };
      const sourcingRunId = uuid(value.sourcingRunId);
      const completionRevision = natural(value.completionRevision);
      if (
        sourcingRunId === null ||
        completionRevision === null ||
        completionRevision < 1 ||
        value.status !== "failed"
      )
        throw new Error("Invalid Sourcing close result.");
      return Object.freeze({
        completionRevision,
        outcome,
        sourcingRunId,
        status: "failed",
      });
    },
    async cancelSourcingRun(
      command: CancelSourcingRunCommand,
    ): Promise<CancelSourcingRunPortResult> {
      const value = databaseResult(
        await execute`select private.cancel_sourcing_run(
        ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
        ${command.roleId}::uuid, ${command.sourcingRunId}::uuid,
        ${command.expectedCompletionRevision}::bigint,
        ${command.expectedGeneration}::bigint,
        ${command.expectedProgressChecksum}::text, ${command.reason}::text,
        ${command.idempotencyKey}::uuid, ${command.correlationId}::uuid
      ) as result`,
      );
      const outcome = closedOutcome(value, [
        "cancelled",
        "replayed",
        "already_terminal",
        "forbidden",
        "idempotency_conflict",
        "not_found",
        "stale",
      ] as const);
      if (outcome !== "cancelled" && outcome !== "replayed") return { outcome };
      const sourcingRunId = uuid(value.sourcingRunId);
      const completionRevision = natural(value.completionRevision);
      if (
        sourcingRunId === null ||
        completionRevision === null ||
        completionRevision < 1 ||
        value.status !== "cancelled"
      )
        throw new Error("Invalid Sourcing cancel result.");
      return Object.freeze({
        completionRevision,
        outcome,
        sourcingRunId,
        status: "cancelled",
      });
    },
  });
}
