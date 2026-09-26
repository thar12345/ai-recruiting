/**
 * S2 (PRO-301). A checklist run's scan: one Inngest step per provider page,
 * each claimed, evaluated and settled independently so a crash between
 * pages never re-issues a paid page. `runSourcingScanPage` is the whole
 * sensitive operation one worker step wraps -- claim, recompile the pinned
 * spec, one `search.search()` call for this page, normalize (offsetting
 * `providerRank` by the page ordinal), evaluate the checklist, persist in
 * chunks, then settle the page and, on a stop decision, complete the run.
 * Its result carries identifiers, counts and a closed status only -- never a
 * profile or a filter value -- because Inngest persists step outputs.
 *
 * `execute-sourcing-run-v1` and `runSourcingRun` are untouched: a legacy
 * (non-checklist) version keeps its single bounded request exactly as F6
 * built it.
 */

import {
  isSourcingChecklistSpec,
  sourcingSearchSpecSchema,
  type SourcingRunFailFunctionCode,
  type SourcingRunFailureCode,
  type SourcingRunRequirementPassCount,
  type SourcingRunScoredRow,
  type SourcingScanStopReason,
} from "@provena/contracts";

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
import { evaluateSourcingChecklist } from "./sourcing-checklist-evaluator.ts";
import {
  chunk,
  mapSearchErrorCode,
  type CompleteSourcingRunPortResult,
  type PersistSourcingRunChunkPortResult,
  type RunSourcingRunClock,
} from "./sourcing-run.ts";

// -----------------------------------------------------------------------
// Claiming one page
// -----------------------------------------------------------------------

export type ClaimSourcingScanPagePortResult =
  | Readonly<{ outcome: "not_found" | "already_settled" | "role_inactive" }>
  /** The page at this ordinal already settled `persisted` -- move on to the
   * next ordinal without touching the provider or the database again. */
  | Readonly<{ outcome: "already_persisted" }>
  /** The page at this ordinal was `dispatched` when the worker last saw it
   * (a crash between the provider call and settlement): the run is now
   * settled failed by this same call, with `sourcing_search_outcome_unknown`. */
  | Readonly<{ outcome: "ambiguous" }>
  | Readonly<{
      claimToken: string;
      jobId: string;
      outcome: "stop";
      runId: string;
      stopReason: SourcingScanStopReason;
    }>
  | Readonly<{ nextEligibleAt: string; outcome: "waiting" }>
  | Readonly<{
      claimToken: string;
      companyId: string;
      cursorIn: string | null;
      jobId: string;
      outcome: "page";
      pageId: string;
      pageOrdinal: number;
      pageSize: number;
      roleId: string;
      runId: string;
      specJson: unknown;
    }>;

export type MarkSourcingScanPageDispatchedPortResult = Readonly<{
  outcome: "dispatched" | "lease_expired" | "replayed" | "stale";
}>;

export type SettleSourcingScanPageCommand = Readonly<{
  claimToken: string;
  creditsUsedMilli: number | null;
  cursorOut: string | null;
  cursorState: "more_available" | "provider_exhausted" | "unreported" | null;
  failureCode: SourcingRunFailFunctionCode | null;
  jobId: string;
  outcome: "ambiguous" | "failed" | "persisted";
  pageId: string;
  poolTotalCount: number | null;
  requirementPassCounts: readonly SourcingRunRequirementPassCount[] | null;
  returnedCount: number | null;
}>;

export type SettleSourcingScanPagePortResult = Readonly<{
  hiddenCount: number | null;
  matchCount: number | null;
  nearMissCount: number | null;
  outcome:
    | "ambiguous"
    | "failed"
    | "lease_expired"
    | "persisted"
    | "replayed"
    | "stale";
  scannedCount: number | null;
}>;

export interface SourcingRunScanPort {
  readonly claimSourcingScanPage: (
    jobId: string,
    pageOrdinal: number,
  ) => Promise<ClaimSourcingScanPagePortResult>;
  readonly completeSourcingRun: (
    command: Readonly<{
      claimToken: string;
      creditsUsedMilli: number | null;
      jobId: string;
      quarantinedCount: number;
      returnedCount: number;
      stopReason?: SourcingScanStopReason | null;
    }>,
  ) => Promise<CompleteSourcingRunPortResult>;
  readonly deadLetterSourcingScan: (
    jobId: string,
    failureCode?: SourcingRunFailureCode,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly markSourcingScanPageDispatched: (
    command: Readonly<{ claimToken: string; jobId: string; pageId: string }>,
  ) => Promise<MarkSourcingScanPageDispatchedPortResult>;
  readonly persistSourcingRunChunk: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      rows: readonly SourcingRunScoredRow[];
    }>,
  ) => Promise<PersistSourcingRunChunkPortResult>;
  readonly settleSourcingScanPage: (
    command: SettleSourcingScanPageCommand,
  ) => Promise<SettleSourcingScanPagePortResult>;
}

// -----------------------------------------------------------------------
// Running one page (worker)
// -----------------------------------------------------------------------

export type RunSourcingScanPageOutcome =
  | Readonly<{ outcome: "continue" }>
  | Readonly<{
      outcome: "completed";
      runId: string;
      stopReason: SourcingScanStopReason;
    }>
  | Readonly<{
      outcome:
        "already_settled" | "busy" | "failed" | "not_found" | "role_inactive";
    }>
  | Readonly<{ nextEligibleAt: string; outcome: "waiting" }>;

/** Every requirement's pass count on this page, from the evaluator's own
 * output -- a row the evaluator never saw (quarantined at normalization)
 * contributes to none of them, and a requirement with zero passes on this
 * page is still reported at 0, never omitted. */
/** Exported for the e2e checklist fixture, which settles a synthetic scan
 * page directly against the SQL doors and must derive the same
 * `p_requirement_pass_counts` value `runSourcingScanPage` would, rather than
 * approximating it. */
export function requirementPassCountsForPage(
  requirementIds: readonly string[],
  evaluated: readonly Readonly<{
    checklistEvidence: Readonly<{
      requirements: readonly Readonly<{ id: string; status: string }>[];
    }>;
  }>[],
): readonly SourcingRunRequirementPassCount[] {
  const counts = new Map<string, number>(requirementIds.map((id) => [id, 0]));
  for (const row of evaluated) {
    for (const requirement of row.checklistEvidence.requirements) {
      if (requirement.status === "pass" && counts.has(requirement.id)) {
        counts.set(requirement.id, (counts.get(requirement.id) ?? 0) + 1);
      }
    }
  }
  return Object.freeze(
    [...counts.entries()].map(([id, passedCount]) =>
      Object.freeze({ id, passedCount }),
    ),
  );
}

/**
 * Claims one page of a checklist scan, evaluates it and persists its rows,
 * or completes the run when the claim itself decided to stop. Every branch
 * returns a closed status; nothing here throws for an outcome the claim,
 * dispatch or settle door already named -- a throw would only spend this
 * step's retry budget for something the database already recorded.
 */
export async function runSourcingScanPage(
  port: SourcingRunScanPort,
  search: SourcingRunSearchPort,
  jobId: string,
  pageOrdinal: number,
  clock: RunSourcingRunClock,
  compileOptions?: CompileSourcingSearchOptions,
): Promise<RunSourcingScanPageOutcome> {
  const claim = await port.claimSourcingScanPage(jobId, pageOrdinal);

  if (claim.outcome === "waiting") {
    return Object.freeze({
      nextEligibleAt: claim.nextEligibleAt,
      outcome: "waiting" as const,
    });
  }
  if (claim.outcome === "already_persisted") {
    return Object.freeze({ outcome: "continue" as const });
  }
  if (claim.outcome === "ambiguous") {
    return Object.freeze({ outcome: "failed" as const });
  }
  if (claim.outcome === "stop") {
    const completeResult = await port.completeSourcingRun({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      jobId: claim.jobId,
      quarantinedCount: 0,
      returnedCount: 0,
      stopReason: claim.stopReason,
    });
    if (completeResult.outcome === "role_inactive") {
      return Object.freeze({ outcome: "role_inactive" as const });
    }
    if (
      (completeResult.outcome === "completed" ||
        completeResult.outcome === "replayed") &&
      completeResult.runId !== null
    ) {
      return Object.freeze({
        outcome: "completed" as const,
        runId: completeResult.runId,
        stopReason: claim.stopReason,
      });
    }
    return Object.freeze({ outcome: "failed" as const });
  }
  // Every other single-outcome member is eliminated above; checking the
  // remaining wide member's discriminant equalities directly would not
  // narrow it away from the union (TS cannot eliminate a member by
  // exhausting its own union-typed discriminant), so this checks the last
  // narrow member ("page") instead -- the same technique
  // `claimResult.outcome !== "claimed"` uses in `sourcing-run.ts`.
  if (claim.outcome !== "page") {
    return Object.freeze({ outcome: claim.outcome });
  }
  const now = clock.now();
  const asOfDateUtc =
    compileOptions?.asOfDateUtc ?? now.toISOString().slice(0, 10);
  const compiled = compileSourcingSearch(claim.specJson, { asOfDateUtc });

  if (!compiled.ok) {
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      cursorOut: null,
      cursorState: null,
      failureCode: "sourcing_run_spec_invalid" as const,
      jobId: claim.jobId,
      outcome: "failed" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  const parsedSpec = sourcingSearchSpecSchema.parse(claim.specJson);
  if (!isSourcingChecklistSpec(parsedSpec)) {
    // execute-sourcing-scan-v1 only ever claims a paged (checklist) run;
    // a legacy spec reaching here is corrupted state, not a normal outcome.
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      cursorOut: null,
      cursorState: null,
      failureCode: "sourcing_run_spec_invalid" as const,
      jobId: claim.jobId,
      outcome: "failed" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  const dispatchResult = await port.markSourcingScanPageDispatched({
    claimToken: claim.claimToken,
    jobId: claim.jobId,
    pageId: claim.pageId,
  });
  if (
    dispatchResult.outcome === "stale" ||
    dispatchResult.outcome === "lease_expired"
  ) {
    return Object.freeze({ outcome: "busy" as const });
  }

  const callContext: SourcingRunSearchCallContext = Object.freeze({
    correlationId: jobId,
    deadline: new Date(now.getTime() + 30_000),
  });

  let searchOutcome: SourcingRunSearchOutcome;
  try {
    searchOutcome = await search.search(
      {
        compiled: compiled.value,
        cursor: claim.cursorIn,
        limit: claim.pageSize,
      },
      callContext,
    );
  } catch {
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      cursorOut: null,
      cursorState: null,
      failureCode: "sourcing_search_outcome_unknown" as const,
      jobId: claim.jobId,
      outcome: "ambiguous" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  if (searchOutcome.outcome === "ambiguous") {
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: searchOutcome.metadata.creditsUsedMilli,
      cursorOut: null,
      cursorState: null,
      failureCode: "sourcing_search_outcome_unknown" as const,
      jobId: claim.jobId,
      outcome: "ambiguous" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  if (searchOutcome.outcome === "failed") {
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: searchOutcome.metadata.creditsUsedMilli,
      cursorOut: null,
      cursorState: null,
      failureCode: mapSearchErrorCode(searchOutcome.errorCode),
      jobId: claim.jobId,
      outcome: "failed" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  const firstProviderRank = (claim.pageOrdinal - 1) * claim.pageSize + 1;
  const normalized = await normalizeSourcingSearchRows(searchOutcome.profiles, {
    firstProviderRank,
  });

  const inputRows = normalized.accepted.map((row) => ({
    profileJson: row.profileJson,
    providerRank: row.providerRank,
  }));
  const evaluated = evaluateSourcingChecklist(parsedSpec, inputRows, {
    asOfDateUtc,
  });
  const scoreByProviderRank = new Map(
    evaluated.map((row) => [row.providerRank, row]),
  );

  const matchRankOffset = (claim.pageOrdinal - 1) * claim.pageSize;
  const scoredRows: readonly SourcingRunScoredRow[] = normalized.accepted.map(
    (row) => {
      const score = scoreByProviderRank.get(row.providerRank);
      if (score === undefined) {
        throw new Error("Sourcing scan page evaluator dropped a row.");
      }
      return Object.freeze({
        ...row,
        band: score.band,
        checklistEvidence: score.checklistEvidence,
        matchRank:
          score.matchRank === null ? null : score.matchRank + matchRankOffset,
        matchScore: score.matchScore,
        signalScores: score.signalScores,
      });
    },
  );

  const requirementPassCounts = requirementPassCountsForPage(
    parsedSpec.requirements.map((requirement) => requirement.id),
    evaluated,
  );

  for (const rowsChunk of chunk(scoredRows, 100)) {
    const chunkResult = await port.persistSourcingRunChunk({
      claimToken: claim.claimToken,
      jobId: claim.jobId,
      rows: rowsChunk,
    });
    if (chunkResult.outcome !== "persisted") {
      // A stale/expired lease mid-chunk: the paid call already ran, so this
      // page's fate is left to onFailure's dead-letter or a later request's
      // lazy recovery rather than resumed here.
      return Object.freeze({ outcome: "busy" as const });
    }
  }

  const settleResult = await port.settleSourcingScanPage({
    claimToken: claim.claimToken,
    creditsUsedMilli: searchOutcome.metadata.creditsUsedMilli,
    cursorOut: searchOutcome.nextCursor,
    cursorState: searchOutcome.cursorState,
    failureCode: null,
    jobId: claim.jobId,
    outcome: "persisted" as const,
    pageId: claim.pageId,
    poolTotalCount: searchOutcome.totalCount,
    requirementPassCounts,
    returnedCount: searchOutcome.profiles.length,
  });

  if (
    settleResult.outcome === "stale" ||
    settleResult.outcome === "lease_expired"
  ) {
    return Object.freeze({ outcome: "busy" as const });
  }

  return Object.freeze({ outcome: "continue" as const });
}
