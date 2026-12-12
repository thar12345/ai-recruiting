/**
 * A sourcing chat thread's strategy: read the version it is on, and remove
 * one filter chip by hand. PRO-326: a Role owns up to ten open threads, each
 * one `app.strategies` row, and every command here names the thread it is
 * about.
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
  sourcingChatComponentSchema,
  sourcingChatOptionQuestionsSchema,
  sourcingChatQuestionsSchema,
  sourcingChatResolvedAnswersSchema,
  sourcingChatTurnEstimateSchema,
  sourcingChatTurnPreviewSchema,
  sourcingChatWebSourcesSchema,
  sourcingChecklistAllowanceUnit,
  sourcingChecklistDefaultAllowance,
  isSourcingChecklistV2Spec,
  isSourcingCrustSearchSpec,
  sourcingRunFailureCodes,
  sourcingRunFindMoreUnavailableReasons,
  sourcingRunLineageKinds,
  sourcingRunStatuses,
  sourcingScanStopReasons,
  sourcingCrustSearchSpecSchema,
  sourcingSearchCriterionKey,
  sourcingSearchSpecSchema,
  sourcingStrategyAnalysisRecordSchema,
  type SourcingChatQuestion,
  type SourcingChatResolvedAnswer,
  type SourcingChatTurnEstimate,
  type SourcingChatTurnPreview,
  type SourcingChatWebSource,
  type SourcingChecklistCompanyId,
  type SourcingChecklistDefinition,
  type SourcingChecklistDefinitionV2,
  type SourcingChecklistRequirement,
  type SourcingChecklistRule,
  type SourcingChecklistSpec,
  type SourcingChecklistSpecV2,
  type SourcingCrustSearchSpec,
  type SourcingRunFailureCode,
  type SourcingRunFindMoreUnavailableReason,
  type SourcingRunLineageKind,
  type SourcingRunRequirementPassCount,
  type SourcingRunStatus,
  type SourcingScanStopReason,
  type SourcingSearchCriterionWeight,
  type SourcingSearchSpec,
  type SourcingStrategyAnalysisRecord,
} from "@provena/contracts";

import {
  describeSourcingSearchChips,
  type SourcingSearchChip,
} from "./sourcing-search-compiler.ts";
import { deriveSafeNarrowing } from "./sourcing-safe-narrowing.ts";
import type {
  SourcingChatTurnComponent,
  SourcingChatStoredTurnIntent,
  SourcingChatTurnSnapshot,
  SourcingChatTurnKind,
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
  /** PRO-481. The persona text the Member approves; null for a version made
   * before the Exa chat. */
  promptText: string | null;
  /** PRO-481. The search plan stored beside the spec, still opaque here. */
  queryPlan: Readonly<Record<string, unknown>> | null;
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

/** PRO-481. The provider behind a search run. */
export type SourcingSearchRunSource = "crust_search" | "exa_search";

/** F6. The Role's newest `crust_search` run, of any status -- the tab's Run
 * card reads its own status and counts from this, independently of whether
 * that run ever completed. */
export type SourcingRunSummarySnapshot = Readonly<{
  batchSize: number;
  completedAt: Date | null;
  /** PRO-481. Dollar cost so far and its cap, in millionths of a dollar. Both
   * are zero or null for a Crust search, which spends credits instead. */
  costCapMicroUsd: number | null;
  costMicroUsd: number;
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
  /** S6 (PRO-305): code survivors still awaiting the AI judge. */
  pendingJudgementCount: number;
  poolTotalCount: number | null;
  creditsUsedMilli: number | null;
  companyCreditsUsedMilli: number;
  creditCapMilli: number | null;
  creditsKnown: boolean;
  stopReason: SourcingScanStopReason | null;
  pageCount: number;
  /** PRO-481. How many query variants the run may try; null when uncapped. */
  queryVariantCap: number | null;
  /** PRO-481. Which provider ran the search. */
  source: SourcingSearchRunSource;
  strategyVersionId: string;
  requirementPassCounts: readonly SourcingRunRequirementPassCount[];
  /** S5a (PRO-303). `null` for a run with no parent -- its own lineage root. */
  lineageKind: SourcingRunLineageKind | null;
  parentRunId: string | null;
  /** The UTC date this run's (or, for a continuation/rescore, its lineage's)
   * pool was compiled for. */
  lineageScanPoolAsOfDate: string | null;
  /** The exact version this run's pool was compiled against -- what a Find
   * N more action must recompile at, not necessarily the Role's current
   * version. */
  lineageScanVersionId: string;
  /** Lineage-wide totals counted from every run in the lineage's own result
   * bands, independent of which run is newest. */
  resultMatchCount: number;
  resultNearMissCount: number;
  /** Rescore-only: how many of the lineage's carried rows this rescore did,
   * and did not, re-evaluate (a redacted snapshot is carried, not
   * rechecked). Null for a scan or continuation run. */
  recheckedCount: number | null;
  notRecheckedCount: number | null;
  findMore: SourcingRunFindMoreSnapshot;
}>;

/** A best-effort hint for the Find N more action's own enablement; the
 * request door's own checks are authoritative, in particular for
 * `pool_changed`, which this can only ever call `pool_changed_possible`. */
export type SourcingRunFindMoreSnapshot = Readonly<{
  available: boolean;
  reason: SourcingRunFindMoreUnavailableReason | "none";
}>;

/**
 * PRO-326. One chat thread of a Role as the workspace lists it: open and
 * archived alike, ordered by number.
 */
export type SourcingChatThreadSnapshot = Readonly<{
  approved: boolean;
  archivedAt: Date | null;
  archivedByName: string | null;
  createdAt: Date;
  /** Whether a chat turn is pending or processing on this thread. */
  hasActiveTurn: boolean;
  id: string;
  lastActivityAt: Date;
  /** The thread's compare-and-swap lock, which rename takes. */
  lockVersion: bigint;
  /** PRO-481. The source of the thread's newest search run; null before any
   * search. A `crust_search` run makes the thread read-only. */
  newestRunSource: SourcingSearchRunSource | null;
  threadNumber: number;
  /** Null until the first message names the thread; read as "New chat". */
  title: string | null;
}>;

/**
 * PRO-326. The Role's one active search, wherever it lives. Every thread's
 * Run card is blocked by it; only the thread that owns it is busy.
 */
export type SourcingActiveRunSnapshot = Readonly<{
  runId: string;
  runNumber: number;
  status: SourcingRunStatus;
  strategyId: string;
  threadNumber: number;
  threadTitle: string | null;
}>;

export type SourcingWorkspaceSnapshot = Readonly<{
  /** PRO-326. The Role's one active search and the thread that owns it. */
  activeRun: SourcingActiveRunSnapshot | null;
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
  /** Whether a search is currently running anywhere on this Role. */
  runActive: boolean;
  /** The thread this snapshot is scoped to; null when the Role has none. */
  strategyId: string | null;
  /** PRO-326. Every open and archived thread of the Role, by number. */
  threads: readonly SourcingChatThreadSnapshot[];
  /** The newest twenty chat turns on this thread, oldest first. */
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
  promptText: string | null;
  queryPlan: Readonly<Record<string, unknown>> | null;
  source: string;
  spec: unknown;
  versionNumber: number;
}>;

/** What the database handed back for the latest run, before its status and
 * failure code have been narrowed. */
export type SourcingWorkspacePortLatestRun = Readonly<{
  batchSize: number;
  completedAt: Date | null;
  costCapMicroUsd: number | null;
  costMicroUsd: number;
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
  /** S6 (PRO-305): code survivors still awaiting the AI judge. */
  pendingJudgementCount: number;
  poolTotalCount: number | null;
  creditsUsedMilli: number | null;
  companyCreditsUsedMilli: number;
  creditCapMilli: number | null;
  creditsKnown: boolean;
  stopReason: string | null;
  pageCount: number;
  queryVariantCap: number | null;
  source: string;
  strategyVersionId: string;
  requirementPassCounts: readonly Readonly<{
    id: string;
    passedCount: number;
  }>[];
  lineageKind: string | null;
  parentRunId: string | null;
  lineageScanPoolAsOfDate: string | null;
  lineageScanVersionId: string;
  resultMatchCount: number;
  resultNearMissCount: number;
  recheckedCount: number | null;
  notRecheckedCount: number | null;
  findMore: Readonly<{ available: boolean; reason: string }>;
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
  /** PRO-467. Opaque jsonb the loader handed back for a succeeded analysis
   * turn (its verdict, facts and suggestions), still to be parsed against
   * `sourcingStrategyAnalysisRecordSchema`. Null for every other turn. */
  analysis: unknown;
  /** S4 (PRO-304). Opaque jsonb array the loader handed back, still to be
   * parsed against resolved-answer shapes. Null for an ordinary message. */
  answers: unknown;
  /** Already an array of strings; the database function bounds it to eight. */
  assumptions: readonly string[];
  baseVersionId: string | null;
  /** PRO-467. The number of the base version, null when the turn has none. */
  baseVersionNumber: number | null;
  completedAt: Date | null;
  createdAt: Date;
  /** PRO-481. The turn's generative components, each still to be parsed
   * against `sourcingChatComponentSchema`. Null for a turn that wrote none. */
  components: readonly Readonly<{ kind: string }>[] | null;
  /** PRO-481. What the turn spent, in millionths of a dollar. */
  costMicroUsd: number;
  /** S4 (PRO-304). Opaque jsonb the loader handed back, still to be parsed
   * against `sourcingChatTurnEstimateSchema`. Null for a turn that never
   * estimated, or whose estimate went stale. */
  estimate: unknown;
  /** PRO-481. Null for a turn written before the Exa chat. */
  envelopeVersion: number | null;
  errorCode: string | null;
  id: string;
  /** PRO-467. Narrowed to `message` or `analysis` when the snapshot is built. */
  kind: string;
  /** Null only for a system turn, which no Member wrote. */
  memberMessage: string | null;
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
  /** PRO-481. Null for a turn written before the Exa chat. */
  turnIntent: string | null;
  /** F12 (PRO-262). Opaque jsonb array the loader handed back, still to be
   * parsed against `sourcingChatWebSourcesSchema`. Empty for a turn whose
   * hosted `web_search` rounds, if any, found nothing to keep. */
  webSources: unknown;
}>;

/** What the database handed back for a thread, before it is narrowed. */
export type SourcingWorkspacePortThread = Readonly<{
  approved: boolean;
  archivedAt: Date | null;
  archivedByName: string | null;
  createdAt: Date;
  hasActiveTurn: boolean;
  id: string;
  lastActivityAt: Date;
  lockVersion: bigint;
  newestRunSource: string | null;
  threadNumber: number;
  title: string | null;
}>;

/** What the database handed back for the Role's active search. */
export type SourcingWorkspacePortActiveRun = Readonly<{
  runId: string;
  runNumber: number;
  status: string;
  strategyId: string;
  threadNumber: number;
  threadTitle: string | null;
}>;

export type LoadSourcingWorkspacePortResult =
  | Readonly<{
      activeRun: SourcingWorkspacePortActiveRun | null;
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
      threads: readonly SourcingWorkspacePortThread[];
      turns: readonly SourcingWorkspacePortTurn[];
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "role_not_found" | "thread_not_found";
    }>;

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
    /** PRO-326. The thread the edit is about. */
    strategyId: string;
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
    | "saved"
    | "thread_archived"
    | "thread_not_found"
    | "thread_required";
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
    /** PRO-326. The thread whose current version is approved or withdrawn. */
    strategyId: string;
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
    | "thread_archived"
    | "thread_not_found"
    | "thread_required"
    | "withdrawn";
  strategyId: string | null;
}>;

/** S5a (PRO-303). Same operands as `SaveSourcingStrategyEditPortCommand`
 * (the door reuses `save_sourcing_strategy_edit` internally), widened with
 * the rescore it may trigger. */
export type SaveSourcingChecklistTuningPortCommand =
  SaveSourcingStrategyEditPortCommand;

export type SaveSourcingChecklistTuningPortResult = Readonly<{
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "conflict"
    | "invalid_request"
    | "replayed"
    | "role_brain_not_approved"
    | "role_locked"
    | "role_not_found"
    | "run_active"
    | "saved"
    | "thread_archived"
    | "thread_not_found"
    | "thread_required";
  rescoreJobId: string | null;
  rescoreRunId: string | null;
  strategyId: string | null;
  versionId: string | null;
  versionNumber: number | null;
}>;

/** PRO-326. The four Member commands on a thread. */
export type CreateSourcingChatThreadPortCommand = SourcingWorkspaceActor &
  Readonly<{
    correlationId: string;
    idempotencyKey: string;
    roleId: string;
  }>;

export type CreateSourcingChatThreadPortResult = Readonly<{
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "created"
    | "invalid_request"
    | "replayed"
    | "role_locked"
    | "role_not_found"
    | "thread_limit";
  strategyId: string | null;
  threadNumber: number | null;
}>;

export type RenameSourcingChatThreadPortCommand = SourcingWorkspaceActor &
  Readonly<{
    correlationId: string;
    expectedLockVersion: bigint;
    roleId: string;
    strategyId: string;
    title: string;
  }>;

export type RenameSourcingChatThreadPortResult = Readonly<{
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "conflict"
    | "invalid_request"
    | "renamed"
    | "role_locked"
    | "role_not_found"
    | "thread_archived"
    | "thread_not_found";
  strategyId: string | null;
  title: string | null;
}>;

export type ArchiveSourcingChatThreadPortCommand = SourcingWorkspaceActor &
  Readonly<{
    correlationId: string;
    roleId: string;
    strategyId: string;
  }>;

export type ArchiveSourcingChatThreadPortResult = Readonly<{
  archivedAt: Date | null;
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "archived"
    | "invalid_request"
    | "role_locked"
    | "role_not_found"
    | "run_active"
    | "thread_not_found"
    | "turn_in_flight";
  strategyId: string | null;
}>;

export type RestoreSourcingChatThreadPortCommand =
  ArchiveSourcingChatThreadPortCommand;

export type RestoreSourcingChatThreadPortResult = Readonly<{
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "conversation_thread_open"
    | "invalid_request"
    | "restored"
    | "role_locked"
    | "role_not_found"
    | "thread_limit"
    | "thread_not_found";
  strategyId: string | null;
}>;

export interface SourcingWorkspacePort {
  readonly archiveSourcingChatThread: (
    command: ArchiveSourcingChatThreadPortCommand,
  ) => Promise<ArchiveSourcingChatThreadPortResult>;
  readonly createSourcingChatThread: (
    command: CreateSourcingChatThreadPortCommand,
  ) => Promise<CreateSourcingChatThreadPortResult>;
  /** `strategyId` null reads the Role's default thread (the open one with
   * the most recent activity, else none). */
  readonly loadSourcingWorkspace: (
    actor: SourcingWorkspaceActor,
    roleId: string,
    strategyId: string | null,
  ) => Promise<LoadSourcingWorkspacePortResult>;
  readonly renameSourcingChatThread: (
    command: RenameSourcingChatThreadPortCommand,
  ) => Promise<RenameSourcingChatThreadPortResult>;
  readonly restoreSourcingChatThread: (
    command: RestoreSourcingChatThreadPortCommand,
  ) => Promise<RestoreSourcingChatThreadPortResult>;
  readonly saveSourcingChecklistTuning: (
    command: SaveSourcingChecklistTuningPortCommand,
  ) => Promise<SaveSourcingChecklistTuningPortResult>;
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

/** S5a (PRO-303): the requirement an allowance edit named no longer exists
 * on the current version. */
export type SourcingWorkspaceRequirementNotFound = Readonly<{
  code: "sourcing_workspace_requirement_not_found";
  kind: "not_found";
}>;

/** S5a (PRO-303): the ranking criterion a weight edit named no longer exists
 * on the current version. */
export type SourcingWorkspaceCriterionNotFound = Readonly<{
  code: "sourcing_workspace_criterion_not_found";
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

/** PRO-326: the thread a command named is not one of this Role's (or none was
 * named and the Role has no single thread to resolve). */
export type SourcingWorkspaceThreadNotFound = Readonly<{
  code: "sourcing_workspace_thread_not_found";
  kind: "not_found";
}>;

/** PRO-326: an archived thread accepts no turn, edit, approval or run. */
export type SourcingWorkspaceThreadArchived = Readonly<{
  code: "sourcing_workspace_thread_archived";
  kind: "conflict";
}>;

/** PRO-326: a Role keeps at most ten open threads. */
export type SourcingWorkspaceThreadLimit = Readonly<{
  code: "sourcing_workspace_thread_limit";
  kind: "conflict";
}>;

/** PRO-326: the thread has a chat turn in flight; archive never cancels one. */
export type SourcingWorkspaceTurnInFlight = Readonly<{
  code: "sourcing_workspace_turn_in_flight";
  kind: "conflict";
}>;

export const workspaceForbidden = Object.freeze({
  code: "sourcing_workspace_forbidden",
  kind: "forbidden",
} as const satisfies SourcingWorkspaceForbidden);

export const workspaceRoleNotFound = Object.freeze({
  code: "sourcing_workspace_role_not_found",
  kind: "not_found",
} as const satisfies SourcingWorkspaceRoleNotFound);

export const workspaceConflict = Object.freeze({
  code: "sourcing_workspace_conflict",
  kind: "conflict",
} as const satisfies SourcingWorkspaceConflict);

export const workspaceRoleLocked = Object.freeze({
  code: "sourcing_workspace_role_locked",
  kind: "conflict",
} as const satisfies SourcingWorkspaceRoleLocked);

export const workspaceRoleBrainNotApproved = Object.freeze({
  code: "sourcing_workspace_role_brain_not_approved",
  kind: "forbidden",
} as const satisfies SourcingWorkspaceRoleBrainNotApproved);

export const workspaceInvalidSpec = Object.freeze({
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

export const workspaceThreadNotFound = Object.freeze({
  code: "sourcing_workspace_thread_not_found",
  kind: "not_found",
} as const satisfies SourcingWorkspaceThreadNotFound);

export const workspaceThreadArchived = Object.freeze({
  code: "sourcing_workspace_thread_archived",
  kind: "conflict",
} as const satisfies SourcingWorkspaceThreadArchived);

const workspaceThreadLimit = Object.freeze({
  code: "sourcing_workspace_thread_limit",
  kind: "conflict",
} as const satisfies SourcingWorkspaceThreadLimit);

const workspaceTurnInFlight = Object.freeze({
  code: "sourcing_workspace_turn_in_flight",
  kind: "conflict",
} as const satisfies SourcingWorkspaceTurnInFlight);

const workspaceDefinitionNotFound = Object.freeze({
  code: "sourcing_workspace_definition_not_found",
  kind: "not_found",
} as const satisfies SourcingWorkspaceDefinitionNotFound);

const workspaceRequirementNotFound = Object.freeze({
  code: "sourcing_workspace_requirement_not_found",
  kind: "not_found",
} as const satisfies SourcingWorkspaceRequirementNotFound);

const workspaceCriterionNotFound = Object.freeze({
  code: "sourcing_workspace_criterion_not_found",
  kind: "not_found",
} as const satisfies SourcingWorkspaceCriterionNotFound);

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
  "cancelled",
] as const);

function readTurnStatus(value: string): SourcingChatTurnStatus {
  if (!(chatTurnStatuses as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing chat turn status: ${value}`);
  }
  return value as SourcingChatTurnStatus;
}

function readTurnKind(value: string): SourcingChatTurnKind {
  if (value !== "message" && value !== "analysis") {
    throw new Error(`Unknown sourcing chat turn kind: ${value}`);
  }
  return value;
}

function readSearchRunSource(value: string): SourcingSearchRunSource {
  if (value !== "crust_search" && value !== "exa_search") {
    throw new Error(`Unknown sourcing search run source: ${value}`);
  }
  return value;
}

const chatTurnIntents = Object.freeze([
  "acknowledge",
  "answer",
  "clarify",
  "proposal",
  "system",
] as const);

function readTurnIntent(
  value: string | null,
): SourcingChatStoredTurnIntent | null {
  if (value === null) return null;
  if (!(chatTurnIntents as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing chat turn intent: ${value}`);
  }
  return value as SourcingChatStoredTurnIntent;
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

function readLineageKind(value: string | null): SourcingRunLineageKind | null {
  if (value === null) return null;
  if (!(sourcingRunLineageKinds as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing run lineage kind: ${value}`);
  }
  return value as SourcingRunLineageKind;
}

function readFindMoreReason(
  value: string,
): SourcingRunFindMoreUnavailableReason | "none" {
  if (
    value !== "none" &&
    !(sourcingRunFindMoreUnavailableReasons as readonly string[]).includes(
      value,
    )
  ) {
    throw new Error(`Unknown sourcing run find-more reason: ${value}`);
  }
  return value as SourcingRunFindMoreUnavailableReason | "none";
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
    costCapMicroUsd: latestRun.costCapMicroUsd,
    costMicroUsd: latestRun.costMicroUsd,
    creditCapMilli: latestRun.creditCapMilli,
    creditsKnown: latestRun.creditsKnown,
    creditsUsedMilli: latestRun.creditsUsedMilli,
    failureCode: readRunFailureCode(latestRun.failureCode),
    findMore: Object.freeze({
      available: latestRun.findMore.available,
      reason: readFindMoreReason(latestRun.findMore.reason),
    }),
    hiddenCount: latestRun.hiddenCount,
    id: latestRun.id,
    pendingJudgementCount: latestRun.pendingJudgementCount,
    lineageKind: readLineageKind(latestRun.lineageKind),
    lineageScanPoolAsOfDate: latestRun.lineageScanPoolAsOfDate,
    lineageScanVersionId: latestRun.lineageScanVersionId,
    matchCount: latestRun.matchCount,
    nearMissCount: latestRun.nearMissCount,
    netNewCount: latestRun.netNewCount,
    notRecheckedCount: latestRun.notRecheckedCount,
    pageCount: latestRun.pageCount,
    parentRunId: latestRun.parentRunId,
    poolTotalCount: latestRun.poolTotalCount,
    queryVariantCap: latestRun.queryVariantCap,
    recheckedCount: latestRun.recheckedCount,
    requestedMatchCount: latestRun.requestedMatchCount,
    requirementPassCounts: latestRun.requirementPassCounts,
    resultMatchCount: latestRun.resultMatchCount,
    resultNearMissCount: latestRun.resultNearMissCount,
    returnedCount: latestRun.returnedCount,
    runNumber: latestRun.runNumber,
    scannedCount: latestRun.scannedCount,
    source: readSearchRunSource(latestRun.source),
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
 * `toPreviewSnapshot`'s own precedent. A search-provider bundle (PRO-484) may
 * name no default and allow free text; this snapshot's reader has a default
 * for every question and no free-text field, so such a question reads with its
 * first option as the default until the chat renders the turn's components.
 */
function toQuestionsSnapshot(
  value: unknown,
): readonly SourcingChatQuestion[] | null {
  if (value === null) return null;
  const stored = sourcingChatQuestionsSchema.safeParse(value);
  if (stored.success) return stored.data;
  return sourcingChatOptionQuestionsSchema.parse(value).map((question) => ({
    defaultOptionId: question.defaultOptionId ?? question.options[0]!.id,
    id: question.id,
    options: question.options,
    prompt: question.prompt,
  }));
}

function toAnalysisSnapshot(
  value: unknown,
): SourcingStrategyAnalysisRecord | null {
  if (value === null) return null;
  return sourcingStrategyAnalysisRecordSchema.parse(value);
}

/**
 * PRO-481. Each stored component is parsed on its own. One this build cannot
 * describe -- a kind from a later release, or a known kind whose body no longer
 * fits its schema -- is kept as `unsupported` so the transcript says so instead
 * of the whole page failing.
 */
function toComponentsSnapshot(
  value: SourcingWorkspacePortTurn["components"],
): readonly SourcingChatTurnComponent[] {
  if (value === null) return Object.freeze([]);
  return Object.freeze(
    value.map((component): SourcingChatTurnComponent => {
      const parsed = sourcingChatComponentSchema.safeParse(component);
      return parsed.success
        ? parsed.data
        : Object.freeze({ kind: "unsupported" as const });
    }),
  );
}

function toTurnSnapshot(
  turn: SourcingWorkspacePortTurn,
): SourcingChatTurnSnapshot {
  return Object.freeze({
    agentReply: turn.agentReply,
    analysis: toAnalysisSnapshot(turn.analysis),
    answers: toAnswersSnapshot(turn.answers),
    assumptions: turn.assumptions,
    baseVersionId: turn.baseVersionId,
    baseVersionNumber: turn.baseVersionNumber,
    completedAt: turn.completedAt,
    components: toComponentsSnapshot(turn.components),
    costMicroUsd: turn.costMicroUsd,
    createdAt: turn.createdAt,
    envelopeVersion: turn.envelopeVersion,
    estimate: toEstimateSnapshot(turn.estimate),
    errorCode: turn.errorCode,
    id: turn.id,
    kind: readTurnKind(turn.kind),
    memberMessage: turn.memberMessage,
    preview: toPreviewSnapshot(turn.preview),
    progressDetail: turn.progressDetail,
    progressLabel: turn.progressLabel,
    questions: toQuestionsSnapshot(turn.questions),
    resultVersionId: turn.resultVersionId,
    status: readTurnStatus(turn.status),
    turnIntent: readTurnIntent(turn.turnIntent),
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

function toThreadSnapshot(
  thread: SourcingWorkspacePortThread,
): SourcingChatThreadSnapshot {
  return Object.freeze({
    approved: thread.approved,
    archivedAt: thread.archivedAt,
    archivedByName: thread.archivedByName,
    createdAt: thread.createdAt,
    hasActiveTurn: thread.hasActiveTurn,
    id: thread.id,
    lastActivityAt: thread.lastActivityAt,
    lockVersion: thread.lockVersion,
    newestRunSource:
      thread.newestRunSource === null
        ? null
        : readSearchRunSource(thread.newestRunSource),
    threadNumber: thread.threadNumber,
    title: thread.title,
  });
}

function toActiveRunSnapshot(
  activeRun: SourcingWorkspacePortActiveRun | null,
): SourcingActiveRunSnapshot | null {
  if (activeRun === null) return null;
  return Object.freeze({
    runId: activeRun.runId,
    runNumber: activeRun.runNumber,
    status: readRunStatus(activeRun.status),
    strategyId: activeRun.strategyId,
    threadNumber: activeRun.threadNumber,
    threadTitle: activeRun.threadTitle,
  });
}

function toSnapshot(
  result: Extract<LoadSourcingWorkspacePortResult, { outcome: "loaded" }>,
): SourcingWorkspaceSnapshot {
  return Object.freeze({
    activeRun: toActiveRunSnapshot(result.activeRun),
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
            promptText: result.currentVersion.promptText,
            queryPlan: result.currentVersion.queryPlan,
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
    threads: Object.freeze(result.threads.map(toThreadSnapshot)),
    turns: Object.freeze(result.turns.map(toTurnSnapshot)),
  });
}

export type LoadSourcingWorkspaceResult =
  | Readonly<{ ok: true; snapshot: SourcingWorkspaceSnapshot }>
  | Readonly<{
      error:
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceThreadNotFound;
      ok: false;
    }>;

/**
 * Read a Role's workspace scoped to one thread. `strategyId` null reads the
 * Role's default thread: the open one with the most recent activity, else
 * none -- the snapshot then carries no strategy and an empty chat, and its
 * `threads` still list every thread the Role has.
 */
export async function loadSourcingWorkspace(
  port: Pick<SourcingWorkspacePort, "loadSourcingWorkspace">,
  actor: SourcingWorkspaceActor,
  roleId: string,
  strategyId: string | null,
): Promise<LoadSourcingWorkspaceResult> {
  const result = await port.loadSourcingWorkspace(actor, roleId, strategyId);
  switch (result.outcome) {
    case "loaded":
      return Object.freeze({ ok: true, snapshot: toSnapshot(result) });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "thread_not_found":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
  }
}

const requirementChipPrefix = "requirement|";
const preferenceChipPrefix = "preference|";

export type RemoveSourcingSearchChipResult =
  | Readonly<{
      kind: "filter";
      ok: true;
      removedChip: SourcingSearchChip;
      spec: SourcingCrustSearchSpec;
    }>
  | Readonly<{
      kind: "requirement";
      ok: true;
      removedRequirement: Readonly<{ id: string; label: string }>;
      spec: SourcingCrustSearchSpec;
    }>
  | Readonly<{
      kind: "preference";
      ok: true;
      removedPreference: Readonly<{ key: string; label: string }>;
      spec: SourcingCrustSearchSpec;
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

/** S4 (PRO-304), T5 (PRO-312): every human-edit save path re-derives the
 * checklist's safe `current_role_tenure_months` and `years_of_experience`
 * filters before saving, rather than trusting whatever the edit itself left
 * behind -- removing a tenure or age requirement must remove its now-orphaned
 * derived filter, and any other edit (an allowance change moves the age
 * ceiling) must keep them in lockstep with the requirements that produced
 * them. A
 * legacy spec has no requirements to derive from and is returned unchanged. */
function withFreshSafeNarrowing(
  spec: SourcingCrustSearchSpec,
): SourcingCrustSearchSpec {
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
  // A checklist v2 spec has a query plan, not chips.
  if (isSourcingChecklistV2Spec(spec)) return chipNotFound;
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
      }) as SourcingCrustSearchSpec,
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
      }) as SourcingCrustSearchSpec,
    });
  }

  const chips = describeSourcingSearchChips(spec);
  const target = chips.find((chip) => chip.key === chipKey);
  if (target === undefined) return chipNotFound;

  // S4 (PRO-304), T5 (PRO-312): a derived filter
  // (`current_role_tenure_months` or `years_of_experience`) is safe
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
    }) as SourcingCrustSearchSpec,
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
  rule: SourcingChecklistRule<SourcingChecklistCompanyId>,
  definitionsById: ReadonlyMap<string, Readonly<{ name: string }>>,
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
      const duration =
        rule.minMonths === null
          ? ""
          : ` for at least ${String(rule.minMonths)} months`;
      return `${scope} meets definition "${name}"${duration}`;
    }
    case "role_tenure_months":
      return describeBound("months in current role", rule.min, rule.max);
    case "company_tenure_months":
      return describeBound("months at current company", rule.min, rule.max);
    case "years_of_experience":
      return describeBound("years of experience", rule.min, rule.max);
    case "estimated_age":
      return describeBound("years of estimated age", rule.min, rule.max);
    case "years_since_graduation":
      return describeBound("years since graduation", rule.min, rule.max);
    case "inferred_gender":
      return `inferred gender ${rule.value}`;
    case "promotion_count":
      return describeBound("promotions", rule.min, rule.max);
    case "title_held":
      return `held title ${rule.values.join(" or ")} (${rule.scope})`;
    case "school":
      return `attended ${rule.values.join(" or ")}`;
    case "judgement":
      return `AI-judged: ${rule.text}`;
    case "person_country":
      return `located in ${rule.countryCodes.join(" or ")}`;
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
  requirement: Readonly<{
    allowance: SourcingChecklistRequirement["allowance"];
    rule: SourcingChecklistRule<SourcingChecklistCompanyId>;
  }>,
): string {
  const defaults = sourcingChecklistDefaultAllowance(requirement.rule);
  const min = requirement.allowance.min ?? defaults.min;
  const max = requirement.allowance.max ?? defaults.max;
  const unit = sourcingChecklistAllowanceUnit(requirement.rule);
  if (unit === "none") return "";
  const suffix = unit === "years" ? "yr" : unit === "points" ? "pts" : "mo";
  const parts: string[] = [];
  if (min !== null) parts.push(`-${String(min)}${suffix}`);
  if (max !== null) parts.push(`+${String(max)}${suffix}`);
  return parts.length === 0 ? "" : ` (±${parts.join("/")})`;
}

function renderRequirementsText(
  requirements: readonly Readonly<{
    allowance: SourcingChecklistRequirement["allowance"];
    label: string;
    rule: SourcingChecklistRule<SourcingChecklistCompanyId>;
  }>[],
  definitionsById: ReadonlyMap<string, Readonly<{ name: string }>>,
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
  if (predicate.raisedWithinMonths !== null) {
    parts.push(
      predicate.fundingStages === null
        ? `raised an equity round in the last ${String(predicate.raisedWithinMonths)} months`
        : `raised a round at (${predicate.fundingStages.join(", ")}) in the last ${String(predicate.raisedWithinMonths)} months`,
    );
  } else if (predicate.fundingStages !== null) {
    parts.push(`funding stage in (${predicate.fundingStages.join(", ")})`);
  }
  if (predicate.minHeadcount !== null) {
    parts.push(`headcount >= ${String(predicate.minHeadcount)}`);
  }
  if (predicate.maxHeadcount !== null) {
    parts.push(`headcount <= ${String(predicate.maxHeadcount)}`);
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
  spec: SourcingCrustSearchSpec,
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

/** The company-class definition of a checklist v2 spec, for the same stored
 * audit text: the v1 conditions a search-provider company record can answer. */
function describeChecklistDefinitionV2(
  definition: SourcingChecklistDefinitionV2,
): string {
  const predicate = definition.predicate;
  const parts: string[] = [];
  if (predicate.foundedAfter !== null) {
    parts.push(`founded after ${String(predicate.foundedAfter)}`);
  }
  if (predicate.minTotalRaisedUsd > 0) {
    parts.push(
      `raised >= $${String(Math.round(predicate.minTotalRaisedUsd / 1_000_000))}M`,
    );
  }
  if (predicate.raisedWithinMonths !== null) {
    parts.push(
      predicate.fundingStages === null
        ? `raised an equity round in the last ${String(predicate.raisedWithinMonths)} months`
        : `raised a round at (${predicate.fundingStages.join(", ")}) in the last ${String(predicate.raisedWithinMonths)} months`,
    );
  } else if (predicate.fundingStages !== null) {
    parts.push(`funding stage in (${predicate.fundingStages.join(", ")})`);
  }
  if (predicate.minHeadcount !== null) {
    parts.push(`headcount >= ${String(predicate.minHeadcount)}`);
  }
  if (predicate.maxHeadcount !== null) {
    parts.push(`headcount <= ${String(predicate.maxHeadcount)}`);
  }
  return `${definition.name}: ${parts.length === 0 ? "any company" : parts.join(", ")}`;
}

/**
 * The stored audit text of a checklist v2 spec, the two columns a saved
 * version needs: `filtersDisplayText` describes the search plan (a v2 spec has
 * no pool filters, only variants of a query) and `criteriaDisplayText` the
 * requirements, preferences and definitions, as the v1 text does. Not UI copy.
 */
export function renderSourcingChecklistV2Text(
  spec: SourcingChecklistSpecV2,
): Readonly<{ criteriaDisplayText: string; filtersDisplayText: string }> {
  const variants = spec.queryPlan.variants;
  const mostResults = Math.max(
    ...variants.map((variant) => variant.numResults),
  );
  const filtersDisplayText = `${String(variants.length)} search ${
    variants.length === 1 ? "variant" : "variants"
  }, up to ${String(mostResults)} results each`;

  const definitionsText =
    spec.definitions.length === 0
      ? ""
      : `; Definitions: ${spec.definitions.map(describeChecklistDefinitionV2).join("; ")}`;
  const criteriaDisplayText = `Requirements: ${renderRequirementsText(
    spec.requirements,
    new Map(
      spec.definitions.map(
        (definition) => [definition.id, definition] as const,
      ),
    ),
  )}; Preferences: ${renderRankingText(spec.ranking)}${definitionsText}`;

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
    strategyId: string;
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
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceThreadArchived
        | SourcingWorkspaceThreadNotFound;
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
    command.strategyId,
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

  // Derive before the one validation: removing the requirement a derived
  // filter came from would otherwise fail the schema's check that a derived
  // filter names an existing requirement, before the orphan could be dropped.
  const parsed = sourcingCrustSearchSpecSchema.safeParse(
    withFreshSafeNarrowing(removed.spec),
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
    strategyId: command.strategyId,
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
    case "thread_archived":
      return Object.freeze({ error: workspaceThreadArchived, ok: false });
    case "thread_not_found":
    case "thread_required":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
  }
}

/** The whole predicate the definition edit form posts. Every field is
 * required, so an edit states the stage, the headcount range and the
 * raised-within window explicitly: `null` clears one, and a field the form
 * omits is a type error rather than a silent keep. */
export type SourcingChecklistDefinitionEditablePredicate =
  SourcingChecklistDefinition["predicate"];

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
    predicate: SourcingChecklistDefinitionEditablePredicate;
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
      ? {
          ...definition,
          name: next.name,
          // Merge rather than replace, so a predicate field added to the
          // contract later survives an edit that does not yet carry it.
          predicate: { ...definition.predicate, ...next.predicate },
        }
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

/**
 * S5a (PRO-303). Set one requirement's `allowance` in pure code, leaving its
 * `rule` and every other requirement untouched. The 0-120 bound and the rule
 * that an `employer_definition` requirement's `allowance.max` must be null
 * are both already enforced by `sourcingSearchSpecSchema` itself (the same
 * schema `saveSourcingChecklistTuning` parses the result through), so this
 * sets exactly what it is asked to set rather than re-deriving or clamping a
 * default -- `sourcingChecklistDefaultAllowance` names what `null` on either
 * side means, not a value this function ever substitutes.
 */
export function setSourcingChecklistAllowance(
  spec: SourcingChecklistSpec,
  requirementId: string,
  next: Readonly<{ max: number | null; min: number | null }>,
):
  | Readonly<{ error?: undefined; ok: true; spec: SourcingChecklistSpec }>
  | Readonly<{ ok: false; reason: "not_allowed" | "not_found" }> {
  const index = spec.requirements.findIndex(
    (requirement) => requirement.id === requirementId,
  );
  if (index === -1) return Object.freeze({ ok: false, reason: "not_found" });
  const requirement = spec.requirements[index]!;
  // S6 (PRO-305), PRO-313: a judgement requirement's allowance is fixed at
  // {min:null,max:null} -- the schema itself refuses any other value -- and
  // an inferred-gender requirement has none to tune. Either unit is "none",
  // so an allowance edit against one is refused rather than silently writing
  // a value the next save would fail on or one the evaluator ignores.
  if (sourcingChecklistAllowanceUnit(requirement.rule) === "none") {
    return Object.freeze({ ok: false, reason: "not_allowed" });
  }
  const requirements = spec.requirements.map((candidate, position) =>
    position === index
      ? { ...candidate, allowance: { max: next.max, min: next.min } }
      : candidate,
  );
  return Object.freeze({ ok: true, spec: { ...spec, requirements } });
}

/**
 * S5a (PRO-303). Set one ranking criterion's `weight` in pure code, leaving
 * every other criterion and the requirements untouched. `criterionKey` is
 * `sourcingSearchCriterionKey`'s own `signal|<name>`/`judgement|<text>`
 * identity -- the same one `removeSourcingSearchChip`'s `preference|<key>`
 * chip prefix already keys a preference row by.
 */
export function setSourcingPreferenceWeight(
  spec: SourcingChecklistSpec,
  criterionKey: string,
  weight: SourcingSearchCriterionWeight,
):
  | Readonly<{ error?: undefined; ok: true; spec: SourcingChecklistSpec }>
  | Readonly<{ ok: false }> {
  const index = spec.ranking.findIndex(
    (criterion) => sourcingSearchCriterionKey(criterion) === criterionKey,
  );
  if (index === -1) return Object.freeze({ ok: false });
  const ranking = spec.ranking.map((criterion, position) =>
    position === index ? { ...criterion, weight } : criterion,
  );
  return Object.freeze({ ok: true, spec: { ...spec, ranking } });
}

/**
 * S5a (PRO-303). The one tuning edit a save applies: an allowance, a
 * preference weight or a definition -- the CPL-facing edits
 * `save_sourcing_checklist_tuning` may trigger a rescore for. Each member
 * carries exactly what its own pure edit function (`setSourcingChecklistAllowance`,
 * `setSourcingPreferenceWeight`, `replaceSourcingChecklistDefinition`) needs.
 */
export type SourcingChecklistTuningEdit =
  | Readonly<{
      kind: "allowance";
      max: number | null;
      min: number | null;
      requirementId: string;
    }>
  | Readonly<{
      kind: "definition";
      definitionId: string;
      name: string;
      predicate: SourcingChecklistDefinitionEditablePredicate;
    }>
  | Readonly<{
      kind: "preference_weight";
      criterionKey: string;
      weight: SourcingSearchCriterionWeight;
    }>;

export type SaveSourcingChecklistTuningCommand = SourcingWorkspaceActor &
  Readonly<{
    correlationId: string;
    edit: SourcingChecklistTuningEdit;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    idempotencyKey: string;
    roleId: string;
    strategyId: string;
  }>;

export type SaveSourcingChecklistTuningResult =
  | Readonly<{
      lockVersion: bigint;
      ok: true;
      /** Set only when the Role's newest completed run belonged to a
       * checklist lineage, so this save also requested a rescore in the
       * same transaction. */
      rescoreJobId: string | null;
      rescoreRunId: string | null;
      strategyId: string;
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{
      error:
        | SourcingWorkspaceConflict
        | SourcingWorkspaceCriterionNotFound
        | SourcingWorkspaceDefinitionNotFound
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRequirementNotFound
        | SourcingWorkspaceRoleBrainNotApproved
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceRunActive
        | SourcingWorkspaceThreadArchived
        | SourcingWorkspaceThreadNotFound;
      ok: false;
    }>;

function applySourcingChecklistTuningEdit(
  spec: SourcingChecklistSpec,
  edit: SourcingChecklistTuningEdit,
):
  | Readonly<{ changeReason: string; ok: true; spec: SourcingChecklistSpec }>
  | Readonly<{
      error:
        | SourcingWorkspaceCriterionNotFound
        | SourcingWorkspaceDefinitionNotFound
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRequirementNotFound;
      ok: false;
    }> {
  switch (edit.kind) {
    case "allowance": {
      const applied = setSourcingChecklistAllowance(spec, edit.requirementId, {
        max: edit.max,
        min: edit.min,
      });
      if (!applied.ok) {
        return Object.freeze({
          error:
            applied.reason === "not_allowed"
              ? workspaceInvalidSpec
              : workspaceRequirementNotFound,
          ok: false,
        });
      }
      const requirement = spec.requirements.find(
        (candidate) => candidate.id === edit.requirementId,
      );
      return Object.freeze({
        changeReason: `Adjusted allowance: ${requirement?.label ?? edit.requirementId}`,
        ok: true,
        spec: applied.spec,
      });
    }
    case "definition": {
      const applied = replaceSourcingChecklistDefinition(
        spec,
        edit.definitionId,
        { name: edit.name, predicate: edit.predicate },
      );
      if (!applied.ok) {
        return Object.freeze({ error: workspaceDefinitionNotFound, ok: false });
      }
      return Object.freeze({
        changeReason: `Edited definition: ${edit.name}`,
        ok: true,
        spec: applied.spec,
      });
    }
    case "preference_weight": {
      const applied = setSourcingPreferenceWeight(
        spec,
        edit.criterionKey,
        edit.weight,
      );
      if (!applied.ok) {
        return Object.freeze({ error: workspaceCriterionNotFound, ok: false });
      }
      const criterion = spec.ranking.find(
        (candidate) =>
          sourcingSearchCriterionKey(candidate) === edit.criterionKey,
      );
      const criterionName =
        criterion === undefined
          ? edit.criterionKey
          : criterion.kind === "signal"
            ? criterion.signal
            : criterion.text;
      return Object.freeze({
        changeReason: `Set weight: ${criterionName}`,
        ok: true,
        spec: applied.spec,
      });
    }
  }
}

/**
 * S5a (PRO-303). The one CPL-facing tuning save: load, compare-and-swap
 * against what is actually current, apply exactly one of the three edit
 * kinds in pure code, re-derive safe narrowing, validate and render, then
 * call the door -- which reuses `save_sourcing_strategy_edit`'s own
 * compare-and-swap and version-append and, when the Role's newest completed
 * run belongs to a checklist lineage, requests a rescore in the same
 * transaction. Refuses `run_active` before writing anything (owner decision
 * 4): unlike a plain filter or definition edit before S5a, no version is
 * saved while a search is in flight, because a tuning edit's whole point is
 * the rescore it triggers, and that rescore must read a run that cannot
 * still be writing rows.
 */
export async function saveSourcingChecklistTuning(
  port: SourcingWorkspacePort,
  command: SaveSourcingChecklistTuningCommand,
): Promise<SaveSourcingChecklistTuningResult> {
  const loaded = await loadSourcingWorkspace(
    port,
    {
      actorAuthUserId: command.actorAuthUserId,
      actorMemberId: command.actorMemberId,
    },
    command.roleId,
    command.strategyId,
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

  const applied = applySourcingChecklistTuningEdit(
    snapshot.currentVersion.spec,
    command.edit,
  );
  if (!applied.ok) {
    return Object.freeze({ error: applied.error, ok: false });
  }

  const parsedEdit = sourcingCrustSearchSpecSchema.safeParse(applied.spec);
  if (!parsedEdit.success) {
    return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
  const parsed = sourcingCrustSearchSpecSchema.safeParse(
    withFreshSafeNarrowing(parsedEdit.data),
  );
  if (!parsed.success) {
    return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }

  const texts = renderSourcingStrategyText(parsed.data);
  const result = await port.saveSourcingChecklistTuning({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    changeReason: applied.changeReason,
    correlationId: command.correlationId,
    criteriaDisplayText: texts.criteriaDisplayText,
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedLockVersion: command.expectedLockVersion,
    filtersDisplayText: texts.filtersDisplayText,
    idempotencyKey: command.idempotencyKey,
    roleId: command.roleId,
    spec: parsed.data,
    strategyId: command.strategyId,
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
        rescoreJobId: result.rescoreJobId,
        rescoreRunId: result.rescoreRunId,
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
    case "run_active":
      return Object.freeze({ error: workspaceRunActive, ok: false });
    case "thread_archived":
      return Object.freeze({ error: workspaceThreadArchived, ok: false });
    case "thread_not_found":
    case "thread_required":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
  }
}

export type EditSourcingChecklistDefinitionCommand = SourcingWorkspaceActor &
  Readonly<{
    correlationId: string;
    definitionId: string;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    idempotencyKey: string;
    name: string;
    predicate: SourcingChecklistDefinitionEditablePredicate;
    roleId: string;
    strategyId: string;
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
        // `SourcingWorkspaceCriterionNotFound`/`SourcingWorkspaceRequirementNotFound`
        // are unreachable through a `kind: "definition"` edit -- carried only
        // so this narrower result type-checks as a plain projection of
        // `SaveSourcingChecklistTuningResult`'s own error union rather than
        // an unsafe cast.
        | SourcingWorkspaceCriterionNotFound
        | SourcingWorkspaceDefinitionNotFound
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRequirementNotFound
        | SourcingWorkspaceRoleBrainNotApproved
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceRunActive
        | SourcingWorkspaceThreadArchived
        | SourcingWorkspaceThreadNotFound;
      ok: false;
    }>;

/**
 * Edit a stored company-fact definition and save the result as a new
 * immutable version. S5a (PRO-303) reroutes this through
 * `saveSourcingChecklistTuning`, so a definition edit is now refused
 * `run_active` exactly like an allowance or weight edit, and may itself
 * trigger a rescore -- dropped from this narrower result, since no caller of
 * this specific action surfaces it (S5b's UI calls `saveSourcingChecklistTuning`
 * directly for the cards that need it).
 */
export async function editSourcingChecklistDefinition(
  port: SourcingWorkspacePort,
  command: EditSourcingChecklistDefinitionCommand,
): Promise<EditSourcingChecklistDefinitionResult> {
  const result = await saveSourcingChecklistTuning(port, {
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    correlationId: command.correlationId,
    edit: Object.freeze({
      definitionId: command.definitionId,
      kind: "definition" as const,
      name: command.name,
      predicate: command.predicate,
    }),
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedLockVersion: command.expectedLockVersion,
    idempotencyKey: command.idempotencyKey,
    roleId: command.roleId,
    strategyId: command.strategyId,
  });
  if (result.ok) {
    return Object.freeze({
      lockVersion: result.lockVersion,
      ok: true,
      strategyId: result.strategyId,
      versionId: result.versionId,
      versionNumber: result.versionNumber,
    });
  }
  return Object.freeze({ error: result.error, ok: false });
}

export type SetSourcingStrategyApprovalCommand = SourcingWorkspaceActor &
  Readonly<{
    approved: boolean;
    correlationId: string;
    expectedCurrentVersionId: string;
    expectedLockVersion: bigint | null;
    roleId: string;
    strategyId: string;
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
        | SourcingWorkspaceStrategyEmpty
        | SourcingWorkspaceThreadArchived
        | SourcingWorkspaceThreadNotFound;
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
    command.strategyId,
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

  // A checklist v2 spec cannot be empty: its query plan has at least one
  // variant.
  const currentSpec = snapshot.currentVersion.spec;
  if (
    command.approved &&
    isSourcingCrustSearchSpec(currentSpec) &&
    currentSpec.filters.length === 0
  ) {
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
    strategyId: command.strategyId,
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
    case "thread_archived":
      return Object.freeze({ error: workspaceThreadArchived, ok: false });
    case "thread_not_found":
    case "thread_required":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
  }
}

// ---------------------------------------------------------------------------
// PRO-326: opening, renaming, archiving and restoring a thread
// ---------------------------------------------------------------------------

export type CreateSourcingChatThreadCommand =
  CreateSourcingChatThreadPortCommand;

export type CreateSourcingChatThreadResult =
  | Readonly<{
      lockVersion: bigint;
      ok: true;
      replayed: boolean;
      strategyId: string;
      threadNumber: number;
    }>
  | Readonly<{
      error:
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceThreadLimit;
      ok: false;
    }>;

/** Open a blank thread: no title, no versions. The first message names it. */
export async function createSourcingChatThread(
  port: SourcingWorkspacePort,
  command: CreateSourcingChatThreadCommand,
): Promise<CreateSourcingChatThreadResult> {
  const result = await port.createSourcingChatThread(command);
  switch (result.outcome) {
    case "created":
    case "replayed":
      if (
        result.strategyId === null ||
        result.threadNumber === null ||
        result.lockVersion === null
      ) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        lockVersion: result.lockVersion,
        ok: true,
        replayed: result.outcome === "replayed",
        strategyId: result.strategyId,
        threadNumber: result.threadNumber,
      });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "thread_limit":
      return Object.freeze({ error: workspaceThreadLimit, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}

export type RenameSourcingChatThreadCommand =
  RenameSourcingChatThreadPortCommand;

export type RenameSourcingChatThreadResult =
  | Readonly<{
      lockVersion: bigint;
      ok: true;
      strategyId: string;
      title: string;
    }>
  | Readonly<{
      error:
        | SourcingWorkspaceConflict
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceThreadArchived
        | SourcingWorkspaceThreadNotFound;
      ok: false;
    }>;

/** Rename an open thread on its lock; a stale lock is a conflict. */
export async function renameSourcingChatThread(
  port: SourcingWorkspacePort,
  command: RenameSourcingChatThreadCommand,
): Promise<RenameSourcingChatThreadResult> {
  const result = await port.renameSourcingChatThread(command);
  switch (result.outcome) {
    case "renamed":
      if (
        result.strategyId === null ||
        result.title === null ||
        result.lockVersion === null
      ) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        lockVersion: result.lockVersion,
        ok: true,
        strategyId: result.strategyId,
        title: result.title,
      });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "conflict":
      return Object.freeze({ error: workspaceConflict, ok: false });
    case "thread_archived":
      return Object.freeze({ error: workspaceThreadArchived, ok: false });
    case "thread_not_found":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}

export type ArchiveSourcingChatThreadCommand =
  ArchiveSourcingChatThreadPortCommand;

export type ArchiveSourcingChatThreadResult =
  | Readonly<{
      archivedAt: Date;
      lockVersion: bigint;
      ok: true;
      strategyId: string;
    }>
  | Readonly<{
      error:
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceRunActive
        | SourcingWorkspaceThreadNotFound
        | SourcingWorkspaceTurnInFlight;
      ok: false;
    }>;

/**
 * Archive an open thread. Refused while the thread has a chat turn or a
 * search in flight: archiving never cancels work.
 */
export async function archiveSourcingChatThread(
  port: SourcingWorkspacePort,
  command: ArchiveSourcingChatThreadCommand,
): Promise<ArchiveSourcingChatThreadResult> {
  const result = await port.archiveSourcingChatThread(command);
  switch (result.outcome) {
    case "archived":
      if (
        result.strategyId === null ||
        result.archivedAt === null ||
        result.lockVersion === null
      ) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        archivedAt: result.archivedAt,
        lockVersion: result.lockVersion,
        ok: true,
        strategyId: result.strategyId,
      });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "run_active":
      return Object.freeze({ error: workspaceRunActive, ok: false });
    case "turn_in_flight":
      return Object.freeze({ error: workspaceTurnInFlight, ok: false });
    case "thread_not_found":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}

export type RestoreSourcingChatThreadCommand =
  RestoreSourcingChatThreadPortCommand;

export type RestoreSourcingChatThreadResult =
  | Readonly<{ lockVersion: bigint; ok: true; strategyId: string }>
  | Readonly<{
      error:
        | SourcingWorkspaceConflict
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceThreadLimit
        | SourcingWorkspaceThreadNotFound;
      ok: false;
    }>;

/**
 * Reopen an archived thread, refused above ten open threads. A thread an agent
 * chat opened is also refused, as a conflict, once that chat has opened a newer
 * thread for the Role: a chat keeps one open thread per Role.
 */
export async function restoreSourcingChatThread(
  port: SourcingWorkspacePort,
  command: RestoreSourcingChatThreadCommand,
): Promise<RestoreSourcingChatThreadResult> {
  const result = await port.restoreSourcingChatThread(command);
  switch (result.outcome) {
    case "restored":
      if (result.strategyId === null || result.lockVersion === null) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        lockVersion: result.lockVersion,
        ok: true,
        strategyId: result.strategyId,
      });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "thread_limit":
      return Object.freeze({ error: workspaceThreadLimit, ok: false });
    case "thread_not_found":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
    case "conversation_thread_open":
      return Object.freeze({ error: workspaceConflict, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}
