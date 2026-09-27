import {
  describeSourcingSearchChips,
  type SourcingChatTurnSnapshot,
  type SourcingRunSummarySnapshot,
  type SourcingSearchChip,
  type SourcingSearchChipFormat,
  type SourcingStrategyVersionSource,
  type SourcingWorkspaceSnapshot,
} from "@provena/application";
import {
  forEachSourcingChecklistPredicate,
  isSourcingChecklistSpec,
  sourcingChecklistAllowanceUnit,
  sourcingChecklistDefaultAllowance,
  sourcingFilterDisplayGroups,
  sourcingSearchCriterionKey,
  type SourcingChecklistCompanyClassPredicate,
  type SourcingChecklistRequirementOrigin,
  type SourcingChecklistRule,
  type SourcingChecklistSpec,
  type SourcingFieldKey,
  type SourcingFilterDisplayGroup,
  type SourcingFilterMode,
  type SourcingSearchCriterion,
  type SourcingSearchSignal,
  type SourcingSearchSort,
} from "@provena/contracts";

/**
 * Server-computed view model for the Sourcing tab. Chips are grouped and
 * ordered here so the client component renders plain data -- the field
 * catalog and the compiler stay out of the client bundle, and `en.json` owns
 * every word the Member reads.
 */

export type SourcingChipView = Readonly<{
  displayGroup: SourcingFilterDisplayGroup;
  field: SourcingFieldKey;
  format: SourcingSearchChipFormat;
  key: string;
  max: number | null;
  min: number | null;
  mode: SourcingFilterMode;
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
   * tolerates growth percentage points. */
  allowanceUnit: "months" | "points";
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

/** Why Undo is disabled: a search is running against this Role's strategy. */
export type SourcingUndoBlockedReason = "run_active";

/** Why the Run button itself is disabled, apart from `archived` -- which the
 * component combines in, mirroring `SourcingControlBlockedReason`. */
export type SourcingRunBlockedReason = "not_approved" | "run_active";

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

/** One message and, once answered, the agent's reply. */
export type SourcingChatTurnView = Readonly<{
  agentReply: string | null;
  /** At most eight; empty until the agent has answered. */
  assumptions: readonly string[];
  createdAt: string;
  errorCode: string | null;
  id: string;
  /** Pending or processing: the composer stays closed until this settles. */
  isActive: boolean;
  memberMessage: string;
  /** F9 (PRO-259). Non-null only when a preview_people call this turn was
   * kept -- its compiled filters matched the final saved spec's own. */
  preview: SourcingChatPreviewView | null;
  /** The looking_up label's bounded query-name detail; null otherwise. */
  progressDetail: string | null;
  progressLabel: string;
  status: SourcingChatTurnSnapshot["status"];
  /** F12 (PRO-262). Every page this turn's hosted `web_search` rounds
   * consulted; empty when no search ran. */
  webSources: readonly SourcingChatWebSourceView[];
}>;

export type SourcingWorkspaceView = Readonly<{
  approval: SourcingApprovalView;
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
  /** Null when there is nothing running to undo an approval against. */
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
    hiddenCount: run.hiddenCount,
    id: run.id,
    matchCount: run.matchCount,
    nearMissCount: run.nearMissCount,
    netNewCount: run.netNewCount,
    pageCount: run.pageCount,
    poolTotalCount: run.poolTotalCount,
    requestedMatchCount: run.requestedMatchCount,
    requirementPassCounts: run.requirementPassCounts,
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
    field: chip.field,
    format: chip.format,
    key: chip.key,
    max: chip.max,
    min: chip.min,
    mode: chip.mode,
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

function toTurnView(turn: SourcingChatTurnSnapshot): SourcingChatTurnView {
  const isActive = (activeTurnStatuses as readonly string[]).includes(
    turn.status,
  );
  return Object.freeze({
    agentReply: turn.agentReply,
    assumptions: turn.assumptions,
    createdAt: turn.createdAt.toISOString(),
    errorCode: turn.errorCode,
    id: turn.id,
    isActive,
    memberMessage: turn.memberMessage,
    preview: toPreviewView(turn.preview),
    progressDetail: turn.progressDetail,
    progressLabel: turn.progressLabel,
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

export function toSourcingWorkspaceView(
  snapshot: SourcingWorkspaceSnapshot,
  roleId: string,
): SourcingWorkspaceView {
  const spec = snapshot.currentVersion?.spec ?? null;
  const chips = spec === null ? [] : describeSourcingSearchChips(spec);
  const turns = Object.freeze(snapshot.turns.map(toTurnView));
  const hasFilters = (spec?.filters.length ?? 0) > 0;
  const isChecklist = spec !== null && isSourcingChecklistSpec(spec);
  const isApproved =
    snapshot.approval !== null &&
    snapshot.approval.versionId === snapshot.currentVersionId;

  return Object.freeze({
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
    roleId,
    runActive: snapshot.runActive,
    runBlockedReason: snapshot.runActive
      ? ("run_active" as const)
      : !isApproved
        ? ("not_approved" as const)
        : null,
    sort: spec?.sort ?? "stable",
    turns,
    undoBlockedReason: snapshot.runActive ? ("run_active" as const) : null,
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
