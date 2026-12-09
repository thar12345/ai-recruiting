/**
 * F6 (PRO-256). One Role's bounded sourcing run: request it, run the one
 * search a claimed job performs, and read the newest completed run's
 * results page.
 *
 * `runSourcingRun` is the whole sensitive operation a worker step wraps:
 * claim, recompile the pinned spec, one `search.search()` call, normalize,
 * persist in chunks, then complete or fail. Its result carries identifiers
 * and counts only -- never a profile, a filter value or a raw provider row,
 * because Inngest persists step outputs. The search adapter never retries:
 * `retries: 0` on the worker function plus a claim that never reclaims an
 * expired processing job together make one paid `POST /person/search` call
 * per run, or none.
 */

import {
  sourcingCompensationPolicySchema,
  type SourcingCompensationPolicy,
  isSourcingChecklistSpec,
  sourcingRunBatchSizeSchema,
  sourcingRunFailFunctionCodes,
  sourcingRunMaximumCostCapMicroUsd,
  sourcingRunMinimumCostCapMicroUsd,
  sourcingRunQueryVariantCap,
  sourcingRunRequestedMatchCountSchema,
  sourcingScanStopReasons,
  sourcingCrustSearchSpecSchema,
  type SourcingChecklistBand,
  type SourcingChecklistEvidence,
  type SourcingRunBatchSize,
  type SourcingRunFailFunctionCode,
  type SourcingRunFailureCode,
  type SourcingRunNormalizedRow,
  type SourcingRunRequestRefusalCode,
  type SourcingRunRequestedMatchCount,
  type SourcingRunResultEligibility,
  type SourcingRunScoredRow,
  type SourcingResultsPageSize,
  type SourcingResultsTierFilter,
  type SourcingResultsScoreFilter,
  type SourcingResultsBandFilter,
  type SourcingResultsReviewFilter,
  type SourcingScanStopReason,
  type SourcingSignalScores,
} from "@provena/contracts";

export type { SourcingChecklistBand, SourcingChecklistEvidence };

import { normalizeSourcingSearchRows } from "./sourcing-run-normalizer.ts";
import type {
  SourcingRunSearchCallContext,
  SourcingRunSearchOutcome,
  SourcingRunSearchPort,
} from "./sourcing-run-search-port.ts";
import {
  compileSourcingSearch,
  type CompileSourcingSearchOptions,
} from "./sourcing-search-compiler.ts";
import { scoreSourcingRunRows } from "./sourcing-signal-scorer.ts";
import { evaluateSourcingChecklist } from "./sourcing-checklist-evaluator.ts";

export type SourcingRunActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

// -----------------------------------------------------------------------
// Requesting a run
// -----------------------------------------------------------------------

export type RequestSourcingRunCommand = SourcingRunActor &
  Readonly<{
    compensationPolicy?: SourcingCompensationPolicy | null;
    batchSize: SourcingRunBatchSize;
    correlationId: string;
    idempotencyKey: string;
    /** Compiled by this use case from the version the web read; the worker
     * recompiles from the pinned spec at claim time and is the authority. */
    providerQuery: unknown;
    roleId: string;
    /** PRO-326. The thread whose current approved version is searched. */
    strategyId: string;
    versionId: string;
    versionLockVersion: bigint | null;
    /** S2 (PRO-301): set together, only for a checklist version -- the door
     * refuses a legacy request that sets either. Null/omitted for a legacy
     * request keeps `batchSize`'s single-call path exactly as F6 built it. */
    requestedMatchCount?: SourcingRunRequestedMatchCount | null;
    creditCapMilli?: number | null;
    /** PRO-485. Which provider the run searches: Crust when omitted. An Exa
     * run needs a version with a query plan and a requested match count, takes
     * no credit cap, and may name its own dollar cap and variant cap. */
    source?: "crust_search" | "exa_search";
    /** Micro-dollars, `sourcingRunMinimumCostCapMicroUsd` to
     * `sourcingRunMaximumCostCapMicroUsd`; the door's default when null or
     * omitted. Exa only. */
    costCapMicroUsd?: number | null;
    /** At most `sourcingRunQueryVariantCap`; the door bounds it by the plan's
     * length. Exa only. */
    queryVariantCap?: number | null;
    /** S5a (PRO-303): the run this one continues ("Find N more"). Null/
     * omitted requests a fresh lineage root. */
    parentRunId?: string | null;
    /** S5a (PRO-303): the UTC date (YYYY-MM-DD) the pool is compiled for.
     * Always supplied by the caller -- today's date for a fresh root, or the
     * parent's own `lineageScanPoolAsOfDate` for a continuation, which the
     * door inherits regardless of what is posted here. */
    poolAsOfDateUtc: string;
  }>;

export type RequestedSourcingRun = Readonly<{
  companyId: string;
  jobId: string;
  /** Null on a replayed request: no new outbox row exists to wake. */
  outboxEventId: string | null;
  roleId: string;
  runId: string;
  runNumber: number;
  wasReplayed: boolean;
}>;

export type RequestSourcingRunPortResult =
  | (RequestedSourcingRun & Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "conflict"
        | "invalid_request"
        | "not_approved"
        | "role_brain_not_approved"
        | "role_locked"
        | "role_not_found"
        | "thread_archived"
        | "thread_not_found"
        | "thread_required"
        /** S5a (PRO-303): the named parent is not the Role's own newest
         * completed crust_search run, has no more_available cursor, its
         * lineage's newest paged run did not stop target_reached/credit_cap/
         * page_cap, or the current version no longer matches its pinned one. */
        | "continuation_unavailable"
        /** S5a (PRO-303): the compiled provider query is byte-different from
         * the parent lineage's own paged query. */
        | "pool_changed"
        /** PRO-485: an Exa request for a version without a query plan, or a
         * Find more whose parent has no variant left to issue. */
        | SourcingRunRequestRefusalCode;
    }>
  | Readonly<{
      /** PRO-326. The Role runs one search at a time across threads; this
       * is the thread that owns the open one (null if it could not be read). */
      blockingStrategyId: string | null;
      outcome: "run_active";
    }>;

export type RequestSourcingRunResult =
  | Readonly<{ ok: true; run: RequestedSourcingRun }>
  | Readonly<{
      error: Readonly<{
        code:
          | "sourcing_run_conflict"
          | "sourcing_run_forbidden"
          | "sourcing_run_not_approved"
          | "sourcing_run_role_not_found"
          | "sourcing_run_spec_invalid"
          | "sourcing_strategy_not_approved"
          | "role_brain_not_approved"
          | "role_locked"
          | "run_active"
          | "sourcing_run_continuation_unavailable"
          | "sourcing_run_plan_exhausted"
          | "sourcing_run_plan_missing"
          | "sourcing_run_pool_changed"
          | "sourcing_run_thread_archived"
          | "sourcing_run_thread_not_found";
        kind: "conflict" | "forbidden" | "not_found" | "validation";
        /** Set only with `run_active`: the thread whose search blocks this
         * one. */
        blockingStrategyId?: string | null;
      }>;
      ok: false;
    }>;

export type RequestSourcingRunRescoreCommand = SourcingRunActor &
  Readonly<{
    correlationId: string;
    expectedEvaluationJobId: string | null;
    idempotencyKey: string;
    roleId: string;
    runId: string;
  }>;

export type RequestSourcingRunRescorePortResult = Readonly<{
  outcome:
    | "created"
    | "replayed"
    | "already_complete"
    | "completed"
    | "actor_forbidden"
    | "invalid_request"
    | "role_not_found"
    | "role_inactive"
    | "run_not_found"
    | "run_active"
    | "source_unavailable"
    | "not_repairable"
    | "conflict";
  runId: string | null;
  jobId: string | null;
  wasReplayed: boolean;
  outboxEventId: string | null;
}>;

export type StopSourcingRunCommand = SourcingRunActor &
  Readonly<{
    correlationId: string;
    roleId: string;
    runId: string;
  }>;

export type StopSourcingRunPortResult = Readonly<{
  outcome:
    | "actor_forbidden"
    | "already_finished"
    | "already_stopped"
    | "invalid_request"
    | "not_found"
    | "not_stoppable"
    | "role_locked"
    | "role_not_found"
    | "stopped";
  runId: string | null;
}>;

export type StopSourcingRunResult =
  | Readonly<{
      ok: true;
      /** `already_stopped` means another press, tab or retry stopped it
       * first; the Member gets the same answer either way. */
      outcome: "already_stopped" | "stopped";
      runId: string;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_locked"
          | "sourcing_run_already_finished"
          | "sourcing_run_forbidden"
          | "sourcing_run_invalid"
          | "sourcing_run_not_found"
          | "sourcing_run_not_stoppable";
        kind: "conflict" | "forbidden" | "not_found";
      }>;
      ok: false;
    }>;

// -----------------------------------------------------------------------
// Running one search (worker)
// -----------------------------------------------------------------------

export type SourcingRunClaim = Readonly<{
  claimToken: string;
  companyId: string;
  jobId: string;
  requestedBatchSize: SourcingRunBatchSize;
  roleId: string;
  runId: string;
  /** The pinned strategy version's spec, re-read at claim time -- never
   * trusted from the request's own `providerQuery`. */
  specJson: unknown;
}>;

export type ClaimSourcingRunPortResult =
  | Readonly<{
      outcome:
        | "abandoned"
        | "already_settled"
        | "busy"
        | "not_found"
        | "rate_limited"
        | "role_inactive";
    }>
  | Readonly<{ claim: SourcingRunClaim; outcome: "claimed" }>;

export type PersistSourcingRunChunkPortResult = Readonly<{
  identityConflictCount: number;
  outcome: "lease_expired" | "persisted" | "stale";
  persistedCount: number;
  /** S2 (PRO-301): a row whose person already appears on an earlier page of
   * this same run, skipped and counted rather than raising the run's own
   * `(sourcing_run_id, person_id)` uniqueness. Always 0 for a legacy run's
   * single-batch chunk. */
  runDuplicateCount: number;
}>;

export type CompleteSourcingRunPortResult = Readonly<{
  netNewCount: number | null;
  /** F13 (PRO-263): "evaluating" is a pinned version with a judgement ranking
   * criterion and at least one eligible row -- the search job itself still
   * succeeded, exactly like "completed"; a separate evaluate-sourcing-run-v1
   * job now owns finishing the run. */
  outcome:
    | "completed"
    | "evaluating"
    | "replayed"
    | "stale"
    | "lease_expired"
    | "role_inactive";
  runId: string | null;
}>;

export interface SourcingRunPort {
  readonly claimSourcingRun: (
    jobId: string,
  ) => Promise<ClaimSourcingRunPortResult>;
  readonly completeSourcingRun: (
    command: Readonly<{
      claimToken: string;
      creditsUsedMilli: number | null;
      jobId: string;
      quarantinedCount: number;
      returnedCount: number;
      /** S2 (PRO-301): required to complete a paged (checklist scan) run;
       * omitted/null for a legacy run, which keeps F6's 5-arg door. */
      stopReason?: SourcingScanStopReason | null;
    }>,
  ) => Promise<CompleteSourcingRunPortResult>;
  readonly deadLetterSourcingRun: (
    jobId: string,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly failSourcingRun: (
    command: Readonly<{
      claimToken: string;
      creditsUsedMilli: number | null;
      errorCode: SourcingRunFailFunctionCode;
      jobId: string;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "failed" | "lease_expired" | "not_found" | "replayed" | "stale";
    }>
  >;
  readonly loadSourcingRunResultsPage: (
    command: SourcingRunResultsPageCommand,
  ) => Promise<LoadSourcingRunResultsPagePortResult>;
  readonly persistSourcingRunChunk: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      rows: readonly SourcingRunScoredRow[];
    }>,
  ) => Promise<PersistSourcingRunChunkPortResult>;
  readonly requestSourcingRun: (
    command: RequestSourcingRunCommand,
  ) => Promise<RequestSourcingRunPortResult>;
  readonly requestSourcingRunRescore: (
    command: RequestSourcingRunRescoreCommand,
  ) => Promise<RequestSourcingRunRescorePortResult>;
  readonly stopSourcingRun: (
    command: StopSourcingRunCommand,
  ) => Promise<StopSourcingRunPortResult>;
}

export type RunSourcingRunClock = Readonly<{ now: () => Date }>;

export type RunSourcingRunOutcome =
  | Readonly<{ netNewCount: number; outcome: "completed"; runId: string }>
  | Readonly<{ failureCode: SourcingRunFailFunctionCode; outcome: "failed" }>
  /** The claim itself already settled this run (an expired-lease processing
   * job, or a token-pace refusal) -- nothing further to do. */
  | Readonly<{
      outcome:
        | "abandoned"
        | "already_settled"
        | "busy"
        | "not_found"
        | "rate_limited"
        | "role_inactive";
    }>
  /** A chunk write or the completion call found a stale or expired lease
   * mid-attempt: the paid call already ran, but neither the run nor its job
   * has been settled by anything yet. The caller must let this propagate to
   * `onFailure` so `dead_letter_sourcing_run` terminalizes it -- never
   * retried, since the search already happened. */
  | Readonly<{ outcome: "incomplete" }>;

export function mapSearchErrorCode(
  errorCode: string,
): SourcingRunFailFunctionCode {
  switch (errorCode) {
    case "provider_not_configured":
      return "configuration_unavailable";
    case "provider_invalid_request":
      return "provider_invalid_request";
    case "provider_authentication_failed":
      return "provider_authentication_failed";
    case "provider_credits_exhausted":
      return "provider_credits_exhausted";
    case "provider_not_entitled":
      return "provider_not_entitled";
    case "provider_rate_limited":
      return "provider_rate_limited";
    case "provider_unavailable":
      return "provider_unavailable";
    case "provider_timeout":
      return "provider_timeout";
    case "provider_response_malformed":
    case "provider_response_oversized":
    case "provider_response_over_cardinality":
      return "provider_response_invalid";
    default:
      return "sourcing_search_outcome_unknown";
  }
}

export function chunk<T>(
  items: readonly T[],
  size: number,
): readonly (readonly T[])[] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * Claims a run, recompiles its pinned spec, calls the search port exactly
 * once, normalizes the response and persists it in bounded chunks, then
 * settles the run completed or (terminally, since this worker has no retry
 * budget) failed. Any outcome the claim itself already settled (abandoned,
 * rate-limited, already-settled, busy, not-found) is returned unchanged.
 */
export async function runSourcingRun(
  port: SourcingRunPort,
  search: SourcingRunSearchPort,
  jobId: string,
  clock: RunSourcingRunClock,
  compileOptions?: CompileSourcingSearchOptions,
): Promise<RunSourcingRunOutcome> {
  const claimResult = await port.claimSourcingRun(jobId);
  if (claimResult.outcome !== "claimed") {
    return Object.freeze({ outcome: claimResult.outcome });
  }
  const { claim } = claimResult;

  const now = clock.now();
  const compiled = compileSourcingSearch(claim.specJson, {
    asOfDateUtc: compileOptions?.asOfDateUtc ?? now.toISOString().slice(0, 10),
  });

  if (!compiled.ok) {
    await port.failSourcingRun({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      errorCode: "sourcing_run_spec_invalid",
      jobId,
    });
    return Object.freeze({
      failureCode: "sourcing_run_spec_invalid" as const,
      outcome: "failed" as const,
    });
  }

  const callContext: SourcingRunSearchCallContext = Object.freeze({
    correlationId: jobId,
    deadline: new Date(now.getTime() + 30_000),
  });

  let searchOutcome: SourcingRunSearchOutcome;
  try {
    searchOutcome = await search.search(
      { compiled: compiled.value, limit: claim.requestedBatchSize },
      callContext,
    );
  } catch {
    await port.failSourcingRun({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      errorCode: "sourcing_search_outcome_unknown",
      jobId,
    });
    return Object.freeze({
      failureCode: "sourcing_search_outcome_unknown" as const,
      outcome: "failed" as const,
    });
  }

  if (searchOutcome.outcome !== "accepted") {
    const failureCode: SourcingRunFailFunctionCode =
      searchOutcome.outcome === "ambiguous"
        ? "sourcing_search_outcome_unknown"
        : mapSearchErrorCode(searchOutcome.errorCode);
    await port.failSourcingRun({
      claimToken: claim.claimToken,
      creditsUsedMilli: searchOutcome.metadata.creditsUsedMilli,
      errorCode: failureCode,
      jobId,
    });
    return Object.freeze({ failureCode, outcome: "failed" as const });
  }

  const normalized = await normalizeSourcingSearchRows(searchOutcome.profiles);

  // F7 (PRO-257) / S1 (PRO-300): score every accepted row against the pinned
  // spec before chunking, so `matchRank` is a dense 1..N over the whole batch
  // rather than per-chunk. `compiled.ok` already proved `claim.specJson`
  // parses against the same schema, so this second parse is infallible. A
  // checklist spec is banded by the evaluator instead of the legacy code
  // scorer alone; a legacy spec's rows carry `band: null` and no evidence,
  // exactly as before S1.
  const parsedSpec = sourcingCrustSearchSpecSchema.parse(claim.specJson);
  const asOfDateUtc =
    compileOptions?.asOfDateUtc ?? now.toISOString().slice(0, 10);
  const inputRows = normalized.accepted.map((row) => ({
    profileJson: row.profileJson,
    providerRank: row.providerRank,
  }));

  const scoreByProviderRank = isSourcingChecklistSpec(parsedSpec)
    ? new Map(
        evaluateSourcingChecklist(parsedSpec, inputRows, { asOfDateUtc }).map(
          (evaluated) => [evaluated.providerRank, evaluated],
        ),
      )
    : new Map(
        scoreSourcingRunRows(parsedSpec, inputRows, { asOfDateUtc }).map(
          (score) => [
            score.providerRank,
            {
              band: null,
              checklistEvidence: null,
              matchRank: score.matchRank as number | null,
              matchScore: score.matchScore,
              providerRank: score.providerRank,
              signalScores: score.signalScores,
            },
          ],
        ),
      );
  const scoredRows: readonly SourcingRunScoredRow[] = normalized.accepted.map(
    (row) => {
      const score = scoreByProviderRank.get(row.providerRank);
      if (score === undefined) {
        throw new Error("Sourcing run scorer dropped a row.");
      }
      return Object.freeze({
        ...row,
        band: score.band,
        checklistEvidence: score.checklistEvidence,
        matchRank: score.matchRank,
        matchScore: score.matchScore,
        signalScores: score.signalScores satisfies SourcingSignalScores,
      });
    },
  );

  let identityConflictTotal = 0;
  for (const rowsChunk of chunk(scoredRows, 100)) {
    const chunkResult = await port.persistSourcingRunChunk({
      claimToken: claim.claimToken,
      jobId,
      rows: rowsChunk,
    });
    if (chunkResult.outcome !== "persisted") {
      // Never retried: the lease guarding this attempt is gone or stale, and
      // the paid call already ran, so this run's fate is left to
      // dead_letter_sourcing_run (via the caller's onFailure) or the next
      // request's lazy recovery rather than resumed here.
      return Object.freeze({ outcome: "incomplete" as const });
    }
    identityConflictTotal += chunkResult.identityConflictCount;
  }

  const completeResult = await port.completeSourcingRun({
    claimToken: claim.claimToken,
    creditsUsedMilli: searchOutcome.metadata.creditsUsedMilli,
    jobId,
    quarantinedCount: normalized.quarantinedCount + identityConflictTotal,
    returnedCount: searchOutcome.profiles.length,
  });

  if (completeResult.outcome === "role_inactive") {
    return Object.freeze({ outcome: "role_inactive" as const });
  }

  if (
    (completeResult.outcome === "completed" ||
      completeResult.outcome === "evaluating" ||
      completeResult.outcome === "replayed") &&
    completeResult.runId !== null &&
    completeResult.netNewCount !== null
  ) {
    return Object.freeze({
      netNewCount: completeResult.netNewCount,
      outcome: "completed" as const,
      runId: completeResult.runId,
    });
  }

  return Object.freeze({ outcome: "incomplete" as const });
}

// -----------------------------------------------------------------------
// The results page
// -----------------------------------------------------------------------

export type SourcingRunResultsPageCommand = SourcingRunActor &
  Readonly<{
    page: number;
    pageSize: SourcingResultsPageSize;
    company: string | null;
    tier: SourcingResultsTierFilter;
    score: SourcingResultsScoreFilter;
    /** S1 (PRO-300): a checklist run's Match/Near-miss filter. Defaults to
     * "all" for a caller that predates it, matching the database's own
     * rolling-compatibility 9-arg wrapper. */
    band?: SourcingResultsBandFilter;
    /** PRO-329: Decision filter, applied in SQL before pagination; defaults to
     * `all` for a caller that predates it. */
    review?:
      | SourcingResultsReviewFilter
      | "previously_seen"
      | "decided"
      | "above_budget";
    roleId: string;
    runId?: string | null;
    /** PRO-326. The thread whose run is read. */
    strategyId: string;
  }>;

/**
 * PRO-327. A duplicate row's pointer at the Candidacy that already exists on
 * the Role for this person: the thread and run that opened it, and the
 * Candidacy's shared decision. Every field but `decision` is null when no
 * sourcing run opened the Candidacy (a legacy or outside-Sourcing one), and
 * `decision` is then null too. The decision is the Candidacy's, not this
 * run's: a duplicate row carries no review action of its own.
 */
export type SourcingRunResultAlsoIn = Readonly<{
  decision: "approved" | "pending" | "rejected" | "skipped" | null;
  runId: string | null;
  runNumber: number | null;
  strategyId: string | null;
  threadNumber: number | null;
  threadTitle: string | null;
}>;

export type SourcingRunResultRow = Readonly<{
  /** PRO-327. Set on a duplicate (`existing_candidacy`) row whose person has
   * a Candidacy on the Role; null on every other row. */
  alsoIn: SourcingRunResultAlsoIn | null;
  resultId: string;
  candidacyId: string | null;
  currentCompanyName: string | null;
  currentTitle: string | null;
  eligibility: SourcingRunResultEligibility;
  /** F13 (PRO-263): true once this exact row has an evaluation on the run's
   * pinned strategy version -- false for a row a permanently failed batch
   * never reached, which still carries its F7 code-only match score. Always
   * true when the run has no judgement criteria at all is not implied here;
   * the caller reads `judgementCriteriaCount` on the run summary for that. */
  fullyScored: boolean;
  /** S1 (PRO-300): `checklist` covers a Match/Near-miss row's evidence-backed
   * evaluation -- its `tier` is the row's `band`, 1 for match and 2 for
   * near_miss, never scored against the judgement/deterministic 80/50
   * buckets. */
  evaluationKind:
    "judgement" | "deterministic" | "not_ranked" | "checklist" | null;
  evaluatedScore: number | null;
  fullName: string;
  headline: string | null;
  linkedinUrl: string | null;
  matchRank: number;
  matchScore: number | null;
  providerRank: number;
  /** The blended reason `candidate_evaluations.ranking_reason` carries, null
   * until this row is fully scored. */
  rankingReason: string | null;
  signalScores: SourcingSignalScores;
  /** 1..3, null until this row is fully scored. */
  tier: number | null;
  /** S1 (PRO-300): null for a legacy (non-checklist) run's row. A checklist
   * run never returns a Hidden row here at all -- the filtered page excludes
   * `eligibility = 'filtered'` regardless of the requested band. */
  band: Exclude<SourcingChecklistBand, "hidden"> | null;
  /** S1 (PRO-300): the grounded predicate-by-predicate evidence behind
   * `band`, null exactly when `band` is null. */
  checklistEvidence: SourcingChecklistEvidence | null;
  /** S1 (PRO-300): what the results table shows as the row's score -- equal
   * to `matchScore` for every row except a Near-miss one, which is
   * `matchScore` scaled by the evidence's own closeness. Null exactly when
   * `matchScore` is null. */
  displayedScore: number | null;
  /** S6 (PRO-305): "pending" while this row's own eligibility is
   * awaiting_judgement (the run is still evaluating this row), null
   * otherwise. */
  scoringState: "pending" | null;
  /** S6 (PRO-305): true for a fully-scored checklist row whose evaluation is
   * the finalize-time "not fully scored" fallback (ai_run_id null,
   * checklistEvidence.judgement.state "unavailable") rather than a judged
   * one. Always false for a legacy row or a row not yet fully scored. */
  notFullyScored: boolean;
}>;

export type SourcingRunResultsPageRunSummary = Readonly<{
  batchSize: number;
  completedAt: Date | null;
  createdAt: Date;
  failureCode: string | null;
  eligibleCount: number;
  scoredCount: number;
  missingCount: number;
  evaluationJobId: string | null;
  id: string;
  /** F13 (PRO-263): how many judgement ranking criteria the pinned version
   * carries -- 0 means this run never enters `evaluating` at all. */
  judgementCriteriaCount: number;
  netNewCount: number;
  returnedCount: number;
  runNumber: number;
  status: string;
  /** S1 (PRO-300): "checklist" once any row on the run carries a band,
   * "legacy" otherwise -- independent of the visible page, so the Sourcing
   * tab can choose its column set before any row loads. */
  kind: "checklist" | "legacy";
  /** S1 (PRO-300): run-wide Match/Near-miss/Hidden counts, independent of
   * the visible page and of the requested band filter. Always 0 for a
   * "legacy" run. */
  matchCount: number;
  nearMissCount: number;
  hiddenCount: number;
  /** S6 (PRO-305, D16): how many of this run's rows are still
   * awaiting_judgement -- the provisional Match/Near-miss count can still
   * drop once judging resolves them. Always 0 for a "legacy" run or a run
   * with no judgement criteria. */
  pendingJudgementCount: number;
  /** PRO-462: who requested the run, for the "Manual LinkedIn import"
   * provenance line. Null only if the Member row can no longer be read. */
  requestedByName: string | null;
  /** PRO-462: a LinkedIn import run is reviewed exactly like a search run
   * but is labelled by its source. */
  source: "crust_search" | "exa_search" | "linkedin_url_import";
}>;

export type SourcingResultsPagination = Readonly<{
  page: number;
  pageSize: SourcingResultsPageSize;
  totalCount: number;
  totalPages: number;
  rangeStart: number;
  rangeEnd: number;
  hasPrevious: boolean;
  hasNext: boolean;
}>;

export type LoadSourcingRunResultsPagePortResult =
  | Readonly<{
      outcome: "loaded";
      rows: readonly SourcingRunResultRow[];
      run: SourcingRunResultsPageRunSummary;
      companyOptions: readonly Readonly<{ value: string; label: string }>[];
      pagination: SourcingResultsPagination;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "no_completed_run"
        | "role_not_found"
        | "run_not_found"
        | "thread_not_found"
        | "thread_required";
    }>;

export type SourcingRunResultsPageResult =
  | Readonly<{
      ok: true;
      rows: readonly SourcingRunResultRow[];
      run: SourcingRunResultsPageRunSummary;
      companyOptions: readonly Readonly<{ value: string; label: string }>[];
      pagination: SourcingResultsPagination;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | "sourcing_run_results_forbidden"
          | "sourcing_run_results_no_completed_run"
          | "sourcing_run_results_role_not_found"
          | "sourcing_run_results_run_not_found"
          | "sourcing_run_results_thread_not_found";
        kind: "forbidden" | "not_found";
      }>;
      ok: false;
    }>;

export async function loadSourcingRunResultsPage(
  port: Pick<SourcingRunPort, "loadSourcingRunResultsPage">,
  command: SourcingRunResultsPageCommand,
): Promise<SourcingRunResultsPageResult> {
  const result = await port.loadSourcingRunResultsPage(command);
  if (result.outcome === "loaded") {
    return Object.freeze({
      companyOptions: result.companyOptions,
      pagination: result.pagination,
      ok: true as const,
      rows: result.rows,
      run: result.run,
    });
  }
  const errors = {
    actor_forbidden: {
      code: "sourcing_run_results_forbidden" as const,
      kind: "forbidden" as const,
    },
    no_completed_run: {
      code: "sourcing_run_results_no_completed_run" as const,
      kind: "not_found" as const,
    },
    role_not_found: {
      code: "sourcing_run_results_role_not_found" as const,
      kind: "not_found" as const,
    },
    run_not_found: {
      code: "sourcing_run_results_run_not_found" as const,
      kind: "not_found" as const,
    },
    thread_not_found: {
      code: "sourcing_run_results_thread_not_found" as const,
      kind: "not_found" as const,
    },
    thread_required: {
      code: "sourcing_run_results_thread_not_found" as const,
      kind: "not_found" as const,
    },
  } as const;
  return Object.freeze({
    error: Object.freeze(errors[result.outcome]),
    ok: false as const,
  });
}

const requestErrors = {
  actor_forbidden: {
    code: "sourcing_run_forbidden" as const,
    kind: "forbidden" as const,
  },
  conflict: {
    code: "sourcing_run_conflict" as const,
    kind: "conflict" as const,
  },
  invalid_request: {
    code: "sourcing_run_conflict" as const,
    kind: "conflict" as const,
  },
  not_approved: {
    code: "sourcing_strategy_not_approved" as const,
    kind: "forbidden" as const,
  },
  role_brain_not_approved: {
    code: "role_brain_not_approved" as const,
    kind: "forbidden" as const,
  },
  role_locked: { code: "role_locked" as const, kind: "conflict" as const },
  role_not_found: {
    code: "sourcing_run_role_not_found" as const,
    kind: "not_found" as const,
  },
  thread_archived: {
    code: "sourcing_run_thread_archived" as const,
    kind: "conflict" as const,
  },
  thread_not_found: {
    code: "sourcing_run_thread_not_found" as const,
    kind: "not_found" as const,
  },
  thread_required: {
    code: "sourcing_run_thread_not_found" as const,
    kind: "not_found" as const,
  },
  continuation_unavailable: {
    code: "sourcing_run_continuation_unavailable" as const,
    kind: "conflict" as const,
  },
  pool_changed: {
    code: "sourcing_run_pool_changed" as const,
    kind: "conflict" as const,
  },
  plan_missing: {
    code: "sourcing_run_plan_missing" as const,
    kind: "conflict" as const,
  },
  plan_exhausted: {
    code: "sourcing_run_plan_exhausted" as const,
    kind: "conflict" as const,
  },
} as const;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/u;

function validRequest(command: RequestSourcingRunCommand): boolean {
  const identifiers = [
    command.actorAuthUserId,
    command.actorMemberId,
    command.correlationId,
    command.idempotencyKey,
    command.roleId,
    command.strategyId,
    command.versionId,
  ];
  const requestedMatchCount = command.requestedMatchCount ?? null;
  const creditCapMilli = command.creditCapMilli ?? null;
  const parentRunId = command.parentRunId ?? null;
  const costCapMicroUsd = command.costCapMicroUsd ?? null;
  const queryVariantCap = command.queryVariantCap ?? null;
  const exa = command.source === "exa_search";
  return (
    (command.compensationPolicy === null ||
      command.compensationPolicy === undefined ||
      sourcingCompensationPolicySchema.safeParse(command.compensationPolicy)
        .success) &&
    identifiers.every((value) => uuidPattern.test(value)) &&
    // The caps belong to an Exa run and the credit cap to a Crust one; the
    // door refuses the same mixes.
    (exa
      ? creditCapMilli === null
      : costCapMicroUsd === null && queryVariantCap === null) &&
    (costCapMicroUsd === null ||
      (Number.isSafeInteger(costCapMicroUsd) &&
        costCapMicroUsd >= sourcingRunMinimumCostCapMicroUsd &&
        costCapMicroUsd <= sourcingRunMaximumCostCapMicroUsd)) &&
    (queryVariantCap === null ||
      (Number.isSafeInteger(queryVariantCap) &&
        queryVariantCap >= 1 &&
        queryVariantCap <= sourcingRunQueryVariantCap)) &&
    sourcingRunBatchSizeSchema.safeParse(command.batchSize).success &&
    (requestedMatchCount === null ||
      sourcingRunRequestedMatchCountSchema.safeParse(requestedMatchCount)
        .success) &&
    (creditCapMilli === null ||
      (Number.isSafeInteger(creditCapMilli) &&
        creditCapMilli >= 1_000 &&
        creditCapMilli <= 1_000_000)) &&
    (parentRunId === null || uuidPattern.test(parentRunId)) &&
    isoDatePattern.test(command.poolAsOfDateUtc)
  );
}

/** Requests one bounded provider search. Writes durable intent only; the
 * worker performs the search, never this use case or its Server Action. */
export async function requestSourcingRun(
  port: Pick<SourcingRunPort, "requestSourcingRun">,
  command: RequestSourcingRunCommand,
): Promise<RequestSourcingRunResult> {
  if (!validRequest(command)) {
    return Object.freeze({
      error: Object.freeze({
        code: "sourcing_run_conflict" as const,
        kind: "conflict" as const,
      }),
      ok: false,
    });
  }

  const result = await port.requestSourcingRun(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      ok: true,
      run: Object.freeze({
        companyId: result.companyId,
        jobId: result.jobId,
        outboxEventId: result.outboxEventId,
        roleId: result.roleId,
        runId: result.runId,
        runNumber: result.runNumber,
        wasReplayed: result.wasReplayed,
      }),
    });
  }

  if (result.outcome === "run_active") {
    return Object.freeze({
      error: Object.freeze({
        code: "run_active" as const,
        kind: "conflict" as const,
        blockingStrategyId: result.blockingStrategyId,
      }),
      ok: false,
    });
  }

  return Object.freeze({
    error: Object.freeze(requestErrors[result.outcome]),
    ok: false,
  });
}

const stopErrors = {
  actor_forbidden: { code: "sourcing_run_forbidden", kind: "forbidden" },
  already_finished: {
    code: "sourcing_run_already_finished",
    kind: "conflict",
  },
  invalid_request: { code: "sourcing_run_invalid", kind: "conflict" },
  not_found: { code: "sourcing_run_not_found", kind: "not_found" },
  not_stoppable: { code: "sourcing_run_not_stoppable", kind: "conflict" },
  role_locked: { code: "role_locked", kind: "conflict" },
  role_not_found: { code: "sourcing_run_not_found", kind: "not_found" },
} as const;

/**
 * PRO-454. Stop a search before it finishes. A stopped search is as if it was
 * never started: it is never the Role's newest run, adds no review candidates,
 * and the provider is asked for nothing more after the step in flight.
 * Credits already spent stay on its row. Stopping a search that finished first
 * is refused, never undone, and stopping twice is the same as once.
 */
export async function stopSourcingRun(
  port: SourcingRunPort,
  command: StopSourcingRunCommand,
): Promise<StopSourcingRunResult> {
  if (
    ![
      command.actorAuthUserId,
      command.actorMemberId,
      command.correlationId,
      command.roleId,
      command.runId,
    ].every((value) => uuidPattern.test(value))
  ) {
    return Object.freeze({
      error: Object.freeze(stopErrors.invalid_request),
      ok: false,
    });
  }

  const result = await port.stopSourcingRun(command);
  if (
    (result.outcome === "stopped" || result.outcome === "already_stopped") &&
    result.runId !== null
  ) {
    return Object.freeze({
      ok: true,
      outcome: result.outcome,
      runId: result.runId,
    });
  }
  if (result.outcome === "stopped" || result.outcome === "already_stopped") {
    throw new Error("Invalid sourcing run stop result.");
  }

  return Object.freeze({
    error: Object.freeze(stopErrors[result.outcome]),
    ok: false,
  });
}

/** Reuses the exact run's saved profiles and strategy; no search is invoked. */
export async function requestSourcingRunRescore(
  port: SourcingRunPort,
  command: RequestSourcingRunRescoreCommand,
): Promise<RequestSourcingRunRescorePortResult> {
  const identifiers = [
    command.actorAuthUserId,
    command.actorMemberId,
    command.correlationId,
    command.idempotencyKey,
    command.roleId,
    command.runId,
  ];
  if (
    !identifiers.every((value) => uuidPattern.test(value)) ||
    (command.expectedEvaluationJobId !== null &&
      !uuidPattern.test(command.expectedEvaluationJobId))
  ) {
    return Object.freeze({
      outcome: "invalid_request" as const,
      runId: null,
      jobId: null,
      wasReplayed: false,
      outboxEventId: null,
    });
  }
  return port.requestSourcingRunRescore(command);
}

// -----------------------------------------------------------------------
// Finding the run a request already made
// -----------------------------------------------------------------------

export type FindRequestedSourcingRunCommand = SourcingRunActor &
  Readonly<{
    /** The key the run was requested under; a confirmed proposal's is its id. */
    idempotencyKey: string;
    roleId: string;
    strategyId: string;
  }>;

export type FindRequestedSourcingRunResult =
  /** The run, as a replayed request reports it: nothing new to wake. */
  | Readonly<{ outcome: "found"; run: RequestedSourcingRun }>
  | Readonly<{
      outcome: "actor_forbidden" | "invalid_request" | "not_found";
    }>;

/**
 * Reads the Exa search the actor requested for a Role and thread under a key.
 * It answers from what the request wrote, not from the checks the request door
 * applies to the present world, so a caller finishing an interrupted request
 * can learn that its first attempt already started the search even if the
 * request would be refused now.
 */
export interface RequestedSourcingRunLookupPort {
  readonly findRequestedSourcingRun: (
    command: FindRequestedSourcingRunCommand,
  ) => Promise<FindRequestedSourcingRunResult>;
}

export async function findRequestedSourcingRun(
  port: RequestedSourcingRunLookupPort,
  command: FindRequestedSourcingRunCommand,
): Promise<FindRequestedSourcingRunResult> {
  if (
    ![
      command.actorAuthUserId,
      command.actorMemberId,
      command.roleId,
      command.strategyId,
    ].every((value) => uuidPattern.test(value)) ||
    command.idempotencyKey.trim() === "" ||
    command.idempotencyKey.length > 200
  ) {
    return Object.freeze({ outcome: "invalid_request" });
  }
  return port.findRequestedSourcingRun(command);
}

export {
  sourcingRunFailFunctionCodes,
  sourcingScanStopReasons,
  type SourcingRunBatchSize,
  type SourcingRunFailFunctionCode,
  type SourcingRunFailureCode,
  type SourcingRunNormalizedRow,
  type SourcingRunResultEligibility,
  type SourcingRunScoredRow,
  type SourcingScanStopReason,
  type SourcingSignalScores,
};
