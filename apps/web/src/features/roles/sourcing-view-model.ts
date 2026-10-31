import {
  describeSourcingSearchChips,
  type SourcingChatTurnSnapshot,
  type SourcingRunFindMoreSnapshot,
  type SourcingRunSummarySnapshot,
  type SourcingSearchChip,
  type SourcingSearchChipFormat,
  type SourcingStrategyVersionSource,
  type SourcingWorkspaceSnapshot,
} from "@provena/application";
import {
  forEachSourcingChecklistPredicate,
  isSourcingChecklistSpec,
  isSourcingCrustSearchSpec,
  sourcingChecklistAllowanceUnit,
  sourcingChecklistDefaultAllowance,
  sourcingFilterDisplayGroups,
  sourcingSearchCriterionKey,
  type SourcingChatQuestion,
  type SourcingChatResolvedAnswer,
  type SourcingChatTurnEstimate,
  type SourcingChecklistCompanyClassPredicate,
  type SourcingChecklistRequirementOrigin,
  type SourcingChecklistRule,
  type SourcingChecklistSpec,
  type SourcingFieldKey,
  type SourcingFilterDisplayGroup,
  type SourcingFilterMode,
  type SourcingSearchSpec,
  type SourcingSearchCriterion,
  type SourcingSearchSignal,
  type SourcingSearchSort,
  type SourcingStrategyAnalysisChange,
  type SourcingStrategyAnalysisFacts,
  type SourcingStrategyAnalysisVerdict,
} from "@provena/contracts";

/**
 * Server-computed view model for the Sourcing tab. Chips are grouped and
 * ordered here so the client component renders plain data -- the field
 * catalog and the compiler stay out of the client bundle, and `en.json` owns
 * every word the Member reads.
 */

export type SourcingChipView = Readonly<{
  displayGroup: SourcingFilterDisplayGroup;
  /** S4 (PRO-304), T5 (PRO-312), PRO-460. True only for
   * `deriveSafeNarrowing`'s own chips (`current_role_tenure_months`,
   * `years_of_experience` and the three company keys); they have no remove
   * control and render a "Safe narrowing" badge instead of an origin one. */
  derived: boolean;
  field: SourcingFieldKey;
  format: SourcingSearchChipFormat;
  key: string;
  max: number | null;
  min: number | null;
  mode: SourcingFilterMode;
  /** S4 (PRO-304). Null for a legacy spec's chip, or a checklist chip that
   * carries no stamped origin. */
  origin: SourcingChecklistRequirementOrigin | null;
  radiusKm: number | null;
  value: string | null;
}>;

export type SourcingFilterGroupView = Readonly<{
  chips: readonly SourcingChipView[];
  group: SourcingFilterDisplayGroup;
}>;

/** F7 (PRO-257) added parameter slots (`values`, `companyIds`, `min`,
 * `max`) to a signal criterion. `needsDetails` is true only for a
 * parameterized signal (`company_set`, `title_match`, `school_set`,
 * `experience_fit`) carrying none of them -- valid to store, but the scorer
 * reads it as not-yet-scorable, and the Ranking tab says so rather than
 * pretending it already ranks anything. */
export type SourcingRankingCriterionView = Readonly<{
  companyIds: readonly number[] | null;
  key: string;
  kind: "judgement" | "signal";
  max: number | null;
  min: number | null;
  needsDetails: boolean;
  signal: SourcingSearchSignal | null;
  text: string | null;
  values: readonly string[] | null;
  weight: "high" | "low" | "medium";
}>;

const parameterizedSignals = new Set<SourcingSearchSignal>([
  "company_set",
  "title_match",
  "school_set",
  "experience_fit",
]);

function needsRankingDetails(criterion: SourcingSearchCriterion): boolean {
  if (criterion.kind !== "signal" || criterion.signal === null) return false;
  if (!parameterizedSignals.has(criterion.signal)) return false;
  return (
    (criterion.values === null || criterion.values.length === 0) &&
    (criterion.companyIds === null || criterion.companyIds.length === 0) &&
    criterion.min === null &&
    criterion.max === null
  );
}

/** S1 (PRO-300). One checklist requirement, server-rendered for the
 * Checklist card: `rule` is passed through as-is (already plain, JSON-safe
 * data closed by `sourcingChecklistRuleSchema`) so the client component can
 * render its own localized text through `t()`, mirroring how `chipLabel`
 * renders a legacy filter chip from plain field/value data rather than a
 * pre-rendered string. The allowance is resolved with
 * `sourcingChecklistDefaultAllowance` filled in, so the component never
 * needs to know a requirement's own stored-vs-default distinction. */
export type SourcingChecklistRequirementView = Readonly<{
  allowanceMaxMonths: number | null;
  allowanceMinMonths: number | null;
  /** S3 (PRO-302): what the allowance numbers mean -- every existing
   * predicate tolerates months, an `employer_definition` requirement
   * tolerates growth percentage points. S6 (PRO-305): a judgement
   * requirement's allowance is fixed at {min:null,max:null} ("none").
   * PRO-308: years of experience, estimated age and years since graduation
   * tolerate "years" (the `allowance...Months` field names predate it), and
   * an inferred-gender requirement has no allowance ("none"). */
  allowanceUnit: "months" | "none" | "points" | "years";
  id: string;
  label: string;
  origin: SourcingChecklistRequirementOrigin;
  rule: SourcingChecklistRule;
}>;

export function toSourcingChecklistView(
  spec: SourcingChecklistSpec,
): readonly SourcingChecklistRequirementView[] {
  return Object.freeze(
    spec.requirements.map((requirement) => {
      const defaults = sourcingChecklistDefaultAllowance(requirement.rule);
      return Object.freeze({
        allowanceMaxMonths: requirement.allowance.max ?? defaults.max,
        allowanceMinMonths: requirement.allowance.min ?? defaults.min,
        allowanceUnit: sourcingChecklistAllowanceUnit(requirement.rule),
        id: requirement.id,
        label: requirement.label,
        origin: requirement.origin,
        rule: requirement.rule,
      });
    }),
  );
}

/** S3 (PRO-302): one editable company-fact definition, plus how many current
 * requirements reference it (the Checklist card's "used by N requirements"
 * line) -- computed here, server-side, rather than asking the client
 * component to walk the rule tree itself. */
export type SourcingChecklistDefinitionView = Readonly<{
  id: string;
  name: string;
  predicate: SourcingChecklistCompanyClassPredicate;
  usedByCount: number;
}>;

export function toSourcingChecklistDefinitionsView(
  spec: SourcingChecklistSpec,
): readonly SourcingChecklistDefinitionView[] {
  const usageCounts = new Map<string, number>();
  for (const requirement of spec.requirements) {
    forEachSourcingChecklistPredicate(requirement.rule, (predicate) => {
      if (predicate.kind !== "employer_definition") return;
      usageCounts.set(
        predicate.definitionId,
        (usageCounts.get(predicate.definitionId) ?? 0) + 1,
      );
    });
  }
  return Object.freeze(
    spec.definitions.map((definition) =>
      Object.freeze({
        id: definition.id,
        name: definition.name,
        predicate: definition.predicate,
        usedByCount: usageCounts.get(definition.id) ?? 0,
      }),
    ),
  );
}

export type SourcingVersionMetaView = Readonly<{
  createdAt: string;
  createdByName: string | null;
  source: SourcingStrategyVersionSource;
  versionNumber: number;
}>;

/**
 * F5. A pointer at an exact version, mirroring `CampaignClientReviewView`: a
 * later save or chat turn withdraws approval by arithmetic, so `stale` is
 * decided by comparing two pointers rather than reacting to an edit.
 */
export type SourcingApprovalView =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "not_approved" }>
  | Readonly<{ at: string; byName: string | null; kind: "approved" }>
  | Readonly<{ approvedVersionNumber: number; kind: "stale" }>;

/** Why the Approve control is disabled; empty and unapproved fail closed. */
export type SourcingApprovalBlockedReason =
  "brain_not_approved" | "empty_strategy";

/** PRO-467. Why Analyze is disabled, apart from `archived` and
 * `thread_archived`, which the footer combines in. The reasons are the
 * request door's own refusals, so a disabled button and a refused request
 * agree. */
export type SourcingAnalyzeBlockedReason =
  "brain_not_approved" | "empty_strategy" | "not_checklist" | "turn_active";

/**
 * PRO-467. One line of the change box on a suggestion card: what the change
 * adds, excludes or removes. The word the line starts with is `label`, so the
 * card never encodes the direction by colour alone. `text` is plain data: a
 * requirement or preference label, or a pool row's values; the component
 * names the subject from its closed vocabulary through `en.json`.
 */
export type SourcingAnalysisChangeLineView = Readonly<{
  /** The pool field's catalog key for a `pool` line, else null. */
  field: SourcingFieldKey | null;
  /** True when an AI reads each profile to judge it. */
  judged: boolean;
  label: "add" | "exclude" | "remove";
  /** The pool row's mode for a `pool` line, else null. */
  mode: SourcingFilterMode | null;
  /** The closed signal of a signal preference, else null. */
  signal: SourcingSearchSignal | null;
  subject: "definition" | "pool" | "preference" | "requirement";
  text: string;
}>;

export type SourcingAnalysisSuggestionView = Readonly<{
  appliedVersionNumber: number | null;
  changeLines: readonly SourcingAnalysisChangeLineView[];
  id: string;
  impact: "narrows" | "order_only" | "widens";
  kind:
    | "add_preference"
    | "add_requirement"
    | "change_pool_filter"
    | "remove_preference"
    | "remove_requirement";
  ordinal: number;
  status: "applied" | "dismissed" | "pending";
  title: string;
  why: string;
}>;

/**
 * PRO-467. The chat's newest analysis, shown in the analysis dialog and
 * summarised beside the Analyze button. It is not conversation: nothing about
 * it reaches the chat transcript.
 *
 * `isCurrent` says the analysis still describes the checklist the Member is
 * looking at: it was made of the current version, or the current version is
 * one of its own applied suggestions. A current analysis reopens in the dialog
 * instead of being run again; an outdated one is replaced by a new analysis.
 */
export type SourcingAnalysisView = Readonly<{
  appliedCount: number;
  /** The number of the version that was analyzed. */
  baseVersionNumber: number | null;
  errorCode: string | null;
  facts: SourcingStrategyAnalysisFacts | null;
  isCurrent: boolean;
  /** The running turn's progress label; the dialog shows its three steps. */
  progressLabel: string;
  status: "failed" | "ready" | "running";
  suggestions: readonly SourcingAnalysisSuggestionView[];
  summary: string | null;
  turnId: string;
  verdict: SourcingStrategyAnalysisVerdict | null;
}>;

/** Why Undo is disabled: a search is running against this Role's strategy. */
export type SourcingUndoBlockedReason = "run_active";

/** Why the Run button itself is disabled, apart from `archived` -- which the
 * component combines in, mirroring `SourcingControlBlockedReason`.
 * PRO-327: `other_thread_run_active` is the Role's one search running in a
 * different chat; Run and Find N more here are blocked, chatting is not. */
export type SourcingRunBlockedReason =
  "not_approved" | "other_thread_run_active" | "run_active";

/** PRO-327. Why New chat is disabled: the Role already has ten open chats. */
export type SourcingThreadsBlockedReason = "limit_reached";

/** PRO-327. One chat of the Role as the chat selector lists it. */
export type SourcingThreadView = Readonly<{
  approved: boolean;
  archivedAt: string | null;
  archivedByName: string | null;
  hasActiveTurn: boolean;
  id: string;
  lastActivityAt: string;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  lockVersion: string;
  threadNumber: number;
  /** Null until the first message names the chat; the selector reads "New chat". */
  title: string | null;
}>;

/** PRO-327. The Role's one active search and the chat that owns it. */
export type SourcingActiveRunView = Readonly<{
  /** Whether the chat being viewed owns the search. */
  ownedByViewedThread: boolean;
  runId: string;
  runNumber: number;
  status: SourcingRunSummarySnapshot["status"];
  strategyId: string;
  threadNumber: number;
  threadTitle: string | null;
}>;

/** The most open chats a Role keeps (D7); archived ones do not count. */
export const maximumOpenSourcingThreads = 10;

/** F6. The Role's newest `crust_search` run, of any status. */
export type SourcingRunSummaryView = Readonly<{
  batchSize: number;
  completedAt: string | null;
  createdAt: string;
  failureCode: string | null;
  id: string;
  netNewCount: number;
  returnedCount: number;
  runNumber: number;
  status: SourcingRunSummarySnapshot["status"];
  /** S2 (PRO-301): a checklist scan's own progress; null/empty for a legacy run. */
  requestedMatchCount: number | null;
  scannedCount: number | null;
  matchCount: number | null;
  nearMissCount: number | null;
  hiddenCount: number | null;
  /** S6 (PRO-305, D16): code survivors still awaiting the AI judge; the
   * provisional match counts can still drop while this is above zero. */
  pendingJudgementCount: number;
  poolTotalCount: number | null;
  creditsUsedMilli: number | null;
  companyCreditsUsedMilli: number;
  creditCapMilli: number | null;
  creditsKnown: boolean;
  stopReason: SourcingRunSummarySnapshot["stopReason"];
  pageCount: number;
  strategyVersionId: string;
  /** Matched against the current version's own requirement ids; empty when
   * the run's pinned strategyVersionId no longer equals the current one, or
   * when no page has scanned yet. */
  requirementPassCounts: readonly Readonly<{
    id: string;
    passedCount: number;
  }>[];
  /** S5a (PRO-303). `null` for a run with no parent -- its own lineage root. */
  lineageKind: SourcingRunSummarySnapshot["lineageKind"];
  parentRunId: string | null;
  /** The UTC date this run's (or, for a continuation/rescore, its lineage's)
   * pool was compiled for. */
  lineageScanPoolAsOfDate: string | null;
  /** The exact version this run's pool was compiled against. */
  lineageScanVersionId: string;
  /** Lineage-wide totals counted from this run's own result bands, which
   * already include every carried row. */
  resultMatchCount: number;
  resultNearMissCount: number;
  /** Rescore-only: how many of the lineage's carried rows this rescore did,
   * and did not, re-evaluate. Null for a scan or continuation run. */
  recheckedCount: number | null;
  notRecheckedCount: number | null;
  /** A best-effort hint for the Find N more control's own enablement; the
   * request door's own checks are authoritative, in particular for
   * `pool_changed`. */
  findMore: SourcingRunFindMoreSnapshot;
}>;

/** F9 (PRO-259). One sample profile in a kept preview -- display-only,
 * never crossed to the model. */
export type SourcingChatPreviewSampleView = Readonly<{
  currentCompanyName: string | null;
  currentTitle: string | null;
  fullName: string;
  linkedinUrl: string | null;
}>;

/** F9 (PRO-259). The last successful preview whose compiled filters still
 * matched this turn's final saved spec; null otherwise. */
export type SourcingChatPreviewView = Readonly<{
  matchCount: number | null;
  matchCountRelation: string | null;
  samples: readonly SourcingChatPreviewSampleView[];
}>;

/** F12 (PRO-262). One page this turn's hosted `web_search` rounds consulted. */
export type SourcingChatWebSourceView = Readonly<{
  title: string | null;
  url: string;
}>;

/** S4 (PRO-304). One option of a bundled clarifying question. */
export type SourcingChatQuestionOptionView = Readonly<{
  id: string;
  label: string;
}>;

/** S4 (PRO-304). One bundled clarifying question this turn's agent asked
 * instead of guessing. */
export type SourcingChatQuestionView = Readonly<{
  defaultOptionId: string;
  id: string;
  options: readonly SourcingChatQuestionOptionView[];
  prompt: string;
}>;

/** S4 (PRO-304). A Member's resolved answer to one bundled question, once
 * the server has looked up its stored prompt and chosen label text. */
export type SourcingChatAnswerView = Readonly<{
  /** The chosen option's label, or the words the Member typed. */
  label: string;
  /** Null for a free-text answer. */
  optionId: string | null;
  prompt: string;
  questionId: string;
}>;

/** S4 (PRO-304). How much of an `employer_definition`/`employer_growth`
 * estimate's company-facts need this estimate actually fetched, trimmed to
 * its fixed credit ceiling. */
export type SourcingChatEstimateCompanyFactsView = Readonly<{
  cached: number;
  fetched: number;
  needed: number;
  unfetched: number;
}>;

/** S4 (PRO-304). The estimate's own projection of a full scan's page count
 * and credit spend for a requested match count, from the sample's own rate.
 * Null exactly when the sample found zero matches. */
export type SourcingChatEstimateProjectionView = Readonly<{
  creditsMilli: number;
  exceedsPageCap: boolean;
  pages: number;
  requestedMatchCount: number;
}>;

/** S4 (PRO-304). One `estimate_checklist` sample's result: an honest
 * Match/Near-miss rate and pool size from a paid 100-person sample, before
 * anyone spends credits on a full scan. */
export type SourcingChatEstimateView = Readonly<{
  companyCreditsMilli: number;
  companyFacts: SourcingChatEstimateCompanyFactsView;
  matchCount: number;
  nearMissCount: number;
  peopleCreditsMilli: number;
  projection: SourcingChatEstimateProjectionView | null;
  requirementPassCounts: readonly Readonly<{
    id: string;
    passedCount: number;
  }>[];
  sampleSize: number;
  scannedCount: number;
  totalCount: number | null;
  totalCountRelation: string | null;
}>;

/** One message and, once answered, the agent's reply. */
export type SourcingChatTurnView = Readonly<{
  agentReply: string | null;
  /** S4 (PRO-304). This turn's own resolved answers to an earlier bundle, or
   * null for an ordinary message or a first message that asked its own
   * bundle. */
  answers: readonly SourcingChatAnswerView[] | null;
  /** At most eight; empty until the agent has answered. */
  assumptions: readonly string[];
  createdAt: string;
  /** S4 (PRO-304). Non-null only when this turn's last successful
   * `estimate_checklist` call's compiled filters still matched the final
   * saved spec's own. */
  estimate: SourcingChatEstimateView | null;
  errorCode: string | null;
  id: string;
  /** Pending or processing: the composer stays closed until this settles. */
  isActive: boolean;
  /** PRO-467. An `analysis` turn assesses the strategy and changes nothing;
   * its stored `memberMessage` is a fixed sentence the chat never shows. */
  kind: SourcingChatTurnSnapshot["kind"];
  memberMessage: string;
  /** F9 (PRO-259). Non-null only when a preview_people call this turn was
   * kept -- its compiled filters matched the final saved spec's own. */
  preview: SourcingChatPreviewView | null;
  /** The looking_up label's bounded query-name detail; null otherwise. */
  progressDetail: string | null;
  progressLabel: string;
  /** S4 (PRO-304). The bundle this turn itself asked instead of guessing, or
   * null. */
  questions: readonly SourcingChatQuestionView[] | null;
  status: SourcingChatTurnSnapshot["status"];
  /** F12 (PRO-262). Every page this turn's hosted `web_search` rounds
   * consulted; empty when no search ran. */
  webSources: readonly SourcingChatWebSourceView[];
}>;

export type SourcingWorkspaceView = Readonly<{
  /** PRO-327. The Role's one active search wherever it lives; null when none. */
  activeRun: SourcingActiveRunView | null;
  approval: SourcingApprovalView;
  /** PRO-467. The newest analysis in this chat; null when it has none. */
  analysis: SourcingAnalysisView | null;
  /** PRO-467. Null when Analyze is enabled (the footer adds the archived
   * reasons). A running analysis does not block it: pressing Analyze then
   * reopens the dialog. */
  analyzeBlockedReason: SourcingAnalyzeBlockedReason | null;
  /** Null when the current version, if any, may be approved as is. */
  approveBlockedReason: SourcingApprovalBlockedReason | null;
  brainApproved: boolean;
  /** S1 (PRO-300): each current-version requirement, empty for a legacy
   * spec or when there is no strategy yet. */
  checklistRequirements: readonly SourcingChecklistRequirementView[];
  /** S3 (PRO-302): the current version's editable company-fact definitions;
   * empty for a legacy spec or when there is no strategy yet. */
  checklistDefinitions: readonly SourcingChecklistDefinitionView[];
  currentVersionId: string | null;
  filterGroups: readonly SourcingFilterGroupView[];
  hasStrategy: boolean;
  /** S1 (PRO-300): true when the current version is a checklist spec --
   * `sourcing-screen.tsx` renders `SourcingChecklist` instead of
   * `SourcingStrategy` when this is true. */
  isChecklist: boolean;
  /** True while any turn is pending or processing: the composer stays closed. */
  hasActiveTurn: boolean;
  /** S4 (PRO-304). The newest estimate a turn on the current version produced
   * or reused; null until any turn on the current version has estimated. The
   * action footer re-projects it for whatever "Matches to find" count the CPL
   * actually chooses through `projectSourcingChecklistScan`. */
  latestEstimate: SourcingChatEstimateView | null;
  /** Null until a `crust_search` run has ever been requested for this Role. */
  latestRun: SourcingRunSummaryView | null;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  lockVersion: string | null;
  ranking: readonly SourcingRankingCriterionView[];
  roleId: string;
  /** Whether a search is currently running against this Role's strategy. */
  runActive: boolean;
  /** Null when Run is enabled. */
  runBlockedReason: SourcingRunBlockedReason | null;
  sort: SourcingSearchSort;
  turns: readonly SourcingChatTurnView[];
  /** PRO-327. The chat this view is scoped to; null when the Role has none. */
  threadId: string | null;
  /** True when the viewed chat is archived: read-only, with Restore. */
  threadArchived: boolean;
  threadLockVersion: string | null;
  /** True when the URL named a chat that is not this Role's, so the default
   * chat is shown with a notice instead. */
  threadNotFound: boolean;
  threadNumber: number | null;
  threadTitle: string | null;
  /** PRO-327. Every open and archived chat of the Role, by number. */
  threads: readonly SourcingThreadView[];
  /** Null while another chat may still be opened. */
  threadsBlockedReason: SourcingThreadsBlockedReason | null;
  /** The most open chats a Role keeps; archived ones do not count. */
  threadLimit: number;
  /** PRO-327. Another open chat whose strategy is approved, offered when the
   * viewed one is not: activating the Role follows an approved strategy. */
  otherApprovedThread: Readonly<{
    id: string;
    threadNumber: number;
    title: string | null;
  }> | null;
  /** Null when there is nothing running in this chat to undo an approval
   * against. Another chat's search does not block it. */
  undoBlockedReason: SourcingUndoBlockedReason | null;
  versionMeta: SourcingVersionMetaView | null;
}>;

function toRunSummaryView(
  run: SourcingRunSummarySnapshot | null,
): SourcingRunSummaryView | null {
  if (run === null) return null;
  return Object.freeze({
    batchSize: run.batchSize,
    completedAt: run.completedAt?.toISOString() ?? null,
    createdAt: run.createdAt.toISOString(),
    companyCreditsUsedMilli: run.companyCreditsUsedMilli,
    creditCapMilli: run.creditCapMilli,
    creditsKnown: run.creditsKnown,
    creditsUsedMilli: run.creditsUsedMilli,
    failureCode: run.failureCode,
    findMore: run.findMore,
    hiddenCount: run.hiddenCount,
    id: run.id,
    lineageKind: run.lineageKind,
    lineageScanPoolAsOfDate: run.lineageScanPoolAsOfDate,
    lineageScanVersionId: run.lineageScanVersionId,
    matchCount: run.matchCount,
    nearMissCount: run.nearMissCount,
    netNewCount: run.netNewCount,
    notRecheckedCount: run.notRecheckedCount,
    pageCount: run.pageCount,
    parentRunId: run.parentRunId,
    pendingJudgementCount: run.pendingJudgementCount,
    poolTotalCount: run.poolTotalCount,
    recheckedCount: run.recheckedCount,
    requestedMatchCount: run.requestedMatchCount,
    requirementPassCounts: run.requirementPassCounts,
    resultMatchCount: run.resultMatchCount,
    resultNearMissCount: run.resultNearMissCount,
    returnedCount: run.returnedCount,
    runNumber: run.runNumber,
    scannedCount: run.scannedCount,
    status: run.status,
    stopReason: run.stopReason,
    strategyVersionId: run.strategyVersionId,
  });
}

function toChipView(chip: SourcingSearchChip): SourcingChipView {
  return Object.freeze({
    displayGroup: chip.displayGroup,
    derived: chip.derived,
    field: chip.field,
    format: chip.format,
    key: chip.key,
    max: chip.max,
    min: chip.min,
    mode: chip.mode,
    origin: chip.origin,
    radiusKm: chip.radiusKm,
    value: chip.value,
  });
}

function toFilterGroups(
  chips: readonly SourcingSearchChip[],
): readonly SourcingFilterGroupView[] {
  return Object.freeze(
    sourcingFilterDisplayGroups
      .map((group) =>
        Object.freeze({
          chips: Object.freeze(
            chips.filter((chip) => chip.displayGroup === group).map(toChipView),
          ),
          group,
        }),
      )
      .filter((entry) => entry.chips.length > 0),
  );
}

const activeTurnStatuses = Object.freeze(["pending", "processing"] as const);

function toPreviewView(
  preview: SourcingChatTurnSnapshot["preview"],
): SourcingChatPreviewView | null {
  if (preview === null) return null;
  return Object.freeze({
    matchCount: preview.matchCount,
    matchCountRelation: preview.matchCountRelation,
    samples: Object.freeze(
      preview.samples.map((sample) =>
        Object.freeze({
          currentCompanyName: sample.currentCompanyName,
          currentTitle: sample.currentTitle,
          fullName: sample.fullName,
          linkedinUrl: sample.linkedinUrl,
        }),
      ),
    ),
  });
}

/** S4 (PRO-304). Mirrors `toPreviewView`'s null-through shape. */
function toEstimateView(
  estimate: SourcingChatTurnEstimate | null,
): SourcingChatEstimateView | null {
  if (estimate === null) return null;
  return Object.freeze({
    companyCreditsMilli: estimate.companyCreditsMilli,
    companyFacts: Object.freeze({
      cached: estimate.companyFacts.cached,
      fetched: estimate.companyFacts.fetched,
      needed: estimate.companyFacts.needed,
      unfetched: estimate.companyFacts.unfetched,
    }),
    matchCount: estimate.matchCount,
    nearMissCount: estimate.nearMissCount,
    peopleCreditsMilli: estimate.peopleCreditsMilli,
    projection:
      estimate.projection === null
        ? null
        : Object.freeze({
            creditsMilli: estimate.projection.creditsMilli,
            exceedsPageCap: estimate.projection.exceedsPageCap,
            pages: estimate.projection.pages,
            requestedMatchCount: estimate.projection.requestedMatchCount,
          }),
    requirementPassCounts: Object.freeze(
      estimate.requirementPassCounts.map((entry) =>
        Object.freeze({ ...entry }),
      ),
    ),
    sampleSize: estimate.sampleSize,
    scannedCount: estimate.scannedCount,
    totalCount: estimate.totalCount,
    totalCountRelation: estimate.totalCountRelation,
  });
}

function toQuestionsView(
  questions: readonly SourcingChatQuestion[] | null,
): readonly SourcingChatQuestionView[] | null {
  if (questions === null) return null;
  return Object.freeze(
    questions.map((question) =>
      Object.freeze({
        defaultOptionId: question.defaultOptionId,
        id: question.id,
        options: Object.freeze(
          question.options.map((option) =>
            Object.freeze({ id: option.id, label: option.label }),
          ),
        ),
        prompt: question.prompt,
      }),
    ),
  );
}

function toAnswersView(
  answers: readonly SourcingChatResolvedAnswer[] | null,
): readonly SourcingChatAnswerView[] | null {
  if (answers === null) return null;
  return Object.freeze(
    answers.map((answer) =>
      Object.freeze({
        label: answer.label ?? answer.text ?? "",
        optionId: answer.optionId,
        prompt: answer.prompt,
        questionId: answer.questionId,
      }),
    ),
  );
}

function toTurnView(turn: SourcingChatTurnSnapshot): SourcingChatTurnView {
  const isActive = (activeTurnStatuses as readonly string[]).includes(
    turn.status,
  );
  return Object.freeze({
    agentReply: turn.agentReply,
    answers: toAnswersView(turn.answers),
    assumptions: turn.assumptions,
    createdAt: turn.createdAt.toISOString(),
    estimate: toEstimateView(turn.estimate),
    errorCode: turn.errorCode,
    id: turn.id,
    isActive,
    kind: turn.kind,
    memberMessage: turn.memberMessage,
    preview: toPreviewView(turn.preview),
    progressDetail: turn.progressDetail,
    progressLabel: turn.progressLabel,
    questions: toQuestionsView(turn.questions),
    status: turn.status,
    webSources: Object.freeze(
      turn.webSources.map((source) =>
        Object.freeze({ title: source.title, url: source.url }),
      ),
    ),
  });
}

/**
 * Decided by comparing two pointers and nothing else, mirroring
 * `toClientReview`: a save or a completed chat turn appends a version, the
 * pointers stop matching, and this reads `stale` without anything having
 * cleared a flag.
 */
function toApprovalView(
  snapshot: SourcingWorkspaceSnapshot,
): SourcingApprovalView {
  if (snapshot.currentVersion === null) {
    return Object.freeze({ kind: "unavailable" });
  }
  if (snapshot.approval === null) {
    return Object.freeze({ kind: "not_approved" });
  }
  if (snapshot.approval.versionId === snapshot.currentVersionId) {
    return Object.freeze({
      at: snapshot.approval.approvedAt.toISOString(),
      byName: snapshot.approval.approvedByName,
      kind: "approved",
    });
  }
  return Object.freeze({
    approvedVersionNumber: snapshot.approval.versionNumber,
    kind: "stale",
  });
}

function describeAnalysisChange(
  kind: SourcingAnalysisSuggestionView["kind"],
  change: SourcingStrategyAnalysisChange,
  spec: SourcingChecklistSpec | null,
): readonly SourcingAnalysisChangeLineView[] {
  const line = (
    fields: Pick<SourcingAnalysisChangeLineView, "label" | "subject" | "text"> &
      Partial<SourcingAnalysisChangeLineView>,
  ): SourcingAnalysisChangeLineView =>
    Object.freeze({
      field: null,
      judged: false,
      mode: null,
      signal: null,
      ...fields,
    });
  switch (kind) {
    case "add_requirement": {
      const requirement = change.requirement;
      return Object.freeze([
        ...(requirement === null
          ? []
          : [
              line({
                judged: requirement.rule.kind === "judgement",
                label: "add",
                subject: "requirement",
                text: requirement.label,
              }),
            ]),
        ...(change.definition === null
          ? []
          : [
              line({
                label: "add",
                subject: "definition",
                text: change.definition.name,
              }),
            ]),
      ]);
    }
    case "remove_requirement": {
      const id = change.removeRequirementId;
      const label =
        spec?.requirements.find((requirement) => requirement.id === id)
          ?.label ?? id;
      return Object.freeze(
        label === null
          ? []
          : [line({ label: "remove", subject: "requirement", text: label })],
      );
    }
    case "change_pool_filter": {
      const field = change.filterField;
      const mode = change.filterMode;
      if (field === null || mode === null) return Object.freeze([]);
      return Object.freeze([
        ...(change.addValues === null
          ? []
          : [
              line({
                field,
                label: mode === "exclude" ? "exclude" : "add",
                mode,
                subject: "pool",
                text: change.addValues.join(", "),
              }),
            ]),
        ...(change.removeValues === null
          ? []
          : [
              line({
                field,
                label: "remove",
                mode,
                subject: "pool",
                text: change.removeValues.join(", "),
              }),
            ]),
      ]);
    }
    case "add_preference": {
      const preference = change.preference;
      return Object.freeze(
        preference === null
          ? []
          : [
              line({
                judged: preference.kind === "judgement",
                label: "add",
                signal: preference.signal,
                subject: "preference",
                text: preference.text ?? "",
              }),
            ],
      );
    }
    case "remove_preference":
      return Object.freeze([
        line({
          label: "remove",
          signal: change.removePreferenceSignal,
          subject: "preference",
          text: change.removePreferenceText ?? "",
          judged: change.removePreferenceText !== null,
        }),
      ]);
  }
}

function toAnalysisView(
  snapshot: SourcingWorkspaceSnapshot,
  spec: SourcingSearchSpec | null,
): SourcingAnalysisView | null {
  const turn = snapshot.turns.findLast((entry) => entry.kind === "analysis");
  if (turn === undefined) return null;
  const record = turn.analysis;
  const suggestions = Object.freeze(
    (record?.suggestions ?? []).map((suggestion) =>
      Object.freeze({
        appliedVersionNumber: suggestion.appliedVersionNumber,
        changeLines: describeAnalysisChange(
          suggestion.kind,
          suggestion.change,
          spec !== null && isSourcingChecklistSpec(spec) ? spec : null,
        ),
        id: suggestion.id,
        impact: suggestion.impact,
        kind: suggestion.kind,
        ordinal: suggestion.ordinal,
        status: suggestion.status,
        title: suggestion.title,
        why: suggestion.why,
      }),
    ),
  );
  const appliedVersionIds = new Set(
    (record?.suggestions ?? []).flatMap((suggestion) =>
      suggestion.appliedVersionId === null ? [] : [suggestion.appliedVersionId],
    ),
  );
  const currentVersionId = snapshot.currentVersionId;
  const isCurrent =
    currentVersionId !== null &&
    (turn.baseVersionId === currentVersionId ||
      appliedVersionIds.has(currentVersionId));
  const status =
    turn.status === "pending" || turn.status === "processing"
      ? ("running" as const)
      : turn.status === "succeeded" && record !== null
        ? ("ready" as const)
        : ("failed" as const);
  return Object.freeze({
    appliedCount: suggestions.filter(
      (suggestion) => suggestion.status === "applied",
    ).length,
    baseVersionNumber: turn.baseVersionNumber,
    errorCode: status === "failed" ? turn.errorCode : null,
    facts: record?.facts ?? null,
    isCurrent,
    progressLabel: turn.progressLabel,
    status,
    suggestions,
    summary: record?.summary ?? null,
    turnId: turn.id,
    verdict: record?.verdict ?? null,
  });
}

function toThreadView(
  thread: SourcingWorkspaceSnapshot["threads"][number],
): SourcingThreadView {
  return Object.freeze({
    approved: thread.approved,
    archivedAt: thread.archivedAt?.toISOString() ?? null,
    archivedByName: thread.archivedByName,
    hasActiveTurn: thread.hasActiveTurn,
    id: thread.id,
    lastActivityAt: thread.lastActivityAt.toISOString(),
    lockVersion: thread.lockVersion.toString(),
    threadNumber: thread.threadNumber,
    title: thread.title,
  });
}

export function toSourcingWorkspaceView(
  snapshot: SourcingWorkspaceSnapshot,
  roleId: string,
  options: Readonly<{ threadNotFound?: boolean }> = {},
): SourcingWorkspaceView {
  const storedSpec = snapshot.currentVersion?.spec ?? null;
  // A checklist v2 spec has a query plan instead of pool filters, chips and a
  // sort, none of which this view shows.
  const spec =
    storedSpec !== null && isSourcingCrustSearchSpec(storedSpec)
      ? storedSpec
      : null;
  const chips = spec === null ? [] : describeSourcingSearchChips(spec);
  const turns = Object.freeze(snapshot.turns.map(toTurnView));
  const hasFilters =
    spec === null ? storedSpec !== null : spec.filters.length > 0;
  const isChecklist = spec !== null && isSourcingChecklistSpec(spec);
  const isApproved =
    snapshot.approval !== null &&
    snapshot.approval.versionId === snapshot.currentVersionId;
  const threads = Object.freeze(snapshot.threads.map(toThreadView));
  const viewedThread =
    threads.find((thread) => thread.id === snapshot.strategyId) ?? null;
  const openThreadCount = threads.filter(
    (thread) => thread.archivedAt === null,
  ).length;
  const activeRun =
    snapshot.activeRun === null
      ? null
      : Object.freeze({
          ownedByViewedThread:
            snapshot.activeRun.strategyId === snapshot.strategyId,
          runId: snapshot.activeRun.runId,
          runNumber: snapshot.activeRun.runNumber,
          status: snapshot.activeRun.status,
          strategyId: snapshot.activeRun.strategyId,
          threadNumber: snapshot.activeRun.threadNumber,
          threadTitle: snapshot.activeRun.threadTitle,
        });
  const otherApprovedThread = isApproved
    ? null
    : (threads.find(
        (thread) =>
          thread.id !== snapshot.strategyId &&
          thread.archivedAt === null &&
          thread.approved,
      ) ?? null);

  return Object.freeze({
    activeRun,
    analysis: toAnalysisView(snapshot, spec),
    analyzeBlockedReason: !snapshot.roleBrainApproved
      ? ("brain_not_approved" as const)
      : snapshot.currentVersion === null
        ? ("empty_strategy" as const)
        : !isChecklist
          ? ("not_checklist" as const)
          : turns.some((turn) => turn.isActive && turn.kind === "message")
            ? ("turn_active" as const)
            : null,
    approval: toApprovalView(snapshot),
    approveBlockedReason: !snapshot.roleBrainApproved
      ? ("brain_not_approved" as const)
      : !hasFilters
        ? ("empty_strategy" as const)
        : null,
    brainApproved: snapshot.roleBrainApproved,
    checklistDefinitions:
      spec !== null && isSourcingChecklistSpec(spec)
        ? toSourcingChecklistDefinitionsView(spec)
        : Object.freeze([]),
    checklistRequirements:
      spec !== null && isSourcingChecklistSpec(spec)
        ? toSourcingChecklistView(spec)
        : Object.freeze([]),
    currentVersionId: snapshot.currentVersionId,
    filterGroups: toFilterGroups(chips),
    hasActiveTurn: turns.some((turn) => turn.isActive),
    hasStrategy: snapshot.currentVersion !== null,
    isChecklist,
    latestEstimate: toEstimateView(snapshot.latestEstimate),
    latestRun: toRunSummaryView(snapshot.latestRun),
    lockVersion: snapshot.lockVersion?.toString() ?? null,
    ranking: Object.freeze(
      (spec?.ranking ?? []).map((criterion) =>
        Object.freeze({
          companyIds: criterion.companyIds,
          key: sourcingSearchCriterionKey(criterion),
          kind: criterion.kind,
          max: criterion.max,
          min: criterion.min,
          needsDetails: needsRankingDetails(criterion),
          signal: criterion.signal,
          text: criterion.text,
          values: criterion.values,
          weight: criterion.weight,
        }),
      ),
    ),
    otherApprovedThread:
      otherApprovedThread === null
        ? null
        : Object.freeze({
            id: otherApprovedThread.id,
            threadNumber: otherApprovedThread.threadNumber,
            title: otherApprovedThread.title,
          }),
    roleId,
    runActive: snapshot.runActive,
    runBlockedReason: snapshot.runActive
      ? activeRun !== null && !activeRun.ownedByViewedThread
        ? ("other_thread_run_active" as const)
        : ("run_active" as const)
      : !isApproved
        ? ("not_approved" as const)
        : null,
    sort: spec?.sort ?? "stable",
    threadArchived: viewedThread?.archivedAt != null,
    threadId: snapshot.strategyId,
    threadLockVersion: viewedThread?.lockVersion ?? null,
    threadNotFound: options.threadNotFound === true,
    threadNumber: viewedThread?.threadNumber ?? null,
    threadTitle: viewedThread?.title ?? null,
    threads,
    threadLimit: maximumOpenSourcingThreads,
    threadsBlockedReason:
      openThreadCount >= maximumOpenSourcingThreads
        ? ("limit_reached" as const)
        : null,
    turns,
    // Another chat's search does not block withdrawing this chat's approval.
    undoBlockedReason:
      activeRun !== null && activeRun.ownedByViewedThread
        ? ("run_active" as const)
        : null,
    versionMeta:
      snapshot.currentVersion === null
        ? null
        : Object.freeze({
            createdAt: snapshot.currentVersion.createdAt.toISOString(),
            createdByName: snapshot.currentVersion.createdByName,
            source: snapshot.currentVersion.source,
            versionNumber: snapshot.currentVersion.versionNumber,
          }),
  });
}
