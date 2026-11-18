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
  SourcingCardFace,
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

/** PRO-370: the Review step's presentation. URL only, default Focus, nothing
 * stored. An old `resultsView=table` is read as Focus. */
export type SourcingResultsViewMode = "focus" | "cards";

export type SourcingResultsTrajectoryView =
  SourcingSignalScores["facts"]["trajectory"];
export type SourcingResultsTenureView = SourcingSignalScores["facts"]["tenure"];

/** PRO-329. A stored decision as the screen reads it: either the database's
 * own (`toSourcingResultsReviewRowView`) or the receipt an Approve or Reject
 * Server Action returned a moment ago. `reasonText` is the picked reasons, a
 * rejection's joined by "; ", or the custom reason in words; `note` rides
 * beside picked reasons. */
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

/** PRO-501. The row of another run a duplicate's decision is made on. */
export type SourcingResultsDecisionRowView = Readonly<{
  runId: string;
  resultId: string;
}>;

/** PRO-329. One row's review state, read beside the results page: the fence
 * operands the commands check, whether the row can be decided and, when not,
 * the closed reason, and the stored decision. `profile` is null unless the
 * facet read asked for profiles, which the chat's cards never do: a card reads
 * its profile when its details open. */
export type SourcingResultsReviewRowView = Readonly<{
  resultId: string;
  /** PRO-501. Null when the row is decided on itself. On a duplicate, the
   * earlier row its decision is made on, or was stored on: every other field
   * is then that row's review state, read from its own run, and `resultId`
   * stays this row's so the card keeps its own place. */
  decisionRow: SourcingResultsDecisionRowView | null;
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
    decisionRow: null,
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
            reasonText: clipDecisionText(row.decision.feedback?.sourceText),
            note: clipDecisionText(row.decision.feedback?.note),
          }),
    profile: row.profile,
    criteria: Object.freeze(
      (row.criteria ?? []).map(toSourcingResultsCriterionView),
    ),
  });
}

const decisionTextMaximum = 2_000;

/** A saved rejection's words for display. Several reasons joined, or a long
 * Role Brain item among them, can pass the 2,000 characters the cards contract
 * allows, and one over-long decision must not make the whole page unreadable.
 * Only what is shown is shortened; the stored decision is not touched. */
function clipDecisionText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  if (value.length <= decisionTextMaximum) return value;
  let clipped = "";
  for (const character of value) {
    if (clipped.length + character.length > decisionTextMaximum - 1) break;
    clipped += character;
  }
  return `${clipped}…`;
}

/** PRO-501. A duplicate row's review state, read from the earlier row its
 * decision is made on. The commands are sent there, so the earlier run's
 * fences decide whether the controls show. */
export function toDuplicateReviewRowView(
  resultId: string,
  decisionRow: SourcingResultsDecisionRowView,
  facet: SourcingReviewFacetsRow,
): SourcingResultsReviewRowView {
  return Object.freeze({
    ...toSourcingResultsReviewRowView(facet),
    resultId,
    decisionRow: Object.freeze({
      runId: decisionRow.runId,
      resultId: decisionRow.resultId,
    }),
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
  /** PRO-505. Where the person is, from the saved profile; null when the face
   * read did not name the row or the profile has none. */
  location: string | null;
  matchRank: number;
  matchScore: number | null;
  /** PRO-505. The profile photo, an https URL, from the saved profile; null
   * when the face read did not name the row or the profile has none. */
  photoUrl: string | null;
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

/** PRO-344. Where a row sat when the Member decided it, stored beside the
 * decision. A card in a chat turn is `chat` (decision context version 3): the
 * turn it hung on, its 1-based place among the cards of that component, how
 * many cards the component showed, its band and the strategy version the run
 * was pinned to. A card with no turn to name (a run written before the Exa
 * chat, or one that stored no status turn) is `page` (version 2): the filters,
 * page and presentation that rebuild the list it was shown in, and its place
 * on that page. `page` and `pageSize` are the page the server actually served,
 * not the URL as typed. */
export type SourcingResultsDecisionPresentation =
  | Readonly<{
      kind: "page";
      band: SourcingResultsBandFilter;
      review: SourcingResultsReviewFilter;
      tier: SourcingResultsTierFilter;
      score: SourcingResultsScoreFilter;
      company: string | null;
      view: SourcingResultsViewMode;
      page: number;
      pageSize: SourcingResultsPageSize;
      ordinalOnPage: number;
    }>
  | Readonly<{
      kind: "chat";
      turnId: string;
      cardOrdinal: number;
      cardsShown: number;
      band: "match" | "near_miss";
      promptVersionId: string;
    }>
  | Readonly<{
      /** PRO-587. A row in the chat's pack side panel (decision context
       * version 5): the chat, the agent turn and the tool call whose card
       * opened the panel, the row's place in the tab's list, and the strategy
       * version the run was pinned to. */
      kind: "pack_panel";
      conversationId: string;
      toolCallId: string;
      turnId: string;
      cardOrdinal: number;
      cardsShown: number;
      band: "match" | "near_miss";
      promptVersionId: string;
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
  facets: ReadonlyMap<string, SourcingReviewFacetsRow> | null = null,
  faces: ReadonlyMap<string, SourcingCardFace> | null = null,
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
          location: faces?.get(row.resultId)?.location ?? null,
          matchRank: row.matchRank,
          matchScore: row.matchScore,
          photoUrl: faces?.get(row.resultId)?.photoUrl ?? null,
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
