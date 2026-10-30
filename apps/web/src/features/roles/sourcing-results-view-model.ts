import type {
  SourcingChecklistEvidence,
  SourcingProfileJudgementVerdict,
  SourcingResultsBandFilter,
  SourcingResultsPageSize,
  SourcingResultsReviewFilter,
  SourcingResultsScoreFilter,
  SourcingResultsTierFilter,
} from "@provena/contracts";
import type {
  SourcingReviewDisposition,
  SourcingReviewFacetsCriterion,
  SourcingReviewFacetsProfile,
  SourcingReviewFacetsRejectionReasons,
  SourcingReviewFacetsRow,
  SourcingReviewFacetsRun,
  SourcingReviewUnavailableReason,
  SourcingRunResultAlsoIn,
  SourcingRunResultEligibility,
  SourcingRunResultsPageResult,
  SourcingSignalScores,
} from "@provena/application";

import { judgeVerdictFromOutcome } from "@/features/roles/criterion-verdict-corrections";

export const sourcingResultsQueryKeys = [
  "run",
  "resultsPage",
  "resultsPageSize",
  "resultsCompany",
  "resultsTier",
  "resultsScore",
  "resultsBand",
  "resultsAfter",
  "resultsBefore",
  "resultsReview",
  "resultsView",
] as const;

/** PRO-370: the Review step's presentation. URL only, default Focus, nothing
 * stored. An old `resultsView=table` is read as Focus. */
export type SourcingResultsViewMode = "focus" | "cards";

export type SourcingResultsPageQuery = Readonly<{
  page: number;
  pageSize: SourcingResultsPageSize;
  company: string | null;
  tier: SourcingResultsTierFilter;
  score: SourcingResultsScoreFilter;
  /** S1 (PRO-300): a checklist run's Match/Near-miss tab. "all" means no
   * explicit choice was made yet -- `SourcingResults` resolves that to
   * "match" for a checklist run and canonicalizes the URL, mirroring how it
   * already pins `run=`. Always "all" for a legacy run. */
  band: SourcingResultsBandFilter;
  /** PRO-329 (D7): the Decision filter, applied in SQL before pagination.
   * "undecided" is a stored pending or skipped disposition. */
  review: SourcingResultsReviewFilter;
  /** PRO-370: Focus (list and detail) or Cards. */
  view: SourcingResultsViewMode;
}>;

export type SourcingResultsTrajectoryView =
  SourcingSignalScores["facts"]["trajectory"];
export type SourcingResultsTenureView = SourcingSignalScores["facts"]["tenure"];

/** PRO-329. A stored decision as the screen reads it: either the database's
 * own (`toSourcingResultsReviewRowView`) or the receipt an Approve or Reject
 * Server Action returned a moment ago. `reasonText` is the standard, Brain or
 * custom reason in words; `note` rides beside a quick pick. */
export type SourcingResultsDecisionView = Readonly<{
  action: "approve" | "reject";
  actorMemberId: string;
  actorDisplayName: string | null;
  occurredAt: string;
  reasonText: string | null;
  note: string | null;
}>;

export type SourcingResultsProfileView = SourcingReviewFacetsProfile;

/** PRO-347. One judged criterion of a row's stored evaluation as the verdict
 * chips read it: the judge's verdict in the judge's own words and, once the
 * row is decided, the verdict a Member stored against it. `judgeVerdict` is
 * null for an outcome the judge never writes, which cannot be corrected. */
export type SourcingResultsCriterionView = Readonly<{
  criterionEvaluationId: string;
  requirementId: string | null;
  role: "requirement" | "preference";
  judgeVerdict: SourcingProfileJudgementVerdict | null;
  correction: Readonly<{
    humanVerdict: SourcingProfileJudgementVerdict;
    note: string | null;
  }> | null;
}>;

/** PRO-329. One row's review state, read beside the results page: the fence
 * operands the commands check, whether the row can be decided and, when not,
 * the closed reason, and the stored decision. `profile` is null unless the
 * facet read asked for profiles. */
export type SourcingResultsReviewRowView = Readonly<{
  resultId: string;
  candidacyId: string | null;
  profileSnapshotId: string;
  strategyVersionId: string;
  candidacyLockVersion: string | null;
  reviewDisposition: SourcingReviewDisposition;
  reviewable: boolean;
  unavailableReason: SourcingReviewUnavailableReason | null;
  decision: SourcingResultsDecisionView | null;
  profile: SourcingResultsProfileView | null;
  /** Empty unless the facet read asked for criteria. */
  criteria: readonly SourcingResultsCriterionView[];
}>;

/** PRO-329. The run-level review state: counts, Role and Brain flags,
 * supersession and the rejection reasons a row's Reject dialog offers. */
export type SourcingResultsReviewRunView = Readonly<{
  runId: string;
  runSuperseded: boolean;
  roleActive: boolean;
  roleBrainApproved: boolean;
  undecidedCount: number;
  approvedCount: number;
  rejectedCount: number;
  unavailableCount: number;
  readyCount: number;
  rejectionReasons: SourcingReviewFacetsRejectionReasons;
}>;

export function toSourcingResultsReviewRunView(
  run: SourcingReviewFacetsRun,
): SourcingResultsReviewRunView {
  return Object.freeze({
    runId: run.runId,
    runSuperseded: run.runSuperseded,
    roleActive: run.roleActive,
    roleBrainApproved: run.roleBrainApproved,
    undecidedCount: run.undecidedCount,
    approvedCount: run.approvedCount,
    rejectedCount: run.rejectedCount,
    unavailableCount: run.unavailableCount,
    readyCount: run.readyCount,
    rejectionReasons: run.rejectionReasons,
  });
}

function toSourcingResultsCriterionView(
  criterion: SourcingReviewFacetsCriterion,
): SourcingResultsCriterionView {
  return Object.freeze({
    criterionEvaluationId: criterion.criterionEvaluationId,
    requirementId: criterion.requirementId,
    role: criterion.role,
    judgeVerdict: judgeVerdictFromOutcome(criterion.judgeOutcome),
    correction:
      criterion.correction === null
        ? null
        : Object.freeze({
            humanVerdict: criterion.correction.humanVerdict,
            note: criterion.correction.note,
          }),
  });
}

export function toSourcingResultsReviewRowView(
  row: SourcingReviewFacetsRow,
): SourcingResultsReviewRowView {
  return Object.freeze({
    resultId: row.resultId,
    candidacyId: row.candidacyId,
    profileSnapshotId: row.profileSnapshotId,
    strategyVersionId: row.strategyVersionId,
    candidacyLockVersion: row.candidacyLockVersion,
    reviewDisposition: row.reviewDisposition,
    reviewable: row.reviewable,
    unavailableReason: row.unavailableReason,
    decision:
      row.decision === null
        ? null
        : Object.freeze({
            action: row.decision.action,
            actorMemberId: row.decision.actorMemberId,
            actorDisplayName: row.decision.actorDisplayName,
            occurredAt: row.decision.occurredAt.toISOString(),
            reasonText: row.decision.feedback?.sourceText ?? null,
            note: row.decision.feedback?.note ?? null,
          }),
    profile: row.profile,
    criteria: Object.freeze(
      (row.criteria ?? []).map(toSourcingResultsCriterionView),
    ),
  });
}

export type SourcingResultsRowView = Readonly<{
  /** PRO-327. On a duplicate row: where the person's existing Candidacy came
   * from and what it was decided. Null on every other row. */
  alsoIn: SourcingRunResultAlsoIn | null;
  resultId: string;
  candidacyId: string | null;
  currentCompanyName: string | null;
  currentTitle: string | null;
  eligibility: SourcingRunResultEligibility;
  fullyScored: boolean;
  evaluationKind:
    "judgement" | "deterministic" | "not_ranked" | "checklist" | null;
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
  /** S1 (PRO-300): null for a legacy run's row. The filtered page never
   * returns a Hidden row, so this is always "match" or "near_miss" here. */
  band: "match" | "near_miss" | null;
  /** S1 (PRO-300): the grounded predicate-by-predicate evidence behind
   * `band`, null exactly when `band` is null. */
  checklistEvidence: SourcingChecklistEvidence | null;
  /** S1 (PRO-300): what a results row shows as its score --
   * `matchScore` scaled by the evidence's own closeness for a Near-miss row,
   * `matchScore` otherwise. Null exactly when `matchScore` is null. */
  displayedScore: number | null;
  /** S6 (PRO-305): "pending" while the row is a code survivor still
   * awaiting the AI judge (no Candidacy yet), null otherwise. */
  scoringState: "pending" | null;
  /** S6 (PRO-305): true when the judge never resolved this row and it was
   * admitted on its provisional code band. */
  notFullyScored: boolean;
  /** PRO-329: this row's review state, null when the facet read failed or
   * did not name the row. */
  review: SourcingResultsReviewRowView | null;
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
  /** S1 (PRO-300): "checklist" once any row on the run carries a band. */
  kind: "checklist" | "legacy";
  matchCount: number;
  nearMissCount: number;
  hiddenCount: number;
  /** S6 (PRO-305, D16): rows still awaiting the AI judge; the run's band
   * counts include them as provisional until this reaches zero. */
  pendingJudgementCount: number;
  /** PRO-462: who requested the run, for an import run's provenance line. */
  requestedByName: string | null;
  /** PRO-462: a run requested by a LinkedIn import is reviewed like a search
   * run but is labelled by its source. */
  source: "crust_search" | "exa_search" | "linkedin_url_import";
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

/** PRO-344. Where a row sat when the Member decided it: the filters, page and
 * presentation that rebuild the list it was shown in, and its 1-based place
 * on the page. The Approve and Reject commands store it beside the decision.
 * `page` and `pageSize` are the page the server actually served, not the URL
 * as typed. */
export type SourcingResultsDecisionPresentation = Readonly<{
  band: SourcingResultsBandFilter;
  review: SourcingResultsReviewFilter;
  tier: SourcingResultsTierFilter;
  score: SourcingResultsScoreFilter;
  company: string | null;
  view: SourcingResultsViewMode;
  page: number;
  pageSize: SourcingResultsPageSize;
  ordinalOnPage: number;
}>;

export function toSourcingResultsDecisionPresentation(
  query: SourcingResultsPageQuery,
  pagination: SourcingResultsPaginationView,
  ordinalOnPage: number,
): SourcingResultsDecisionPresentation {
  return Object.freeze({
    band: query.band,
    review: query.review,
    tier: query.tier,
    score: query.score,
    company: query.company,
    view: query.view,
    page: pagination.page,
    pageSize: pagination.pageSize,
    ordinalOnPage,
  });
}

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
  facets: ReadonlyMap<string, SourcingReviewFacetsRow> | null = null,
): SourcingResultsView {
  return Object.freeze({
    outcome: "loaded" as const,
    companyOptions: result.companyOptions,
    pagination: result.pagination,
    rows: Object.freeze(
      result.rows.map((row) =>
        Object.freeze({
          alsoIn: row.alsoIn,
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
          band: row.band,
          checklistEvidence: row.checklistEvidence,
          displayedScore: row.displayedScore,
          scoringState: row.scoringState,
          notFullyScored: row.notFullyScored,
          review: ((facet) =>
            facet === undefined ? null : toSourcingResultsReviewRowView(facet))(
            facets?.get(row.resultId),
          ),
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
      kind: result.run.kind,
      matchCount: result.run.matchCount,
      nearMissCount: result.run.nearMissCount,
      hiddenCount: result.run.hiddenCount,
      pendingJudgementCount: result.run.pendingJudgementCount,
      requestedByName: result.run.requestedByName,
      source: result.run.source,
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
  const rawBand = single(searchParams.resultsBand);
  const rawReview = single(searchParams.resultsReview);
  const rawView = single(searchParams.resultsView);
  const band: SourcingResultsBandFilter =
    rawBand === "match" || rawBand === "near_miss" ? rawBand : "all";
  return Object.freeze({
    page: parsePage(searchParams.resultsPage),
    pageSize: rawSize === "50" ? 50 : rawSize === "100" ? 100 : 25,
    company:
      rawCompany !== null && validSourcingCompanyToken(rawCompany)
        ? rawCompany
        : null,
    // S1 (PRO-300): the database refuses a request that narrows both the
    // legacy tier and the checklist band at once, so a band already fixes
    // tier to "all" here rather than letting a stale `resultsTier` query
    // param reach the port alongside it.
    tier:
      band !== "all"
        ? "all"
        : rawTier === "1" ||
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
    band,
    review:
      rawReview === "undecided" ||
      rawReview === "approved" ||
      rawReview === "rejected"
        ? rawReview
        : "all",
    view: rawView === "cards" ? "cards" : "focus",
  });
}

/** One URL constructor preserves independent query state, removes old cursors,
 * and pins the exact loaded run on every deliberate results interaction.
 * PRO-357: `candidate` names an open row of the page being left, so a page,
 * filter or band change drops it. A caller that only canonicalizes the URL it
 * is already on passes `keepCandidate`. `step` is never a results key, so it
 * always survives. */
export function sourcingResultsHref(
  roleId: string,
  currentSearch: string,
  state: SourcingResultsPageQuery,
  pinRunId?: string,
  pinThreadId?: string,
  options?: Readonly<{ keepCandidate?: boolean }>,
): string {
  const params = new URLSearchParams(currentSearch);
  for (const key of sourcingResultsQueryKeys) {
    if (key !== "run") params.delete(key);
  }
  if (options?.keepCandidate !== true) params.delete("candidate");
  if (pinRunId !== undefined) params.set("run", pinRunId);
  // PRO-327: a pinned run belongs to one chat, so the chat is pinned with it;
  // `thread` is otherwise left exactly as the URL has it.
  if (pinThreadId !== undefined && !params.has("thread")) {
    params.set("thread", pinThreadId);
  }
  if (state.page !== 1) params.set("resultsPage", String(state.page));
  if (state.pageSize !== 25)
    params.set("resultsPageSize", String(state.pageSize));
  if (state.company !== null) params.set("resultsCompany", state.company);
  // A band and a tier are two different runs' own vocabulary (S1, PRO-300):
  // the database refuses a request that narrows both at once, so this
  // builder never emits `resultsTier` alongside a chosen band.
  if (state.band === "all" && state.tier !== "all") {
    params.set("resultsTier", state.tier);
  }
  if (state.score !== "all") params.set("resultsScore", state.score);
  if (state.band !== "all") params.set("resultsBand", state.band);
  if (state.review !== "all") params.set("resultsReview", state.review);
  if (state.view !== "focus") params.set("resultsView", state.view);
  const query = params.toString();
  return `/roles/${roleId}/sourcing${query.length === 0 ? "" : `?${query}`}`;
}

/** Only these keys determine which server result belongs to the live URL.
 * Independent review-list pagination may change without invalidating this
 * read. PRO-327: the chat is one of them, because the same run query reads a
 * different chat's results. PRO-357: `step` and `candidate` are not, because
 * neither changes the server read. */
const sourcingResultsSignatureKeys = [
  ...sourcingResultsQueryKeys,
  "thread",
] as const;

export function sourcingResultsQuerySignature(
  params:
    Readonly<Record<string, string | string[] | undefined>> | URLSearchParams,
): string {
  const values = sourcingResultsSignatureKeys.map((key) => {
    if (params instanceof URLSearchParams) return params.getAll(key);
    const value = params[key];
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
  });
  return JSON.stringify(values);
}

/** PRO-357. The one status a candidate shows beside their decision.
 * `eligibility` is run-time eligibility, not review state, so it is only
 * named when no decision, undecided-and-eligible or Also-in reading covers
 * the row. A component maps each kind to copy. */
export type SourcingCandidateStatusView =
  | Readonly<{ kind: "approved"; reasonText: string | null }>
  | Readonly<{ kind: "rejected"; reasonText: string | null }>
  | Readonly<{ kind: "undecided_eligible" }>
  | Readonly<{ kind: "also_in"; alsoIn: SourcingRunResultAlsoIn }>
  | Readonly<{
      kind: "eligibility";
      eligibility: SourcingRunResultEligibility;
    }>;

/** A stored decision beats Also-in, as the cards read today. `decision`
 * defaults to the stored one; a caller holding a fresher Server Action receipt
 * passes it instead. */
export function candidateStatus(
  row: Pick<SourcingResultsRowView, "alsoIn" | "eligibility" | "review">,
  decision: SourcingResultsDecisionView | null = row.review?.decision ?? null,
): SourcingCandidateStatusView {
  const disposition = row.review?.reviewDisposition ?? null;
  if (decision?.action === "approve" || disposition === "approved") {
    return Object.freeze({
      kind: "approved" as const,
      reasonText: decision?.action === "approve" ? decision.reasonText : null,
    });
  }
  if (decision?.action === "reject" || disposition === "rejected") {
    return Object.freeze({
      kind: "rejected" as const,
      reasonText: decision?.reasonText ?? null,
    });
  }
  // D4: a stored skip is undecided.
  if (
    (disposition === "pending" || disposition === "skipped") &&
    row.eligibility === "eligible"
  ) {
    return Object.freeze({ kind: "undecided_eligible" as const });
  }
  if (row.alsoIn !== null) {
    return Object.freeze({ kind: "also_in" as const, alsoIn: row.alsoIn });
  }
  return Object.freeze({
    kind: "eligibility" as const,
    eligibility: row.eligibility,
  });
}

/** Everything the Focus list's item draws from a row, its decision and its
 * refusal, as one string: two renders of an item with the same key look the
 * same, so the list can leave the item alone. A field the item starts to draw
 * must be added here, or an edit to it would not show. */
export function reviewCandidateItemKey(
  row: Pick<
    SourcingResultsRowView,
    | "alsoIn"
    | "band"
    | "displayedScore"
    | "eligibility"
    | "evaluatedScore"
    | "fullName"
    | "fullyScored"
    | "matchScore"
    | "resultId"
    | "review"
    | "scoringState"
    | "tier"
  >,
  decision: SourcingResultsDecisionView | null,
  refusal: Readonly<{ code: string; variant: string }> | null,
): string {
  return JSON.stringify([
    row.resultId,
    row.fullName,
    row.fullyScored,
    row.displayedScore,
    row.matchScore,
    row.evaluatedScore,
    row.tier,
    row.band,
    row.scoringState,
    row.eligibility,
    row.alsoIn,
    row.review?.reviewDisposition ?? null,
    decision === null
      ? null
      : [decision.action, decision.occurredAt, decision.reasonText],
    refusal === null ? null : [refusal.code, refusal.variant],
  ]);
}

/** PRO-370. Whether a row still awaits a decision the commands would accept: a
 * stored pending or skipped disposition with no decision. D4: a stored skip is
 * undecided. */
export function isUndecidedReviewable(
  row: Pick<SourcingResultsRowView, "review">,
): boolean {
  const review = row.review;
  return (
    review !== null &&
    review.reviewable &&
    review.decision === null &&
    (review.reviewDisposition === "pending" ||
      review.reviewDisposition === "skipped")
  );
}

/** PRO-370. Whether a row shows decision controls: a row with a stored decision
 * always shows it; otherwise the controls appear only where the commands would
 * accept them. The run's review state is null when it could not be read, and
 * then nothing is offered. */
export function decisionControlsShown(
  review: SourcingResultsReviewRunView | null,
  row: Pick<SourcingResultsRowView, "review">,
): boolean {
  return (
    review !== null &&
    row.review !== null &&
    (row.review.decision !== null || row.review.reviewable)
  );
}

/** PRO-370. The Focus view's selected candidate. `?candidate=` on this page
 * wins and is explicit; otherwise the first undecided candidate, then the
 * first row, which is only a default: it is never written to the URL and, on
 * a phone, never opens the detail pane. `notOnPage` is a named candidate this
 * page does not hold. */
export function focusSelection(
  rows: readonly Pick<SourcingResultsRowView, "resultId" | "review">[],
  candidateId: string | null,
): Readonly<{
  selectedId: string | null;
  explicit: boolean;
  notOnPage: boolean;
}> {
  if (
    candidateId !== null &&
    rows.some((row) => row.resultId === candidateId)
  ) {
    return Object.freeze({
      selectedId: candidateId,
      explicit: true,
      notOnPage: false,
    });
  }
  const fallback =
    rows.find((row) => isUndecidedReviewable(row)) ?? rows[0] ?? null;
  return Object.freeze({
    selectedId: fallback?.resultId ?? null,
    explicit: false,
    notOnPage: candidateId !== null,
  });
}

/** PRO-370. The candidate "Approve and next" moves to: the next undecided row
 * after `currentId`, wrapping to the top of the page, skipping every row
 * decided here. When the current row is no longer on the page the search starts
 * at the top. Null when nothing on the page is left to decide. */
export function nextUndecidedResultId(
  rows: readonly Pick<SourcingResultsRowView, "resultId" | "review">[],
  currentId: string | null,
  decidedIds: ReadonlySet<string>,
): string | null {
  const start = rows.findIndex((row) => row.resultId === currentId);
  for (let step = 1; step <= rows.length; step += 1) {
    const row = rows[(start + step + rows.length) % rows.length];
    if (
      row !== undefined &&
      row.resultId !== currentId &&
      !decidedIds.has(row.resultId) &&
      isUndecidedReviewable(row)
    ) {
      return row.resultId;
    }
  }
  return null;
}

/** PRO-371. The row one step above (`-1`) or below (`1`) `currentId` on the
 * page, decided or not, so the Member can look back at a decision. Null at
 * either end, where moving stops, and when `currentId` is not on the page. */
export function adjacentResultId(
  rows: readonly Pick<SourcingResultsRowView, "resultId">[],
  currentId: string | null,
  step: 1 | -1,
): string | null {
  const index = rows.findIndex((row) => row.resultId === currentId);
  if (index === -1) return null;
  return rows[index + step]?.resultId ?? null;
}

/** PRO-370. The address of the page with `candidate` set (or cleared). It goes
 * through `sourcingResultsHref` so the open candidate sits where the results
 * canonicalizer keeps it, before the `results*` keys; any other order would
 * make the canonicalizer navigate to move it. `history.replaceState` passes no
 * pins, because the URL already names the run and the chat; a link to another
 * view of the page pins them, as every deliberate results interaction does. */
export function sourcingCandidateHref(
  roleId: string,
  currentSearch: string,
  state: SourcingResultsPageQuery,
  candidateId: string | null,
  pins: Readonly<{
    runId?: string | undefined;
    threadId?: string | undefined;
  }> = {},
): string {
  const params = new URLSearchParams(currentSearch);
  if (candidateId === null) params.delete("candidate");
  else params.set("candidate", candidateId);
  return sourcingResultsHref(
    roleId,
    params.toString(),
    state,
    pins.runId,
    pins.threadId,
    { keepCandidate: true },
  );
}
