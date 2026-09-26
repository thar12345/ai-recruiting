import type {
  SourcingResultsPageSize,
  SourcingResultsScoreFilter,
  SourcingResultsTierFilter,
} from "@provena/contracts";
import type {
  SourcingRunResultEligibility,
  SourcingRunResultsPageResult,
  SourcingSignalScores,
} from "@provena/application";

export const sourcingResultsPageSize: SourcingResultsPageSize = 25;
export const sourcingResultsQueryKeys = [
  "run",
  "resultsPage",
  "resultsPageSize",
  "resultsCompany",
  "resultsTier",
  "resultsScore",
  "resultsAfter",
  "resultsBefore",
] as const;

export type SourcingResultsPageQuery = Readonly<{
  page: number;
  pageSize: SourcingResultsPageSize;
  company: string | null;
  tier: SourcingResultsTierFilter;
  score: SourcingResultsScoreFilter;
}>;

export type SourcingResultsTrajectoryView =
  SourcingSignalScores["facts"]["trajectory"];
export type SourcingResultsTenureView = SourcingSignalScores["facts"]["tenure"];

export type SourcingResultsRowView = Readonly<{
  resultId: string;
  candidacyId: string | null;
  currentCompanyName: string | null;
  currentTitle: string | null;
  eligibility: SourcingRunResultEligibility;
  fullyScored: boolean;
  evaluationKind:
    | "judgement"
    | "deterministic"
    | "not_ranked"
    | "checklist"
    | null;
  evaluatedScore: number | null;
  fullName: string;
  headline: string | null;
  judgementPending: number;
  linkedinUrl: string | null;
  matchRank: number;
  matchScore: number | null;
  providerRank: number;
  rankingReason: string | null;
  tenure: SourcingResultsTenureView;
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
  judgementCriteriaCount: number;
  netNewCount: number;
  returnedCount: number;
  runNumber: number;
  status: string;
}>;

export type SourcingResultsPaginationView = Readonly<{
  page: number;
  pageSize: SourcingResultsPageSize;
  totalCount: number;
  totalPages: number;
  rangeStart: number;
  rangeEnd: number;
  hasPrevious: boolean;
  hasNext: boolean;
}>;

export type SourcingResultsView =
  | Readonly<{ outcome: "no_completed_run" }>
  | Readonly<{
      outcome: "loaded";
      rows: readonly SourcingResultsRowView[];
      run: SourcingResultsRunView;
      companyOptions: readonly Readonly<{ value: string; label: string }>[];
      pagination: SourcingResultsPaginationView;
    }>;

export function toSourcingResultsView(
  result: SourcingRunResultsPageResult & Readonly<{ ok: true }>,
): SourcingResultsView {
  return Object.freeze({
    outcome: "loaded" as const,
    companyOptions: result.companyOptions,
    pagination: result.pagination,
    rows: Object.freeze(
      result.rows.map((row) =>
        Object.freeze({
          resultId: row.resultId,
          candidacyId: row.candidacyId,
          currentCompanyName: row.currentCompanyName,
          currentTitle: row.currentTitle,
          eligibility: row.eligibility,
          fullyScored: row.fullyScored,
          evaluationKind: row.evaluationKind,
          evaluatedScore: row.evaluatedScore,
          fullName: row.fullName,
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

const pagePattern = /^[1-9][0-9]*$/u;
const controlPattern = /[\u0000-\u001f\u007f]/u;
const maximumPage = 2_147_483_647;

function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

function parsePage(value: string | string[] | undefined): number {
  const raw = single(value);
  if (raw === null || !pagePattern.test(raw)) return 1;
  if (raw.length > 10) return maximumPage;
  return Math.min(Number(raw), maximumPage);
}

export function validSourcingCompanyToken(value: string): boolean {
  if (value === "unknown") return true;
  if (!value.startsWith("name:")) return false;
  const name = value.slice(5);
  return (
    name.length >= 1 &&
    Array.from(name).length <= 300 &&
    name.replace(/^ +| +$/gu, "") === name &&
    !controlPattern.test(name)
  );
}

export function parseSourcingResultsPage(
  searchParams: Readonly<Record<string, string | string[] | undefined>>,
): SourcingResultsPageQuery {
  const rawSize = single(searchParams.resultsPageSize);
  const rawCompany = single(searchParams.resultsCompany);
  const rawTier = single(searchParams.resultsTier);
  const rawScore = single(searchParams.resultsScore);
  return Object.freeze({
    page: parsePage(searchParams.resultsPage),
    pageSize: rawSize === "50" ? 50 : rawSize === "100" ? 100 : 25,
    company:
      rawCompany !== null && validSourcingCompanyToken(rawCompany)
        ? rawCompany
        : null,
    tier:
      rawTier === "1" ||
      rawTier === "2" ||
      rawTier === "3" ||
      rawTier === "not_fully_scored"
        ? rawTier
        : "all",
    score:
      rawScore === "80_plus" ||
      rawScore === "50_to_80" ||
      rawScore === "below_50"
        ? rawScore
        : "all",
  });
}

/** One URL constructor preserves independent query state, removes old cursors,
 * and pins the exact loaded run on every deliberate results interaction. */
export function sourcingResultsHref(
  roleId: string,
  currentSearch: string,
  state: SourcingResultsPageQuery,
  pinRunId?: string,
): string {
  const params = new URLSearchParams(currentSearch);
  for (const key of sourcingResultsQueryKeys) {
    if (key !== "run") params.delete(key);
  }
  if (pinRunId !== undefined) params.set("run", pinRunId);
  if (state.page !== 1) params.set("resultsPage", String(state.page));
  if (state.pageSize !== 25)
    params.set("resultsPageSize", String(state.pageSize));
  if (state.company !== null) params.set("resultsCompany", state.company);
  if (state.tier !== "all") params.set("resultsTier", state.tier);
  if (state.score !== "all") params.set("resultsScore", state.score);
  const query = params.toString();
  return `/roles/${roleId}/sourcing${query.length === 0 ? "" : `?${query}`}`;
}

/** Only these keys determine which server result belongs to the live URL.
 * Independent review-list pagination may change without invalidating this read. */
export function sourcingResultsQuerySignature(
  params:
    Readonly<Record<string, string | string[] | undefined>> | URLSearchParams,
): string {
  const values = sourcingResultsQueryKeys.map((key) => {
    if (params instanceof URLSearchParams) return params.getAll(key);
    const value = params[key];
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
  });
  return JSON.stringify(values);
}
