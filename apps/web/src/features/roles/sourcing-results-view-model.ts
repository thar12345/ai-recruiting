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
  fullName: string;
  headline: string | null;
  /** Signal criteria awaiting F13; the same count on every row of one run. */
  judgementPending: number;
  linkedinUrl: string | null;
  matchRank: number;
  matchScore: number | null;
  providerRank: number;
  tenure: SourcingResultsTenureView;
  trajectory: SourcingResultsTrajectoryView;
}>;

export type SourcingResultsRunView = Readonly<{
  batchSize: number;
  completedAt: string | null;
  createdAt: string;
  failureCode: string | null;
  id: string;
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
          headline: row.headline,
          judgementPending: row.signalScores.judgementPending,
          linkedinUrl: row.linkedinUrl,
          matchRank: row.matchRank,
          matchScore: row.matchScore,
          providerRank: row.providerRank,
          tenure: row.signalScores.facts.tenure,
          trajectory: row.signalScores.facts.trajectory,
        }),
      ),
    ),
    run: Object.freeze({
      batchSize: result.run.batchSize,
      completedAt: result.run.completedAt?.toISOString() ?? null,
      createdAt: result.run.createdAt.toISOString(),
      failureCode: result.run.failureCode,
      id: result.run.id,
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
