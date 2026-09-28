/**
 * A Role's chat-driven sourcing strategy: read the version it is on, and
 * remove one filter chip by hand.
 *
 * F2 proves database round-tripping with no AI: nothing here drafts a
 * strategy or calls a provider. `turns` is always empty until F3 gives it a
 * source. A Role with no strategy root reads as an empty strategy rather than
 * an error, because nothing creates one yet: a human edit needs a base
 * version, and F3's agent turn is the first writer.
 *
 * The server computes the new spec; the browser never posts one. Removing a
 * chip re-reads the workspace, removes the value in pure code, re-validates
 * the result against the same closed spec the agent will one day write
 * through, renders the stored audit text, and only then calls the save port
 * with compare-and-swap operands the database re-checks under lock.
 */

import {
  forEachSourcingChecklistPredicate,
  isSourcingChecklistSpec,
  sourcingChatQuestionsSchema,
  sourcingChatResolvedAnswersSchema,
  sourcingChatTurnEstimateSchema,
  sourcingChatTurnPreviewSchema,
  sourcingChatWebSourcesSchema,
  sourcingChecklistDefaultAllowance,
  sourcingRunFailureCodes,
  sourcingRunStatuses,
  sourcingScanStopReasons,
  sourcingSearchCriterionKey,
  sourcingSearchSpecSchema,
  type SourcingChatQuestion,
  type SourcingChatResolvedAnswer,
  type SourcingChatTurnEstimate,
  type SourcingChatTurnPreview,
  type SourcingChatWebSource,
  type SourcingChecklistDefinition,
  type SourcingChecklistRequirement,
  type SourcingChecklistRule,
  type SourcingChecklistSpec,
  type SourcingRunFailureCode,
  type SourcingRunRequirementPassCount,
  type SourcingRunStatus,
  type SourcingScanStopReason,
  type SourcingSearchSpec,
} from "@provena/contracts";

import {
  describeSourcingSearchChips,
  type SourcingSearchChip,
} from "./sourcing-search-compiler.ts";
import { deriveSafeNarrowing } from "./sourcing-safe-narrowing.ts";
import type {
  SourcingChatTurnSnapshot,
  SourcingChatTurnStatus,
} from "./sourcing-chat-turn.ts";

export type SourcingWorkspaceActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export const sourcingStrategyVersionSources = Object.freeze([
  "brain_generated",
  "prompt_generated",
  "feedback_adjusted",
  "human_edit",
  "expansion",
] as const);
export type SourcingStrategyVersionSource =
  (typeof sourcingStrategyVersionSources)[number];

/** One stored version, as the loader read it back. */
export type SourcingStrategyVersionSnapshot = Readonly<{
  /** Non-null only for a `human_edit` version; the table enforces the pair. */
  changeReason: string | null;
  createdAt: Date;
  /** Null when the writer carries no display name, or wrote no Member at all. */
  createdByName: string | null;
  criteriaDisplayText: string;
  filtersDisplayText: string;
  id: string;
  source: SourcingStrategyVersionSource;
  spec: SourcingSearchSpec;
  versionNumber: number;
}>;

/** Who approved which version, when the approval pointer is set. */
export type SourcingStrategyApprovalSnapshot = Readonly<{
  approvedAt: Date;
  /** Null when the approving Member carries no display name. */
  approvedByName: string | null;
  versionId: string;
  versionNumber: number;
}>;

/** F6. The Role's newest `crust_search` run, of any status -- the tab's Run
 * card reads its own status and counts from this, independently of whether
 * that run ever completed. */
export type SourcingRunSummarySnapshot = Readonly<{
  batchSize: number;
  completedAt: Date | null;
  createdAt: Date;
  failureCode: SourcingRunFailureCode | null;
  id: string;
  netNewCount: number;
  returnedCount: number;
  runNumber: number;
  status: SourcingRunStatus;
  /** S2 (PRO-301): a checklist scan's own progress. Null for a legacy run. */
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
  stopReason: SourcingScanStopReason | null;
  pageCount: number;
  strategyVersionId: string;
  requirementPassCounts: readonly SourcingRunRequirementPassCount[];
}>;

export type SourcingWorkspaceSnapshot = Readonly<{
  /** Null while the approval pointer is unset, or points at an old version. */
  approval: SourcingStrategyApprovalSnapshot | null;
  /** Null while the Role's strategy has not been opened by anything. */
  currentVersion: SourcingStrategyVersionSnapshot | null;
  currentVersionId: string | null;
  latestApprovedVersionId: string | null;
  /** S4 (PRO-304). The newest estimate a turn on the current version produced
   * or reused, or null until any turn on the current version has estimated. */
  latestEstimate: SourcingChatTurnEstimate | null;
  /** Null until a `crust_search` run has ever been requested for this Role. */
  latestRun: SourcingRunSummarySnapshot | null;
  lockVersion: bigint | null;
  /** The A2 operand this door re-checks rather than trusts from a lock. */
  roleBrainApproved: boolean;
  /** Whether a search is currently running against this Role's strategy. */
  runActive: boolean;
  strategyId: string | null;
  /** The newest twenty chat turns on this Role, oldest first. */
  turns: readonly SourcingChatTurnSnapshot[];
}>;

/** What the database handed back, before the spec has been parsed. */
export type SourcingWorkspacePortVersion = Readonly<{
  changeReason: string | null;
  createdAt: Date;
  createdByName: string | null;
  criteriaDisplayText: string;
  filtersDisplayText: string;
  id: string;
  source: string;
  spec: unknown;
  versionNumber: number;
}>;

/** What the database handed back for the latest run, before its status and
 * failure code have been narrowed. */
export type SourcingWorkspacePortLatestRun = Readonly<{
  batchSize: number;
  completedAt: Date | null;
  createdAt: Date;
  failureCode: string | null;
  id: string;
  netNewCount: number;
  returnedCount: number;
  runNumber: number;
  status: string;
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
  stopReason: string | null;
  pageCount: number;
  strategyVersionId: string;
  requirementPassCounts: readonly Readonly<{
    id: string;
    passedCount: number;
  }>[];
}>;

/** What the database handed back for the approval pointer, before parsing. */
export type SourcingWorkspacePortApproval = Readonly<{
  approvedAt: Date;
  approvedByName: string | null;
  versionId: string;
  versionNumber: number;
}>;

/** One turn row as the database handed it back, before status is narrowed. */
export type SourcingWorkspacePortTurn = Readonly<{
  agentReply: string | null;
  /** S4 (PRO-304). Opaque jsonb array the loader handed back, still to be
   * parsed against resolved-answer shapes. Null for an ordinary message. */
  answers: unknown;
  /** Already an array of strings; the database function bounds it to eight. */
  assumptions: readonly string[];
  baseVersionId: string | null;
  completedAt: Date | null;
  createdAt: Date;
  /** S4 (PRO-304). Opaque jsonb the loader handed back, still to be parsed
   * against `sourcingChatTurnEstimateSchema`. Null for a turn that never
   * estimated, or whose estimate went stale. */
  estimate: unknown;
  errorCode: string | null;
  id: string;
  memberMessage: string;
  /** F9 (PRO-259). Opaque jsonb the loader handed back, still to be parsed
   * against `sourcingChatTurnPreviewSchema`. Null for a turn nothing kept a
   * matching preview for. */
  preview: unknown;
  progressDetail: string | null;
  progressLabel: string;
  /** S4 (PRO-304). Opaque jsonb array the loader handed back, still to be
   * parsed against `sourcingChatQuestionsSchema`. Null for a turn that asked
   * nothing. */
  questions: unknown;
  resultVersionId: string | null;
  status: string;
  /** F12 (PRO-262). Opaque jsonb array the loader handed back, still to be
   * parsed against `sourcingChatWebSourcesSchema`. Empty for a turn whose
   * hosted `web_search` rounds, if any, found nothing to keep. */
  webSources: unknown;
}>;

export type LoadSourcingWorkspacePortResult =
  | Readonly<{
      approval: SourcingWorkspacePortApproval | null;
      currentVersion: SourcingWorkspacePortVersion | null;
      currentVersionId: string | null;
      /** S4 (PRO-304). The newest estimate whose turn produced the current
       * version, or whose unchanged turn was based on it -- opaque jsonb,
       * still to be parsed against `sourcingChatTurnEstimateSchema`. Null
       * until any turn on the current version has ever estimated. */
      latestEstimate: unknown;
      latestApprovedVersionId: string | null;
      latestRun: SourcingWorkspacePortLatestRun | null;
      lockVersion: bigint | null;
      outcome: "loaded";
      roleBrainApproved: boolean;
      runActive: boolean;
      strategyId: string | null;
      turns: readonly SourcingWorkspacePortTurn[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

export type SaveSourcingStrategyEditPortCommand = SourcingWorkspaceActor &
  Readonly<{
    changeReason: string;
    correlationId: string;
    criteriaDisplayText: string;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    filtersDisplayText: string;
    idempotencyKey: string;
    roleId: string;
    spec: SourcingSearchSpec;
  }>;

export type SaveSourcingStrategyEditPortResult = Readonly<{
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "conflict"
    | "invalid_request"
    | "replayed"
    | "role_brain_not_approved"
    | "role_locked"
    | "role_not_found"
    | "saved";
  strategyId: string | null;
  versionId: string | null;
  versionNumber: number | null;
}>;

export type SetSourcingStrategyApprovalPortCommand = SourcingWorkspaceActor &
  Readonly<{
    approved: boolean;
    correlationId: string;
    expectedCurrentVersionId: string;
    expectedLockVersion: bigint | null;
    roleId: string;
  }>;

export type SetSourcingStrategyApprovalPortResult = Readonly<{
  latestApprovedVersionId: string | null;
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "approved"
    | "conflict"
    | "invalid_request"
    | "role_brain_not_approved"
    | "role_locked"
    | "role_not_found"
    | "run_active"
    | "strategy_empty"
    | "withdrawn";
  strategyId: string | null;
}>;

export interface SourcingWorkspacePort {
  readonly loadSourcingWorkspace: (
    actor: SourcingWorkspaceActor,
    roleId: string,
  ) => Promise<LoadSourcingWorkspacePortResult>;
  readonly saveSourcingStrategyEdit: (
    command: SaveSourcingStrategyEditPortCommand,
  ) => Promise<SaveSourcingStrategyEditPortResult>;
  readonly setSourcingStrategyApproval: (
    command: SetSourcingStrategyApprovalPortCommand,
  ) => Promise<SetSourcingStrategyApprovalPortResult>;
}

export type SourcingWorkspaceForbidden = Readonly<{
  code: "sourcing_workspace_forbidden";
  kind: "forbidden";
}>;

export type SourcingWorkspaceRoleNotFound = Readonly<{
  code: "sourcing_workspace_role_not_found";
  kind: "not_found";
}>;

export type SourcingWorkspaceConflict = Readonly<{
  code: "sourcing_workspace_conflict";
  kind: "conflict";
}>;

export type SourcingWorkspaceRoleLocked = Readonly<{
  code: "sourcing_workspace_role_locked";
  kind: "conflict";
}>;

export type SourcingWorkspaceRoleBrainNotApproved = Readonly<{
  code: "sourcing_workspace_role_brain_not_approved";
  kind: "forbidden";
}>;

export type SourcingWorkspaceFilterNotFound = Readonly<{
  code: "sourcing_workspace_filter_not_found";
  kind: "not_found";
}>;

/** S3 (PRO-302): the definition an edit named no longer exists on the
 * current version -- another save already removed or replaced it. */
export type SourcingWorkspaceDefinitionNotFound = Readonly<{
  code: "sourcing_workspace_definition_not_found";
  kind: "not_found";
}>;

export type SourcingWorkspaceInvalidSpec = Readonly<{
  code: "sourcing_workspace_invalid_spec";
  kind: "validation";
}>;

export type SourcingWorkspaceStrategyEmpty = Readonly<{
  code: "sourcing_workspace_strategy_empty";
  kind: "validation";
}>;

export type SourcingWorkspaceRunActive = Readonly<{
  code: "sourcing_workspace_run_active";
  kind: "conflict";
}>;

const workspaceForbidden = Object.freeze({
  code: "sourcing_workspace_forbidden",
  kind: "forbidden",
} as const satisfies SourcingWorkspaceForbidden);

const workspaceRoleNotFound = Object.freeze({
  code: "sourcing_workspace_role_not_found",
  kind: "not_found",
} as const satisfies SourcingWorkspaceRoleNotFound);

const workspaceConflict = Object.freeze({
  code: "sourcing_workspace_conflict",
  kind: "conflict",
} as const satisfies SourcingWorkspaceConflict);

const workspaceRoleLocked = Object.freeze({
  code: "sourcing_workspace_role_locked",
  kind: "conflict",
} as const satisfies SourcingWorkspaceRoleLocked);

const workspaceRoleBrainNotApproved = Object.freeze({
  code: "sourcing_workspace_role_brain_not_approved",
  kind: "forbidden",
} as const satisfies SourcingWorkspaceRoleBrainNotApproved);

const workspaceInvalidSpec = Object.freeze({
  code: "sourcing_workspace_invalid_spec",
  kind: "validation",
} as const satisfies SourcingWorkspaceInvalidSpec);

const workspaceStrategyEmpty = Object.freeze({
  code: "sourcing_workspace_strategy_empty",
  kind: "validation",
} as const satisfies SourcingWorkspaceStrategyEmpty);

const workspaceRunActive = Object.freeze({
  code: "sourcing_workspace_run_active",
  kind: "conflict",
} as const satisfies SourcingWorkspaceRunActive);

const workspaceDefinitionNotFound = Object.freeze({
  code: "sourcing_workspace_definition_not_found",
  kind: "not_found",
} as const satisfies SourcingWorkspaceDefinitionNotFound);

function readSource(value: string): SourcingStrategyVersionSource {
  if (!(sourcingStrategyVersionSources as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing strategy version source: ${value}`);
  }
  return value as SourcingStrategyVersionSource;
}

const chatTurnStatuses = Object.freeze([
  "pending",
  "processing",
  "succeeded",
  "failed",
  "dead_lettered",
] as const);

function readTurnStatus(value: string): SourcingChatTurnStatus {
  if (!(chatTurnStatuses as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing chat turn status: ${value}`);
  }
  return value as SourcingChatTurnStatus;
}

function readRunStatus(value: string): SourcingRunStatus {
  if (!(sourcingRunStatuses as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing run status: ${value}`);
  }
  return value as SourcingRunStatus;
}

function readRunFailureCode(
  value: string | null,
): SourcingRunFailureCode | null {
  if (value === null) return null;
  if (!(sourcingRunFailureCodes as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing run failure code: ${value}`);
  }
  return value as SourcingRunFailureCode;
}

function readScanStopReason(
  value: string | null,
): SourcingScanStopReason | null {
  if (value === null) return null;
  if (!(sourcingScanStopReasons as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing scan stop reason: ${value}`);
  }
  return value as SourcingScanStopReason;
}

function toLatestRunSnapshot(
  latestRun: SourcingWorkspacePortLatestRun | null,
): SourcingRunSummarySnapshot | null {
  if (latestRun === null) return null;
  return Object.freeze({
    batchSize: latestRun.batchSize,
    completedAt: latestRun.completedAt,
    createdAt: latestRun.createdAt,
    companyCreditsUsedMilli: latestRun.companyCreditsUsedMilli,
    creditCapMilli: latestRun.creditCapMilli,
    creditsKnown: latestRun.creditsKnown,
    creditsUsedMilli: latestRun.creditsUsedMilli,
    failureCode: readRunFailureCode(latestRun.failureCode),
    hiddenCount: latestRun.hiddenCount,
    id: latestRun.id,
    matchCount: latestRun.matchCount,
    nearMissCount: latestRun.nearMissCount,
    netNewCount: latestRun.netNewCount,
    pageCount: latestRun.pageCount,
    poolTotalCount: latestRun.poolTotalCount,
    requestedMatchCount: latestRun.requestedMatchCount,
    requirementPassCounts: latestRun.requirementPassCounts,
    returnedCount: latestRun.returnedCount,
    runNumber: latestRun.runNumber,
    scannedCount: latestRun.scannedCount,
    status: readRunStatus(latestRun.status),
    stopReason: readScanStopReason(latestRun.stopReason),
    strategyVersionId: latestRun.strategyVersionId,
  });
}

/**
 * The stored preview is opaque jsonb, parsed against the same closed schema
 * a tool result is built from. A document this schema refuses is a read
 * failure -- thrown, following `toSnapshot`'s own spec-parsing precedent --
 * rather than silently dropped, because that would hide a shape neither this
 * deployable nor the schema can any longer describe.
 */
function toPreviewSnapshot(value: unknown): SourcingChatTurnPreview | null {
  if (value === null) return null;
  return sourcingChatTurnPreviewSchema.parse(value);
}

/**
 * F12 (PRO-262). The stored web sources are opaque jsonb, parsed against the
 * same closed schema `recordHostedRound` built the array from. A document
 * this schema refuses is a read failure -- thrown, following
 * `toPreviewSnapshot`'s own precedent -- rather than silently dropped.
 */
function toWebSourcesSnapshot(
  value: unknown,
): readonly SourcingChatWebSource[] {
  return sourcingChatWebSourcesSchema.parse(value);
}

/**
 * S4 (PRO-304). This turn's own resolved answers, opaque jsonb parsed
 * against the locally-owned shape above. A document the schema refuses is a
 * read failure, following `toPreviewSnapshot`'s own precedent.
 */
function toAnswersSnapshot(
  value: unknown,
): readonly SourcingChatResolvedAnswer[] | null {
  if (value === null) return null;
  return sourcingChatResolvedAnswersSchema.parse(value);
}

/**
 * S4 (PRO-304). The stored estimate is opaque jsonb, parsed against the same
 * closed schema the executor's `estimate_checklist` tool result is built
 * from. A document this schema refuses is a read failure, following
 * `toPreviewSnapshot`'s own precedent.
 */
function toEstimateSnapshot(value: unknown): SourcingChatTurnEstimate | null {
  if (value === null) return null;
  return sourcingChatTurnEstimateSchema.parse(value);
}

/**
 * S4 (PRO-304). The stored question bundle is opaque jsonb, parsed against
 * the same closed schema the agent's own envelope is validated against. A
 * document this schema refuses is a read failure, following
 * `toPreviewSnapshot`'s own precedent.
 */
function toQuestionsSnapshot(
  value: unknown,
): readonly SourcingChatQuestion[] | null {
  if (value === null) return null;
  return sourcingChatQuestionsSchema.parse(value);
}

function toTurnSnapshot(
  turn: SourcingWorkspacePortTurn,
): SourcingChatTurnSnapshot {
  return Object.freeze({
    agentReply: turn.agentReply,
    answers: toAnswersSnapshot(turn.answers),
    assumptions: turn.assumptions,
    baseVersionId: turn.baseVersionId,
    completedAt: turn.completedAt,
    createdAt: turn.createdAt,
    estimate: toEstimateSnapshot(turn.estimate),
    errorCode: turn.errorCode,
    id: turn.id,
    memberMessage: turn.memberMessage,
    preview: toPreviewSnapshot(turn.preview),
    progressDetail: turn.progressDetail,
    progressLabel: turn.progressLabel,
    questions: toQuestionsSnapshot(turn.questions),
    resultVersionId: turn.resultVersionId,
    status: readTurnStatus(turn.status),
    webSources: toWebSourcesSnapshot(turn.webSources),
  });
}

/**
 * The stored spec is parsed against the same closed schema the agent will one
 * day write through. A stored document this schema refuses is a read failure
 * -- thrown, not folded into the empty state a Role with no strategy at all
 * shows -- because the two mean different things: one Role has never been
 * touched, and the other has a row this deployable can no longer describe.
 */
function toApprovalSnapshot(
  approval: SourcingWorkspacePortApproval | null,
): SourcingStrategyApprovalSnapshot | null {
  if (approval === null) return null;
  return Object.freeze({
    approvedAt: approval.approvedAt,
    approvedByName: approval.approvedByName,
    versionId: approval.versionId,
    versionNumber: approval.versionNumber,
  });
}

function toSnapshot(
  result: Extract<LoadSourcingWorkspacePortResult, { outcome: "loaded" }>,
): SourcingWorkspaceSnapshot {
  return Object.freeze({
    approval: toApprovalSnapshot(result.approval),
    currentVersion:
      result.currentVersion === null
        ? null
        : Object.freeze({
            changeReason: result.currentVersion.changeReason,
            createdAt: result.currentVersion.createdAt,
            createdByName: result.currentVersion.createdByName,
            criteriaDisplayText: result.currentVersion.criteriaDisplayText,
            filtersDisplayText: result.currentVersion.filtersDisplayText,
            id: result.currentVersion.id,
            source: readSource(result.currentVersion.source),
            spec: sourcingSearchSpecSchema.parse(result.currentVersion.spec),
            versionNumber: result.currentVersion.versionNumber,
          }),
    currentVersionId: result.currentVersionId,
    latestApprovedVersionId: result.latestApprovedVersionId,
    latestEstimate: toEstimateSnapshot(result.latestEstimate),
    latestRun: toLatestRunSnapshot(result.latestRun),
    lockVersion: result.lockVersion,
    roleBrainApproved: result.roleBrainApproved,
    runActive: result.runActive,
    strategyId: result.strategyId,
    turns: Object.freeze(result.turns.map(toTurnSnapshot)),
  });
}

export type LoadSourcingWorkspaceResult =
  | Readonly<{ ok: true; snapshot: SourcingWorkspaceSnapshot }>
  | Readonly<{
      error: SourcingWorkspaceForbidden | SourcingWorkspaceRoleNotFound;
      ok: false;
    }>;

export async function loadSourcingWorkspace(
  port: SourcingWorkspacePort,
  actor: SourcingWorkspaceActor,
  roleId: string,
): Promise<LoadSourcingWorkspaceResult> {
  const result = await port.loadSourcingWorkspace(actor, roleId);
  switch (result.outcome) {
    case "loaded":
      return Object.freeze({ ok: true, snapshot: toSnapshot(result) });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
  }
}

const requirementChipPrefix = "requirement|";
const preferenceChipPrefix = "preference|";

export type RemoveSourcingSearchChipResult =
  | Readonly<{
      kind: "filter";
      ok: true;
      removedChip: SourcingSearchChip;
      spec: SourcingSearchSpec;
    }>
  | Readonly<{
      kind: "requirement";
      ok: true;
      removedRequirement: Readonly<{ id: string; label: string }>;
      spec: SourcingSearchSpec;
    }>
  | Readonly<{
      kind: "preference";
      ok: true;
      removedPreference: Readonly<{ key: string; label: string }>;
      spec: SourcingSearchSpec;
    }>
  | Readonly<{
      error: Readonly<{ code: "filter_not_found"; kind: "not_found" }>;
      ok: false;
    }>;

/** S3 (PRO-302): drops a definition once no surviving requirement's rule
 * tree names it -- exercised when a requirement removal (above) leaves its
 * `employer_definition` orphaned. Never called from a definition edit itself
 * (`replaceSourcingChecklistDefinition`, below), which only ever changes an
 * existing definition's predicate in place. */
function pruneUnreferencedDefinitions(
  definitions: SourcingChecklistSpec["definitions"],
  requirements: readonly SourcingChecklistRequirement[],
): SourcingChecklistSpec["definitions"] {
  if (definitions.length === 0) return definitions;
  const referenced = new Set<string>();
  for (const requirement of requirements) {
    forEachSourcingChecklistPredicate(requirement.rule, (predicate) => {
      if (predicate.kind === "employer_definition") {
        referenced.add(predicate.definitionId);
      }
    });
  }
  const remaining = definitions.filter((definition) =>
    referenced.has(definition.id),
  );
  return remaining.length === definitions.length ? definitions : remaining;
}

/** S4 (PRO-304): every human-edit save path re-derives the checklist's one
 * safe `current_role_tenure_months` filter before saving, rather than
 * trusting whatever the edit itself left behind -- removing a tenure
 * requirement must remove its now-orphaned derived filter, and any other
 * edit must keep it in lockstep with the requirements that produced it. A
 * legacy spec has no requirements to derive from and is returned unchanged. */
function withFreshSafeNarrowing(spec: SourcingSearchSpec): SourcingSearchSpec {
  return isSourcingChecklistSpec(spec) ? deriveSafeNarrowing(spec) : spec;
}

const chipNotFound = Object.freeze({
  error: Object.freeze({
    code: "filter_not_found" as const,
    kind: "not_found" as const,
  }),
  ok: false as const,
});

/**
 * Drop one chip's value from the spec that produced it, in pure code. A
 * multi-value filter (text, set, enum, company) loses one value from its
 * array, or the whole filter when that value was its last one; every other
 * format is one chip per filter, so removing it drops the filter outright.
 *
 * The chip key is `field|mode|value`, computed by
 * `describeSourcingSearchChips` and stable across a spec's own history, which
 * is what lets a browser hold a key across a round trip without knowing the
 * compiler's internals.
 *
 * S1 (PRO-300): a checklist spec's Requirements and Preferences sections also
 * remove by chip key, under the reserved `requirement|<id>` and
 * `preference|<criterionKey>` prefixes -- neither is a filter, so neither
 * touches `describeSourcingSearchChips`. A checklist with every requirement
 * removed is still a valid spec (the schema puts no floor on `requirements`,
 * only on `filters`, the recall-safe pool).
 */
export function removeSourcingSearchChip(
  spec: SourcingSearchSpec,
  chipKey: string,
): RemoveSourcingSearchChipResult {
  if (chipKey.startsWith(requirementChipPrefix)) {
    if (!isSourcingChecklistSpec(spec)) return chipNotFound;
    const id = chipKey.slice(requirementChipPrefix.length);
    const target = spec.requirements.find(
      (requirement) => requirement.id === id,
    );
    if (target === undefined) return chipNotFound;
    const remainingRequirements = spec.requirements.filter(
      (requirement) => requirement.id !== id,
    );
    return Object.freeze({
      kind: "requirement" as const,
      ok: true as const,
      removedRequirement: Object.freeze({ id: target.id, label: target.label }),
      spec: Object.freeze({
        ...spec,
        definitions: pruneUnreferencedDefinitions(
          spec.definitions,
          remainingRequirements,
        ),
        requirements: Object.freeze(remainingRequirements),
      }) as SourcingSearchSpec,
    });
  }

  if (chipKey.startsWith(preferenceChipPrefix)) {
    if (!isSourcingChecklistSpec(spec)) return chipNotFound;
    const criterionKey = chipKey.slice(preferenceChipPrefix.length);
    const target = spec.ranking.find(
      (criterion) => sourcingSearchCriterionKey(criterion) === criterionKey,
    );
    if (target === undefined) return chipNotFound;
    const label =
      target.kind === "signal"
        ? fieldLabel(target.signal ?? "")
        : (target.text ?? "");
    return Object.freeze({
      kind: "preference" as const,
      ok: true as const,
      removedPreference: Object.freeze({ key: criterionKey, label }),
      spec: Object.freeze({
        ...spec,
        ranking: Object.freeze(
          spec.ranking.filter(
            (criterion) =>
              sourcingSearchCriterionKey(criterion) !== criterionKey,
          ),
        ),
      }) as SourcingSearchSpec,
    });
  }

  const chips = describeSourcingSearchChips(spec);
  const target = chips.find((chip) => chip.key === chipKey);
  if (target === undefined) return chipNotFound;

  // S4 (PRO-304): a derived filter (`current_role_tenure_months`) is safe
  // narrowing `deriveSafeNarrowing` computed from the requirements, not a
  // Member's own choice -- it carries no remove control, and refuses here as
  // a backstop against a stale or hand-crafted chip key.
  const derivingFilter = spec.filters.find(
    (filter) =>
      filter.field === target.field &&
      filter.mode === target.mode &&
      "derived" in filter &&
      filter.derived !== null &&
      filter.derived !== undefined,
  );
  if (derivingFilter !== undefined) return chipNotFound;

  const filters = spec.filters.flatMap((filter) => {
    if (filter.field !== target.field || filter.mode !== target.mode) {
      return [filter];
    }
    if (target.format !== "value") {
      // range, months, radius and flag are one chip per filter.
      return [];
    }
    if (filter.values === null) return [filter];
    const removedIndex = filter.values.indexOf(target.value ?? "");
    if (removedIndex === -1) return [filter];
    const remainingValues = filter.values.filter(
      (_, index) => index !== removedIndex,
    );
    if (remainingValues.length === 0) return [];
    if (filter.companyIds === null) {
      return [Object.freeze({ ...filter, values: remainingValues })];
    }
    // Company filters carry `companyIds` and `values` as parallel arrays of
    // the same length, so the id at the value's own index is the one to drop.
    const remainingCompanyIds = filter.companyIds.filter(
      (_, index) => index !== removedIndex,
    );
    return [
      Object.freeze({
        ...filter,
        companyIds: remainingCompanyIds,
        values: remainingValues,
      }),
    ];
  });

  return Object.freeze({
    kind: "filter" as const,
    ok: true as const,
    removedChip: target,
    spec: Object.freeze({
      ...spec,
      filters: Object.freeze(filters),
    }) as SourcingSearchSpec,
  });
}

function fieldLabel(field: string): string {
  return field.replaceAll("_", " ");
}

function renderRankingText(ranking: SourcingSearchSpec["ranking"]): string {
  if (ranking.length === 0) return "No ranking criteria yet.";
  return ranking
    .map((criterion) => {
      if (criterion.kind !== "signal") {
        return `${criterion.text ?? ""} (${criterion.weight})`;
      }
      const label = fieldLabel(criterion.signal ?? "");
      const params: string[] = [];
      if (criterion.values !== null && criterion.values.length > 0) {
        params.push(criterion.values.join(", "));
      }
      if (criterion.min !== null || criterion.max !== null) {
        if (criterion.min !== null && criterion.max !== null) {
          params.push(`${String(criterion.min)}-${String(criterion.max)}y`);
        } else if (criterion.min !== null) {
          params.push(`at least ${String(criterion.min)}y`);
        } else {
          params.push(`at most ${String(criterion.max)}y`);
        }
      }
      const paramText = params.length > 0 ? `: ${params.join(", ")}` : "";
      return `${label}${paramText} (${criterion.weight})`;
    })
    .join("; ");
}

/** S1 (PRO-300): plain-text rendering of one requirement's rule tree, for
 * `renderSourcingStrategyText`'s stored audit text -- not UI copy.
 * `definitionsById` resolves an `employer_definition` predicate's name (S3,
 * PRO-302); a definition no longer present renders its raw id, since the
 * schema's own validation is what guarantees it exists on a persisted spec. */
function describeChecklistRule(
  rule: SourcingChecklistRule,
  definitionsById: ReadonlyMap<string, SourcingChecklistDefinition>,
): string {
  if (rule.kind === "group") {
    const parts = rule.rules.map((child) =>
      describeChecklistRule(child, definitionsById),
    );
    if (rule.op === "not") return `not (${parts[0] ?? ""})`;
    return parts.join(rule.op === "and" ? " and " : " or ");
  }
  switch (rule.kind) {
    case "employer": {
      const scope =
        rule.quantifier === "current"
          ? "currently at"
          : rule.quantifier === "past"
            ? "previously at"
            : "at";
      return `worked ${scope} ${rule.values.join(" or ")}`;
    }
    case "employer_definition": {
      const scope =
        rule.quantifier === "current"
          ? "current employer"
          : rule.quantifier === "past"
            ? "a past employer"
            : "any employer";
      const name =
        definitionsById.get(rule.definitionId)?.name ?? rule.definitionId;
      return `${scope} meets definition "${name}"`;
    }
    case "role_tenure_months":
      return describeBound("months in current role", rule.min, rule.max);
    case "company_tenure_months":
      return describeBound("months at current company", rule.min, rule.max);
    case "years_of_experience":
      return describeBound("years of experience", rule.min, rule.max);
    case "promotion_count":
      return describeBound("promotions", rule.min, rule.max);
    case "title_held":
      return `held title ${rule.values.join(" or ")} (${rule.scope})`;
    case "school":
      return `attended ${rule.values.join(" or ")}`;
  }
}

function describeBound(
  label: string,
  min: number | null,
  max: number | null,
): string {
  if (min !== null && max !== null) {
    return `${String(min)}-${String(max)} ${label}`;
  }
  if (min !== null) return `at least ${String(min)} ${label}`;
  return `at most ${String(max)} ${label}`;
}

function describeRequirementAllowance(
  requirement: SourcingChecklistRequirement,
): string {
  const defaults = sourcingChecklistDefaultAllowance(requirement.rule);
  const min = requirement.allowance.min ?? defaults.min;
  const max = requirement.allowance.max ?? defaults.max;
  const parts: string[] = [];
  if (min !== null) parts.push(`-${String(min)}mo`);
  if (max !== null) parts.push(`+${String(max)}mo`);
  return parts.length === 0 ? "" : ` (±${parts.join("/")})`;
}

function renderRequirementsText(
  requirements: readonly SourcingChecklistRequirement[],
  definitionsById: ReadonlyMap<string, SourcingChecklistDefinition>,
): string {
  if (requirements.length === 0) return "No requirements yet.";
  return requirements
    .map(
      (requirement) =>
        `${requirement.label}: ${describeChecklistRule(requirement.rule, definitionsById)}${describeRequirementAllowance(requirement)}`,
    )
    .join("; ");
}

/** S3 (PRO-302): one line per stored company-fact definition, for the same
 * stored audit text `renderRequirementsText` produces -- not UI copy. */
function describeChecklistDefinition(
  definition: SourcingChecklistDefinition,
): string {
  const predicate = definition.predicate;
  const parts: string[] = [];
  if (predicate.notAcquired) parts.push("not acquired");
  if (predicate.notPublic) parts.push("not public");
  if (predicate.foundedAfter !== null) {
    parts.push(`founded after ${String(predicate.foundedAfter)}`);
  }
  if (predicate.minTotalRaisedUsd > 0) {
    parts.push(
      `raised >= $${String(Math.round(predicate.minTotalRaisedUsd / 1_000_000))}M`,
    );
  }
  parts.push(
    `headcount growth >= ${String(predicate.minHeadcountGrowthPctPerYear)}%/yr (${predicate.measured === "while_there" ? "measured while there" : "measured today"})`,
  );
  return `${definition.name}: ${parts.join(", ")}`;
}

function renderDefinitionsText(
  definitions: readonly SourcingChecklistDefinition[],
): string {
  if (definitions.length === 0) return "";
  return `; Definitions: ${definitions.map(describeChecklistDefinition).join("; ")}`;
}

/**
 * Stored audit and agent-facing text, not UI copy: `en.json` renders chips
 * for the Member. This is what a redraft or a review of `app.strategy_versions`
 * reads without joining back to the compiler.
 *
 * A checklist spec's pool is still `filtersDisplayText` (it uses the same
 * filter shape as a legacy spec's), but `criteriaDisplayText` becomes
 * "Requirements: …; Preferences: …" rather than only the ranking criteria,
 * since the stored audit has room for exactly two text columns.
 */
export function renderSourcingStrategyText(
  spec: SourcingSearchSpec,
): Readonly<{ criteriaDisplayText: string; filtersDisplayText: string }> {
  const filtersDisplayText =
    spec.filters.length === 0
      ? "No filters selected."
      : spec.filters
          .map((filter) => {
            const label = fieldLabel(filter.field);
            const verb = filter.mode === "include" ? "includes" : "excludes";
            if (filter.values !== null && filter.values.length > 0) {
              return `${label} ${verb} ${filter.values.join(", ")}`;
            }
            if (filter.min !== null || filter.max !== null) {
              if (filter.min !== null && filter.max !== null) {
                return `${label} between ${String(filter.min)} and ${String(filter.max)}`;
              }
              return filter.min !== null
                ? `${label} at least ${String(filter.min)}`
                : `${label} at most ${String(filter.max)}`;
            }
            if (filter.radiusKm !== null) {
              const location = filter.values?.[0] ?? "an unnamed location";
              return `${label} within ${String(filter.radiusKm)}km of ${location}`;
            }
            return `${label} ${verb}`;
          })
          .join("; ");

  const criteriaDisplayText = isSourcingChecklistSpec(spec)
    ? `Requirements: ${renderRequirementsText(
        spec.requirements,
        new Map(
          spec.definitions.map(
            (definition) => [definition.id, definition] as const,
          ),
        ),
      )}; Preferences: ${renderRankingText(spec.ranking)}${renderDefinitionsText(spec.definitions)}`
    : renderRankingText(spec.ranking);

  return Object.freeze({ criteriaDisplayText, filtersDisplayText });
}

/** The stored `change_reason` a removal writes; a human edit refuses without one. */
export function describeRemovedChip(chip: SourcingSearchChip): string {
  const label = fieldLabel(chip.field);
  switch (chip.format) {
    case "value":
      return `Removed ${label}: ${chip.value ?? ""}`;
    case "range":
      return `Removed the ${label} range`;
    case "months":
      return `Removed ${label}`;
    case "radius":
      return `Removed ${label}: ${chip.value ?? ""}`;
    case "flag":
      return `Removed ${label}`;
  }
}

export type RemoveSourcingStrategyFilterCommand = SourcingWorkspaceActor &
  Readonly<{
    chipKey: string;
    correlationId: string;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    idempotencyKey: string;
    roleId: string;
  }>;

export type RemoveSourcingStrategyFilterResult =
  | Readonly<{
      lockVersion: bigint;
      ok: true;
      strategyId: string;
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{
      error:
        | SourcingWorkspaceConflict
        | SourcingWorkspaceFilterNotFound
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleBrainNotApproved
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound;
      ok: false;
    }>;

/**
 * Remove one filter chip and save the result as a new immutable version.
 *
 * The browser never posts a spec: this re-reads the workspace, checks the
 * caller's version and lock against what is actually current before doing any
 * work, removes the chip in pure code, re-validates and re-renders, and only
 * then calls the save port -- which re-checks the same compare-and-swap under
 * lock, so a race lost here is refused again rather than trusted.
 */
export async function removeSourcingStrategyFilter(
  port: SourcingWorkspacePort,
  command: RemoveSourcingStrategyFilterCommand,
): Promise<RemoveSourcingStrategyFilterResult> {
  const loaded = await loadSourcingWorkspace(
    port,
    {
      actorAuthUserId: command.actorAuthUserId,
      actorMemberId: command.actorMemberId,
    },
    command.roleId,
  );
  if (!loaded.ok) return Object.freeze({ error: loaded.error, ok: false });

  const snapshot = loaded.snapshot;
  if (
    snapshot.currentVersion === null ||
    snapshot.currentVersionId !== command.expectedCurrentVersionId ||
    (command.expectedLockVersion !== null &&
      snapshot.lockVersion !== command.expectedLockVersion)
  ) {
    return Object.freeze({ error: workspaceConflict, ok: false });
  }

  const removed = removeSourcingSearchChip(
    snapshot.currentVersion.spec,
    command.chipKey,
  );
  if (!removed.ok) {
    return Object.freeze({
      error: Object.freeze({
        code: "sourcing_workspace_filter_not_found" as const,
        kind: "not_found" as const,
      }),
      ok: false,
    });
  }

  const parsedRemoval = sourcingSearchSpecSchema.safeParse(removed.spec);
  if (!parsedRemoval.success) {
    return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
  const parsed = sourcingSearchSpecSchema.safeParse(
    withFreshSafeNarrowing(parsedRemoval.data),
  );
  if (!parsed.success) {
    return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }

  const texts = renderSourcingStrategyText(parsed.data);
  const changeReason =
    removed.kind === "filter"
      ? describeRemovedChip(removed.removedChip)
      : removed.kind === "requirement"
        ? `Removed requirement: ${removed.removedRequirement.label}`
        : `Removed preference: ${removed.removedPreference.label}`;

  const result = await port.saveSourcingStrategyEdit({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    changeReason,
    correlationId: command.correlationId,
    criteriaDisplayText: texts.criteriaDisplayText,
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedLockVersion: command.expectedLockVersion,
    filtersDisplayText: texts.filtersDisplayText,
    idempotencyKey: command.idempotencyKey,
    roleId: command.roleId,
    spec: parsed.data,
  });

  switch (result.outcome) {
    case "replayed":
    case "saved":
      if (
        result.strategyId === null ||
        result.versionId === null ||
        result.versionNumber === null ||
        result.lockVersion === null
      ) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        lockVersion: result.lockVersion,
        ok: true,
        strategyId: result.strategyId,
        versionId: result.versionId,
        versionNumber: result.versionNumber,
      });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "role_brain_not_approved":
      return Object.freeze({
        error: workspaceRoleBrainNotApproved,
        ok: false,
      });
    case "conflict":
      return Object.freeze({ error: workspaceConflict, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}

/**
 * S3 (PRO-302): replace one stored definition's name and predicate in pure
 * code, leaving every requirement referencing it and every other definition
 * untouched. `sourcing-checklist.ts`'s own schema (unique ids, every
 * `employer_definition.definitionId` grounded) still owns validity; this
 * function only ever edits a definition that already exists, never adds or
 * removes one.
 */
export function replaceSourcingChecklistDefinition(
  spec: SourcingChecklistSpec,
  definitionId: string,
  next: Readonly<{
    name: string;
    predicate: SourcingChecklistDefinition["predicate"];
  }>,
):
  | Readonly<{ error?: undefined; ok: true; spec: SourcingChecklistSpec }>
  | Readonly<{ ok: false }> {
  const index = spec.definitions.findIndex(
    (definition) => definition.id === definitionId,
  );
  if (index === -1) return Object.freeze({ ok: false });
  const definitions = spec.definitions.map((definition, position) =>
    position === index
      ? { ...definition, name: next.name, predicate: next.predicate }
      : definition,
  );
  return Object.freeze({
    ok: true,
    spec: {
      ...spec,
      definitions,
    },
  });
}

export type EditSourcingChecklistDefinitionCommand = SourcingWorkspaceActor &
  Readonly<{
    correlationId: string;
    definitionId: string;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    idempotencyKey: string;
    name: string;
    predicate: SourcingChecklistDefinition["predicate"];
    roleId: string;
  }>;

export type EditSourcingChecklistDefinitionResult =
  | Readonly<{
      lockVersion: bigint;
      ok: true;
      strategyId: string;
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{
      error:
        | SourcingWorkspaceConflict
        | SourcingWorkspaceDefinitionNotFound
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleBrainNotApproved
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound;
      ok: false;
    }>;

/**
 * Edit a stored company-fact definition and save the result as a new
 * immutable version, mirroring `removeSourcingStrategyFilter`'s own
 * read-check-mutate-validate-save shape (S3-2, PRO-302).
 */
export async function editSourcingChecklistDefinition(
  port: SourcingWorkspacePort,
  command: EditSourcingChecklistDefinitionCommand,
): Promise<EditSourcingChecklistDefinitionResult> {
  const loaded = await loadSourcingWorkspace(
    port,
    {
      actorAuthUserId: command.actorAuthUserId,
      actorMemberId: command.actorMemberId,
    },
    command.roleId,
  );
  if (!loaded.ok) return Object.freeze({ error: loaded.error, ok: false });

  const snapshot = loaded.snapshot;
  if (
    snapshot.currentVersion === null ||
    !isSourcingChecklistSpec(snapshot.currentVersion.spec) ||
    snapshot.currentVersionId !== command.expectedCurrentVersionId ||
    (command.expectedLockVersion !== null &&
      snapshot.lockVersion !== command.expectedLockVersion)
  ) {
    return Object.freeze({ error: workspaceConflict, ok: false });
  }

  const replaced = replaceSourcingChecklistDefinition(
    snapshot.currentVersion.spec,
    command.definitionId,
    { name: command.name, predicate: command.predicate },
  );
  if (!replaced.ok) {
    return Object.freeze({ error: workspaceDefinitionNotFound, ok: false });
  }

  const parsedReplacement = sourcingSearchSpecSchema.safeParse(replaced.spec);
  if (!parsedReplacement.success) {
    return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
  const parsed = sourcingSearchSpecSchema.safeParse(
    withFreshSafeNarrowing(parsedReplacement.data),
  );
  if (!parsed.success) {
    return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }

  const texts = renderSourcingStrategyText(parsed.data);
  const result = await port.saveSourcingStrategyEdit({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    changeReason: `Edited definition: ${command.name}`,
    correlationId: command.correlationId,
    criteriaDisplayText: texts.criteriaDisplayText,
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedLockVersion: command.expectedLockVersion,
    filtersDisplayText: texts.filtersDisplayText,
    idempotencyKey: command.idempotencyKey,
    roleId: command.roleId,
    spec: parsed.data,
  });

  switch (result.outcome) {
    case "replayed":
    case "saved":
      if (
        result.strategyId === null ||
        result.versionId === null ||
        result.versionNumber === null ||
        result.lockVersion === null
      ) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        lockVersion: result.lockVersion,
        ok: true,
        strategyId: result.strategyId,
        versionId: result.versionId,
        versionNumber: result.versionNumber,
      });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "role_brain_not_approved":
      return Object.freeze({
        error: workspaceRoleBrainNotApproved,
        ok: false,
      });
    case "conflict":
      return Object.freeze({ error: workspaceConflict, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}

export type SetSourcingStrategyApprovalCommand = SourcingWorkspaceActor &
  Readonly<{
    approved: boolean;
    correlationId: string;
    expectedCurrentVersionId: string;
    expectedLockVersion: bigint | null;
    roleId: string;
  }>;

export type SetSourcingStrategyApprovalResult =
  | Readonly<{
      latestApprovedVersionId: string | null;
      lockVersion: bigint;
      ok: true;
      outcome: "approved" | "withdrawn";
      strategyId: string;
    }>
  | Readonly<{
      error:
        | SourcingWorkspaceConflict
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleBrainNotApproved
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceRunActive
        | SourcingWorkspaceStrategyEmpty;
      ok: false;
    }>;

/**
 * Approve or withdraw approval of a Role's exact current strategy version.
 *
 * This re-reads the workspace and checks the caller's version and lock
 * against what is actually current before calling the door, the same
 * compare-and-swap pre-check `removeSourcingStrategyFilter` runs, and refuses
 * approving a version with no filters in pure code before spending a write --
 * the door re-checks both under lock, so a race lost here is refused again
 * rather than trusted. Undo's run-active refusal has no equivalent pre-check:
 * it is the door's own policy over `app.sourcing_runs`, not a property of the
 * loaded spec.
 */
export async function setSourcingStrategyApproval(
  port: SourcingWorkspacePort,
  command: SetSourcingStrategyApprovalCommand,
): Promise<SetSourcingStrategyApprovalResult> {
  const loaded = await loadSourcingWorkspace(
    port,
    {
      actorAuthUserId: command.actorAuthUserId,
      actorMemberId: command.actorMemberId,
    },
    command.roleId,
  );
  if (!loaded.ok) return Object.freeze({ error: loaded.error, ok: false });

  const snapshot = loaded.snapshot;
  if (
    snapshot.currentVersion === null ||
    snapshot.currentVersionId !== command.expectedCurrentVersionId ||
    (command.expectedLockVersion !== null &&
      snapshot.lockVersion !== command.expectedLockVersion)
  ) {
    return Object.freeze({ error: workspaceConflict, ok: false });
  }

  if (command.approved && snapshot.currentVersion.spec.filters.length === 0) {
    return Object.freeze({ error: workspaceStrategyEmpty, ok: false });
  }

  const result = await port.setSourcingStrategyApproval({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    approved: command.approved,
    correlationId: command.correlationId,
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedLockVersion: command.expectedLockVersion,
    roleId: command.roleId,
  });

  switch (result.outcome) {
    case "approved":
    case "withdrawn":
      if (result.strategyId === null || result.lockVersion === null) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        latestApprovedVersionId: result.latestApprovedVersionId,
        lockVersion: result.lockVersion,
        ok: true,
        outcome: result.outcome,
        strategyId: result.strategyId,
      });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "role_brain_not_approved":
      return Object.freeze({
        error: workspaceRoleBrainNotApproved,
        ok: false,
      });
    case "conflict":
      return Object.freeze({ error: workspaceConflict, ok: false });
    case "strategy_empty":
      return Object.freeze({ error: workspaceStrategyEmpty, ok: false });
    case "run_active":
      return Object.freeze({ error: workspaceRunActive, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}
