import type {
  SourcingRunResultEligibility,
  SourcingRunResultsPageResult,
  SourcingSignalScores,
} from "@provena/application";

/**
 * F6's results table: the newest completed `crust_search` run's summary plus
 * a keyset page of its rows, now match-ranked (F7, PRO-257).
 */

export const sourcingResultsPageSize = 50;

export type SourcingResultsTrajectoryView =
  SourcingSignalScores["facts"]["trajectory"];
export type SourcingResultsTenureView = SourcingSignalScores["facts"]["tenure"];

export type SourcingResultsRowView = Readonly<{
  candidacyId: string | null;
  currentCompanyName: string | null;
  currentTitle: string | null;
  eligibility: SourcingRunResultEligibility;
  /** F13 (PRO-263): true once this exact row has a judgement evaluation on
   * the run's pinned strategy version. */
  fullyScored: boolean;
  fullName: string;
  headline: string | null;
  /** Signal criteria never scored by a judgement pass (a run with no
   * judgement criteria at all reads this as its full pending count); the
   * same value on every row of one run. */
  judgementPending: number;
  linkedinUrl: string | null;
  matchRank: number;
  matchScore: number | null;
  providerRank: number;
  /** The blended reason F13 stores, null until this row is fully scored. */
  rankingReason: string | null;
  tenure: SourcingResultsTenureView;
  /** 1..3, null until this row is fully scored. */
  tier: number | null;
  trajectory: SourcingResultsTrajectoryView;
}>;

export type SourcingResultsRunView = Readonly<{
  batchSize: number;
  completedAt: string | null;
  createdAt: string;
  eligibleCount: number;
  scoredCount: number;
  missingCount: number;
  evaluationJobId: string | null;
  failureCode: string | null;
  id: string;
  /** F13 (PRO-263): how many judgement ranking criteria the pinned version
   * carries -- 0 means this run never enters `evaluating` at all. */
  judgementCriteriaCount: number;
  netNewCount: number;
  returnedCount: number;
  runNumber: number;
  status: string;
}>;

export type SourcingResultsView =
  | Readonly<{ outcome: "no_completed_run" }>
  | Readonly<{
      hasNext: boolean;
      hasPrevious: boolean;
      outcome: "loaded";
      rows: readonly SourcingResultsRowView[];
      run: SourcingResultsRunView;
    }>;

export function toSourcingResultsView(
  result: SourcingRunResultsPageResult & Readonly<{ ok: true }>,
): SourcingResultsView {
  return Object.freeze({
    hasNext: result.hasNext,
    hasPrevious: result.hasPrevious,
    outcome: "loaded" as const,
    rows: Object.freeze(
      result.rows.map((row) =>
        Object.freeze({
          candidacyId: row.candidacyId,
          currentCompanyName: row.currentCompanyName,
          currentTitle: row.currentTitle,
          eligibility: row.eligibility,
          fullName: row.fullName,
          fullyScored: row.fullyScored,
          headline: row.headline,
          judgementPending: row.signalScores.judgementPending,
          linkedinUrl: row.linkedinUrl,
          matchRank: row.matchRank,
          matchScore: row.matchScore,
          providerRank: row.providerRank,
          rankingReason: row.rankingReason,
          tenure: row.signalScores.facts.tenure,
          tier: row.tier,
          trajectory: row.signalScores.facts.trajectory,
        }),
      ),
    ),
    run: Object.freeze({
      batchSize: result.run.batchSize,
      completedAt: result.run.completedAt?.toISOString() ?? null,
      createdAt: result.run.createdAt.toISOString(),
      eligibleCount: result.run.eligibleCount,
      scoredCount: result.run.scoredCount,
      missingCount: result.run.missingCount,
      evaluationJobId: result.run.evaluationJobId,
      failureCode: result.run.failureCode,
      id: result.run.id,
      judgementCriteriaCount: result.run.judgementCriteriaCount,
      netNewCount: result.run.netNewCount,
      returnedCount: result.run.returnedCount,
      runNumber: result.run.runNumber,
      status: result.run.status,
    }),
  });
}

const rankPattern = /^[1-9][0-9]{0,9}$/u;

function parseRank(value: string | string[] | undefined): number | null {
  if (typeof value !== "string" || !rankPattern.test(value)) return null;
  return Number(value);
}

/**
 * `?resultsAfter=` and `?resultsBefore=` are mutually exclusive cursors over
 * `matchRank` (F7; they paged `providerRank` through F6) -- posting both, or
 * either one malformed, resets to the first page rather than guessing which
 * the Member meant.
 */
export function parseSourcingResultsPage(
  searchParams: Readonly<Record<string, string | string[] | undefined>>,
): Readonly<{ afterRank: number | null; beforeRank: number | null }> {
  const afterRank = parseRank(searchParams.resultsAfter);
  const beforeRank = parseRank(searchParams.resultsBefore);
  if (afterRank !== null && beforeRank !== null) {
    return Object.freeze({ afterRank: null, beforeRank: null });
  }
  return Object.freeze({ afterRank, beforeRank });
}
