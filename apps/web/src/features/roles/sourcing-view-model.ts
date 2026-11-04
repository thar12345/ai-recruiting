import {
  type SourcingChatTurnComponent,
  type SourcingChatStoredTurnIntent,
  type SourcingChatTurnSnapshot,
  type SourcingRunSummarySnapshot,
  type SourcingSearchRunSource,
  type SourcingStrategyVersionSource,
  type SourcingWorkspaceSnapshot,
} from "@provena/application";
import {
  isSourcingChecklistV2Spec,
  type SourcingChatQuestion,
  type SourcingChatResolvedAnswer,
  type SourcingChatRunStatusCode,
  type SourcingChatTurnEstimate,
  type SourcingScanStopReason,
} from "@provena/contracts";

import type { LinkedInImportDisplay } from "@/features/roles/linkedin-import-view-model";

/**
 * Server-computed view model for the Sourcing tab. The chat is the whole tab:
 * the view carries the chat list, the transcript and the few facts the
 * composer and the status poller need, as plain data a client component can
 * render. `en.json` owns every word the Member reads.
 */

export type SourcingVersionMetaView = Readonly<{
  createdAt: string;
  createdByName: string | null;
  source: SourcingStrategyVersionSource;
  versionNumber: number;
}>;

/** PRO-327. Why New chat is disabled: the Role already has ten open chats. */
export type SourcingThreadsBlockedReason = "limit_reached";

/** PRO-327. One chat of the Role as the chat list shows it. */
export type SourcingThreadView = Readonly<{
  approved: boolean;
  archivedAt: string | null;
  archivedByName: string | null;
  hasActiveTurn: boolean;
  id: string;
  lastActivityAt: string;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  lockVersion: string;
  /** PRO-481. The source of the chat's newest search run; null before any
   * search. */
  newestRunSource: SourcingSearchRunSource | null;
  /** True while the chat has a turn in flight or owns the Role's active
   * search: the list marks it as working. */
  running: boolean;
  threadNumber: number;
  /** Null until the first message names the chat; the list reads "New chat". */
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

/** The Role's newest search run in the viewed chat, of any status, with what
 * it spent. The run status component reads it. */
export type SourcingLatestRunView = Readonly<{
  /** PRO-489. Matches and near misses together, which is how many candidate
   * cards the run shows; null until the run has banded its rows. */
  cardCount: number | null;
  completedAt: string | null;
  /** PRO-481. Dollar cost so far and its cap, in millionths of a dollar. */
  costCapMicroUsd: number | null;
  costMicroUsd: number;
  createdAt: string;
  /** The most recent evaluation job of a run that failed scoring, which the
   * repair names so it only acts on the state the Member saw; null otherwise. */
  evaluationJobId: string | null;
  failureCode: string | null;
  /** Whether Find more may continue this run: the snapshot's own hint. */
  findMoreAvailable: boolean;
  id: string;
  queryVariantCap: number | null;
  runNumber: number;
  source: SourcingSearchRunSource;
  status: SourcingRunSummarySnapshot["status"];
  stopReason: SourcingScanStopReason | null;
  strategyVersionId: string;
}>;

/**
 * PRO-489. The chat's newest search run, whose candidate cards the chat always
 * shows when it has results. `turnId` is the newest status turn written for the
 * run, the transcript entry the cards hang on and the turn a decision on a card
 * is recorded against; it is null for a run with no status turn in the
 * transcript's window (one searched before the Exa chat, one whose completion
 * wrote none, or one more than twenty turns back), whose cards follow the last
 * turn. `banded` says the run's rows carry Match and Near-miss bands, so the
 * first read asks for the matches rather than for every row.
 */
export type SourcingCardsRunView = Readonly<{
  banded: boolean;
  runId: string;
  strategyVersionId: string;
  turnId: string | null;
}>;

/**
 * PRO-489. An earlier search of the chat that still has candidates to decide: a
 * refinement on a new version copies nothing forward, and a newer search that is
 * running or failed hides the older one's cards. Its cards are read only when the
 * Member opens the group.
 */
export type SourcingEarlierCardsRunView = Readonly<{
  runId: string;
  runNumber: number;
  /** Where the group sits: the run's newest status turn, or null when the
   * window holds none and the group follows the last turn. */
  turnId: string | null;
  undecidedCount: number;
}>;

/**
 * PRO-491. One LinkedIn import into the viewed chat: its URLs and what became
 * of each, and the run its imported profiles are cards of. It hangs on no turn
 * (an import writes no status turn), so the transcript places it by the time
 * it was requested.
 */
export type SourcingImportEntryView = LinkedInImportDisplay;

/**
 * The inline activation facts the proposal card needs to approve a draft Role
 * in the same action, as the page read them. `unavailable` means the read
 * failed: the card cannot tell whether the Role is a draft, so it will not
 * approve rather than guess.
 */
export type SourcingActivationView =
  | Readonly<{
      status: "ready";
      roleLockVersion: string;
      roleStatus: "active" | "archived" | "draft" | "paused";
      /** The zone the Role already stores; null until activation stores one. */
      timeZone: string | null;
    }>
  | Readonly<{ status: "unavailable" }>;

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

/** S4 (PRO-304). One bundled clarifying question an older turn's agent asked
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

/**
 * One entry of the transcript. A Member's message and the agent's reply to it
 * are one turn; a system turn (a run's lifecycle) has no Member message and
 * only components. A turn written before the Exa chat has no components and an
 * envelope of five or less: its extras read as they always did, read-only.
 */
export type SourcingChatTurnView = Readonly<{
  agentReply: string | null;
  /** S4 (PRO-304). This turn's own resolved answers to an earlier bundle, or
   * null for an ordinary message or a first message that asked its own
   * bundle. */
  answers: readonly SourcingChatAnswerView[] | null;
  /** At most eight; empty until the agent has answered. */
  assumptions: readonly string[];
  /** PRO-481. The generative components, in order; empty for an older turn. */
  components: readonly SourcingChatTurnComponent[];
  /** PRO-481. What the turn spent, in millionths of a dollar. */
  costMicroUsd: number;
  createdAt: string;
  /** PRO-481. The envelope version that wrote the turn; null before the Exa
   * chat. */
  envelopeVersion: number | null;
  /** S4 (PRO-304). Non-null only when this turn's last successful
   * `estimate_checklist` call's compiled filters still matched the final
   * saved spec's own. */
  estimate: SourcingChatEstimateView | null;
  errorCode: string | null;
  id: string;
  /** PRO-481. What the turn is; null for a turn written before the Exa chat. */
  intent: SourcingChatStoredTurnIntent | null;
  /** Pending or processing: the composer stays closed until this settles. */
  isActive: boolean;
  /** True for a line the code wrote, which no Member sent. */
  isSystem: boolean;
  /** Null only for a system turn. */
  memberMessage: string | null;
  /** F9 (PRO-259). Non-null only when a preview_people call this turn was
   * kept -- its compiled filters matched the final saved spec's own. */
  preview: SourcingChatPreviewView | null;
  /** The looking_up label's bounded query-name detail; null otherwise. */
  progressDetail: string | null;
  progressLabel: string;
  /** PRO-488. Where a proposal turn's card stands, or null for a turn that
   * carries no proposal. */
  proposalState: SourcingProposalState | null;
  /** PRO-488. This proposal's place among the transcript's proposals, from
   * one; null for a turn that carries none. */
  proposalNumber: number | null;
  /** S4 (PRO-304). The bundle this turn itself asked instead of guessing, or
   * null. */
  questions: readonly SourcingChatQuestionView[] | null;
  /** PRO-488. The strategy version the turn produced; null for a turn that
   * wrote none. The proposal card approves exactly this one. */
  resultVersionId: string | null;
  /** PRO-488. True on an approved proposal whose version has no search: none
   * was ever started, or the one started was stopped. The card then offers to
   * start it, so an approval a later step could not follow is never stranded. */
  searchStartable: boolean;
  /** PRO-488. The run a system turn reports, merged across every entry the
   * run wrote; non-null only on the last system turn of that run, which is
   * the only one the transcript draws. */
  runStatus: SourcingRunStatusView | null;
  status: SourcingChatTurnSnapshot["status"];
  /** F12 (PRO-262). Every page this turn's hosted `web_search` rounds
   * consulted; empty when no search ran. */
  webSources: readonly SourcingChatWebSourceView[];
}>;

/**
 * PRO-488. Where a proposal card stands against the thread's versions.
 * `approved` and `pending` are the thread's current version; `superseded` is a
 * card a newer proposal in the transcript replaced; `stale` is a card whose
 * version is no longer current and has no newer proposal on the page.
 */
export type SourcingProposalState =
  "approved" | "pending" | "stale" | "superseded";

/** PRO-488. One row of a run's progress. */
export type SourcingRunStatusStepView = Readonly<{
  code: SourcingChatRunStatusCode;
  detailCount: number | null;
  /** True for the step the run is on right now; a finished step is ticked. */
  inFlight: boolean;
}>;

/**
 * PRO-488. How a run stands. `in_progress` is a queued, running or evaluating
 * run. `ended` is an older run a later one replaced: its rows are history and
 * it shows no outcome of its own. `stopped` is a run the Member stopped, which
 * is never the thread's newest run and records no entry, so it is read from the
 * run being neither active nor the newest one.
 */
export type SourcingRunOutcome =
  "completed" | "ended" | "failed" | "in_progress" | "stopped";

/** PRO-488. The facts of the run itself, present only for the thread's newest
 * run, which is the only one the snapshot describes. */
export type SourcingRunStatusRunView = Readonly<{
  costCapMicroUsd: number | null;
  costMicroUsd: number;
  /** The evaluation job a scoring repair names; null when none. */
  evaluationJobId: string | null;
  failureCode: string | null;
  findMoreAvailable: boolean;
  status: SourcingRunSummarySnapshot["status"];
  stopReason: SourcingScanStopReason | null;
}>;

export type SourcingRunStatusView = Readonly<{
  outcome: SourcingRunOutcome;
  run: SourcingRunStatusRunView | null;
  runId: string;
  /** Whether Stop search applies: the Role's active search is this run and is
   * queued, running or being judged. */
  stoppable: boolean;
  steps: readonly SourcingRunStatusStepView[];
}>;

/** The viewed chat's pending or processing turn of any kind, with what the
 * status row and the poller read. An analysis left from before the Exa chat is
 * not in the transcript, but it keeps the composer closed while it runs, so it
 * is the active turn all the same. */
export type SourcingActiveTurnView = Readonly<{
  id: string;
  progressDetail: string | null;
  progressLabel: string;
  status: SourcingChatTurnSnapshot["status"];
}>;

export type SourcingWorkspaceView = Readonly<{
  /** PRO-488. What the proposal card needs to activate a draft Role. */
  activation: SourcingActivationView;
  /** The pending or processing turn of the viewed chat; null when none. */
  activeTurn: SourcingActiveTurnView | null;
  /** PRO-489. The run whose candidate cards the transcript shows; null while
   * the newest run has none to show (still searching, stopped, failed). */
  cardsRun: SourcingCardsRunView | null;
  /** PRO-489. Earlier searches of the chat with undecided candidates, oldest
   * first; never the newest run, which `cardsRun` names. */
  earlierCards: readonly SourcingEarlierCardsRunView[];
  /** PRO-327. The Role's one active search wherever it lives; null when none. */
  activeRun: SourcingActiveRunView | null;
  brainApproved: boolean;
  currentVersionId: string | null;
  /** True while any turn of the viewed chat is pending or processing: the
   * composer stays closed. */
  hasActiveTurn: boolean;
  /** PRO-491. The viewed chat's LinkedIn imports, oldest first. */
  imports: readonly SourcingImportEntryView[];
  /** PRO-488. The version the approval pointer names; null while none is
   * approved. */
  latestApprovedVersionId: string | null;
  /** Null until any search has been requested in the viewed chat. */
  latestRun: SourcingLatestRunView | null;
  /**
   * PRO-481 (D9). True when the viewed chat is read-only because it was made
   * with the previous search: its current strategy is not a checklist v2 spec,
   * or its newest search run is a `crust_search` run. It is the rule
   * `claim_sourcing_chat_turn_v2` applies, so a thread that reads locked here is
   * one the worker would not answer either.
   */
  locked: boolean;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  lockVersion: string | null;
  /** PRO-488. The viewed chat's search that is under way before the worker has
   * written its first entry; null otherwise. */
  pendingRunStatus: SourcingRunStatusView | null;
  roleId: string;
  /** Whether a search is currently running against this Role. */
  runActive: boolean;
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
  versionMeta: SourcingVersionMetaView | null;
}>;

/**
 * Whether Find more may continue the run: the workspace's own `findMore` hint,
 * which the request door's rules back. For an Exa run that is a completed run of
 * the approved current version whose cursor still holds a variant of its plan;
 * the dollar cap a run stopped at does not decide it, because a continuation is
 * a new run with a cap of its own.
 */
function findMoreOffered(run: SourcingRunSummarySnapshot): boolean {
  return run.findMore.available;
}

function toLatestRunView(
  run: SourcingRunSummarySnapshot | null,
  evaluationJobId: string | null,
): SourcingLatestRunView | null {
  if (run === null) return null;
  return Object.freeze({
    cardCount:
      run.matchCount === null || run.nearMissCount === null
        ? null
        : run.matchCount + run.nearMissCount,
    completedAt: run.completedAt?.toISOString() ?? null,
    costCapMicroUsd: run.costCapMicroUsd,
    costMicroUsd: run.costMicroUsd,
    createdAt: run.createdAt.toISOString(),
    evaluationJobId,
    failureCode: run.failureCode,
    findMoreAvailable: findMoreOffered(run),
    id: run.id,
    queryVariantCap: run.queryVariantCap,
    runNumber: run.runNumber,
    source: run.source,
    status: run.status,
    stopReason: run.stopReason,
    strategyVersionId: run.strategyVersionId,
  });
}

const activeTurnStatuses = Object.freeze(["pending", "processing"] as const);

/**
 * Whether a run's results are readable: the states the results door answers
 * for. A run still scanning has none yet, a stopped or cancelled one never
 * will, and a run that failed for any reason but unfinished judgement keeps
 * nothing to decide.
 */
function showsCards(run: SourcingRunSummarySnapshot): boolean {
  return (
    run.status === "completed" ||
    run.status === "evaluating" ||
    (run.status === "failed" &&
      run.failureCode === "sourcing_scoring_incomplete")
  );
}

/** The newest status turn written for a run, which its cards hang on. */
function hostTurnId(
  snapshot: SourcingWorkspaceSnapshot,
  runId: string,
): string | null {
  return (
    snapshot.turns.findLast(
      (turn) =>
        turn.kind === "message" &&
        turn.turnIntent === "system" &&
        turn.components.some(
          (component) =>
            component.kind === "run_status" && component.runId === runId,
        ),
    )?.id ?? null
  );
}

/** The cards of the newest run and the status turn they hang on. */
function toCardsRun(
  snapshot: SourcingWorkspaceSnapshot,
): SourcingCardsRunView | null {
  const run = snapshot.latestRun;
  if (run === null || !showsCards(run)) return null;
  return Object.freeze({
    banded:
      run.resultMatchCount + run.resultNearMissCount + (run.hiddenCount ?? 0) >
      0,
    runId: run.id,
    strategyVersionId: run.strategyVersionId,
    turnId: hostTurnId(snapshot, run.id),
  });
}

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
  return Object.freeze({
    agentReply: turn.agentReply,
    answers: toAnswersView(turn.answers),
    assumptions: turn.assumptions,
    components: turn.components,
    costMicroUsd: turn.costMicroUsd,
    createdAt: turn.createdAt.toISOString(),
    envelopeVersion: turn.envelopeVersion,
    estimate: toEstimateView(turn.estimate),
    errorCode: turn.errorCode,
    id: turn.id,
    intent: turn.turnIntent,
    isActive: (activeTurnStatuses as readonly string[]).includes(turn.status),
    isSystem: turn.turnIntent === "system",
    memberMessage: turn.memberMessage,
    preview: toPreviewView(turn.preview),
    progressDetail: turn.progressDetail,
    progressLabel: turn.progressLabel,
    proposalNumber: null,
    proposalState: null,
    questions: toQuestionsView(turn.questions),
    resultVersionId: turn.resultVersionId,
    runStatus: null,
    searchStartable: false,
    status: turn.status,
    webSources: Object.freeze(
      turn.webSources.map((source) =>
        Object.freeze({ title: source.title, url: source.url }),
      ),
    ),
  });
}

function carriesProposal(turn: SourcingChatTurnView): boolean {
  return (
    turn.status === "succeeded" &&
    turn.components.some((component) => component.kind === "proposal")
  );
}

/**
 * PRO-488. Each proposal turn's card state, from the thread's versions and the
 * proposals that follow it. A newer proposal in the transcript replaces an
 * older card whatever its version; otherwise the card is the current version,
 * approved when the approval pointer names it, or it is stale.
 */
function withProposalStates(
  turns: readonly SourcingChatTurnView[],
  snapshot: SourcingWorkspaceSnapshot,
): readonly SourcingChatTurnView[] {
  const { currentVersionId, latestApprovedVersionId } = snapshot;
  const proposalIndexes = turns.flatMap((turn, index) =>
    carriesProposal(turn) ? [index] : [],
  );
  const lastProposalIndex = proposalIndexes.at(-1) ?? -1;
  return turns.map((turn, index) => {
    if (!carriesProposal(turn)) return turn;
    const isCurrent =
      turn.resultVersionId !== null &&
      turn.resultVersionId === currentVersionId;
    const proposalState: SourcingProposalState =
      index < lastProposalIndex
        ? "superseded"
        : !isCurrent
          ? "stale"
          : latestApprovedVersionId === turn.resultVersionId
            ? "approved"
            : "pending";
    // A stopped search is never the newest, so a version whose only search was
    // stopped has none the snapshot knows of.
    const searchStartable =
      proposalState === "approved" &&
      snapshot.activeRun === null &&
      (snapshot.latestRun === null ||
        snapshot.latestRun.strategyVersionId !== turn.resultVersionId);
    return Object.freeze({
      ...turn,
      proposalNumber: proposalIndexes.indexOf(index) + 1,
      proposalState,
      searchStartable,
    });
  });
}

const terminalRunStatusCodes: ReadonlySet<SourcingChatRunStatusCode> = new Set([
  "done",
  "failed",
  "stopped",
]);

const stoppableRunStatuses: ReadonlySet<string> = new Set([
  "evaluating",
  "queued",
  "running",
]);

function runStatusRunId(turn: SourcingChatTurnView): string | null {
  if (!turn.isSystem) return null;
  const component = turn.components.find(
    (candidate) => candidate.kind === "run_status",
  );
  return component === undefined || component.kind !== "run_status"
    ? null
    : component.runId;
}

/** The entries a run wrote, merged in the order they were written: a step that
 * repeats (a profile count that moved) keeps its place and takes the newer
 * count. Terminal entries are not rows; the run's outcome says how it ended. */
function mergedRunSteps(
  entries: readonly SourcingChatTurnView[],
): readonly Readonly<{
  code: SourcingChatRunStatusCode;
  detailCount: number | null;
}>[] {
  const merged = new Map<
    SourcingChatRunStatusCode,
    { code: SourcingChatRunStatusCode; detailCount: number | null }
  >();
  for (const entry of entries) {
    for (const component of entry.components) {
      if (component.kind !== "run_status") continue;
      for (const step of component.steps) {
        const existing = merged.get(step.code);
        if (existing === undefined) {
          merged.set(step.code, {
            code: step.code,
            detailCount: step.detailCount,
          });
        } else if (step.detailCount !== null) {
          existing.detailCount = step.detailCount;
        }
      }
    }
  }
  return Array.from(merged.values());
}

function outcomeFromNewestRun(
  run: SourcingRunSummarySnapshot,
  isActive: boolean,
): SourcingRunOutcome {
  if (isActive) return "in_progress";
  if (run.failureCode !== null || run.status === "failed") return "failed";
  switch (run.status) {
    case "cancelled":
      return "stopped";
    case "completed":
    case "partially_completed":
      return "completed";
    case "evaluating":
    case "queued":
    case "running":
      return "in_progress";
  }
}

function outcomeFromEntries(
  codes: ReadonlySet<SourcingChatRunStatusCode>,
  firstEntryAt: string,
  latestRun: SourcingRunSummarySnapshot | null,
): SourcingRunOutcome {
  if (codes.has("failed")) return "failed";
  if (codes.has("stopped")) return "stopped";
  if (codes.has("done")) return "completed";
  // The snapshot describes the newest run that was not stopped, so a run that
  // is neither it nor active is older than it, or was stopped. One whose first
  // entry came before the newest run was requested ended before it began and
  // read as ended, whatever became of the newer one. One whose first entry came
  // after it was requested later than every run the snapshot knows, and could
  // only have left the snapshot by being stopped.
  return latestRun !== null && new Date(firstEntryAt) <= latestRun.createdAt
    ? "ended"
    : "stopped";
}

/**
 * PRO-488. Groups the system turns by the run they report, merges each run's
 * entries into one view and keeps it on the run's last turn; the run's earlier
 * turns leave the transcript. The terminal state comes from the snapshot's own
 * records where they describe the run, and from the entries otherwise.
 */
function withRunStatuses(
  turns: readonly SourcingChatTurnView[],
  snapshot: SourcingWorkspaceSnapshot,
  evaluationJobId: string | null,
): readonly SourcingChatTurnView[] {
  const { activeRun, latestRun } = snapshot;
  const entriesByRun = new Map<string, SourcingChatTurnView[]>();
  for (const turn of turns) {
    const runId = runStatusRunId(turn);
    if (runId === null) continue;
    entriesByRun.set(runId, [...(entriesByRun.get(runId) ?? []), turn]);
  }
  if (entriesByRun.size === 0) return turns;

  const lastTurnOfRun = new Map<string, string>();
  for (const [runId, entries] of entriesByRun) {
    lastTurnOfRun.set(runId, entries[entries.length - 1]!.id);
  }

  const views = new Map<string, SourcingRunStatusView>();
  for (const [runId, entries] of entriesByRun) {
    const allSteps = mergedRunSteps(entries);
    const codes = new Set(allSteps.map((step) => step.code));
    const isActiveRun = activeRun?.runId === runId;
    const isNewestRun = latestRun?.id === runId;
    const outcome = isNewestRun
      ? outcomeFromNewestRun(latestRun, isActiveRun)
      : isActiveRun
        ? "in_progress"
        : outcomeFromEntries(codes, entries[0]!.createdAt, latestRun);
    const rows = allSteps.filter(
      (step) => !terminalRunStatusCodes.has(step.code),
    );
    const stoppable =
      isActiveRun &&
      activeRun !== null &&
      stoppableRunStatuses.has(activeRun.status);
    views.set(
      runId,
      Object.freeze({
        outcome,
        run: isNewestRun
          ? Object.freeze({
              costCapMicroUsd: latestRun.costCapMicroUsd,
              costMicroUsd: latestRun.costMicroUsd,
              evaluationJobId,
              failureCode: latestRun.failureCode,
              findMoreAvailable: findMoreOffered(latestRun),
              status: latestRun.status,
              stopReason: latestRun.stopReason,
            })
          : null,
        runId,
        steps: Object.freeze(
          rows.map((step, index) =>
            Object.freeze({
              code: step.code,
              detailCount: step.detailCount,
              inFlight: outcome === "in_progress" && index === rows.length - 1,
            }),
          ),
        ),
        stoppable,
      }),
    );
  }

  return turns.flatMap((turn) => {
    const runId = runStatusRunId(turn);
    if (runId === null) return [turn];
    if (lastTurnOfRun.get(runId) !== turn.id) return [];
    return [Object.freeze({ ...turn, runStatus: views.get(runId) ?? null })];
  });
}

/**
 * PRO-488. The viewed chat's newest search when the transcript has no entry of
 * its own for it: one the Member just started, which the worker has not written
 * a line for yet and which can be stopped, or one that failed before the worker
 * ever claimed it, which has nothing to say but how it failed and can be tried
 * again. Null once an entry exists, and for a search that is none of those.
 */
function pendingRunStatus(
  turns: readonly SourcingChatTurnView[],
  snapshot: SourcingWorkspaceSnapshot,
  evaluationJobId: string | null,
): SourcingRunStatusView | null {
  const { activeRun, latestRun, strategyId } = snapshot;
  const runView = (run: SourcingRunSummarySnapshot) =>
    Object.freeze({
      costCapMicroUsd: run.costCapMicroUsd,
      costMicroUsd: run.costMicroUsd,
      evaluationJobId,
      failureCode: run.failureCode,
      findMoreAvailable: findMoreOffered(run),
      status: run.status,
      stopReason: run.stopReason,
    });
  if (activeRun !== null && activeRun.strategyId === strategyId) {
    if (turns.some((turn) => runStatusRunId(turn) === activeRun.runId)) {
      return null;
    }
    return Object.freeze({
      outcome: "in_progress" as const,
      run: latestRun?.id === activeRun.runId ? runView(latestRun) : null,
      runId: activeRun.runId,
      steps: Object.freeze([
        Object.freeze({
          code: "searching" as const,
          detailCount: null,
          inFlight: true,
        }),
      ]),
      stoppable: stoppableRunStatuses.has(activeRun.status),
    });
  }
  if (
    latestRun === null ||
    latestRun.source !== "exa_search" ||
    outcomeFromNewestRun(latestRun, false) !== "failed" ||
    turns.some((turn) => runStatusRunId(turn) === latestRun.id)
  ) {
    return null;
  }
  return Object.freeze({
    outcome: "failed" as const,
    run: runView(latestRun),
    runId: latestRun.id,
    steps: Object.freeze([]),
    stoppable: false,
  });
}

function toThreadView(
  thread: SourcingWorkspaceSnapshot["threads"][number],
  activeRunStrategyId: string | null,
): SourcingThreadView {
  return Object.freeze({
    approved: thread.approved,
    archivedAt: thread.archivedAt?.toISOString() ?? null,
    archivedByName: thread.archivedByName,
    hasActiveTurn: thread.hasActiveTurn,
    id: thread.id,
    lastActivityAt: thread.lastActivityAt.toISOString(),
    lockVersion: thread.lockVersion.toString(),
    newestRunSource: thread.newestRunSource,
    running: thread.hasActiveTurn || thread.id === activeRunStrategyId,
    threadNumber: thread.threadNumber,
    title: thread.title,
  });
}

const noImports: readonly SourcingImportEntryView[] = Object.freeze([]);

/**
 * PRO-481 (D9). Whether the chat is read-only because it was made with the
 * previous search: its current strategy is not a checklist v2 spec, or its
 * newest search run is a `crust_search` run. The view and the import action
 * both read it here, so a chat that reads locked is one an import is refused
 * for too, however the request arrives.
 */
export function isSourcingThreadLocked(
  snapshot: SourcingWorkspaceSnapshot,
): boolean {
  const storedSpec = snapshot.currentVersion?.spec ?? null;
  const viewedThread =
    snapshot.threads.find((thread) => thread.id === snapshot.strategyId) ??
    null;
  return (
    (storedSpec !== null && !isSourcingChecklistV2Spec(storedSpec)) ||
    viewedThread?.newestRunSource === "crust_search"
  );
}

/**
 * PRO-491. The view with the Role's imports that belong to the viewed chat.
 * Their runs leave `earlierCards`, so an import's candidates are drawn once,
 * with the import.
 */
export function withSourcingImports(
  view: SourcingWorkspaceView,
  imports: readonly LinkedInImportDisplay[],
): SourcingWorkspaceView {
  const mine = imports
    .filter((entry) => entry.strategyId === view.threadId)
    .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));
  if (mine.length === 0) return view;
  const importRunIds = new Set(mine.map((entry) => entry.runId));
  return Object.freeze({
    ...view,
    earlierCards: Object.freeze(
      view.earlierCards.filter((run) => !importRunIds.has(run.runId)),
    ),
    imports: Object.freeze(mine),
  });
}

/** One place in the transcript: a turn, or an import between turns. */
export type SourcingTranscriptItem =
  | Readonly<{ kind: "import"; entry: SourcingImportEntryView }>
  | Readonly<{ kind: "turn"; turn: SourcingChatTurnView }>;

/**
 * PRO-491. The transcript in the order things were asked: an import sits
 * before the first turn created after it, and after every turn when none was.
 * Both lists are already oldest first.
 */
export function interleaveSourcingImports(
  turns: readonly SourcingChatTurnView[],
  imports: readonly SourcingImportEntryView[],
): readonly SourcingTranscriptItem[] {
  const items: SourcingTranscriptItem[] = [];
  let next = 0;
  for (const turn of turns) {
    while (
      next < imports.length &&
      imports[next]!.createdAt <= turn.createdAt
    ) {
      items.push({ entry: imports[next]!, kind: "import" });
      next += 1;
    }
    items.push({ kind: "turn", turn });
  }
  for (; next < imports.length; next += 1) {
    items.push({ entry: imports[next]!, kind: "import" });
  }
  return Object.freeze(items);
}

const unavailableActivation: SourcingActivationView = Object.freeze({
  status: "unavailable",
});

/** PRO-488. The view with the activation facts the page read beside it. */
export function withSourcingActivation(
  view: SourcingWorkspaceView,
  activation: SourcingActivationView,
): SourcingWorkspaceView {
  return Object.freeze({ ...view, activation });
}

export function toSourcingWorkspaceView(
  snapshot: SourcingWorkspaceSnapshot,
  roleId: string,
  options: Readonly<{
    /** The evaluation job a scoring repair names, read only for a run that
     * failed scoring. */
    evaluationJobId?: string | null;
    /** PRO-489. The chat's earlier completed searches that still have
     * candidates to decide, as the unfinished-reviews door lists them. */
    earlierRuns?: readonly Readonly<{
      runId: string;
      runNumber: number;
      undecidedCount: number;
    }>[];
    threadNotFound?: boolean;
  }> = {},
): SourcingWorkspaceView {
  const cardsRun = toCardsRun(snapshot);
  const evaluationJobId = options.evaluationJobId ?? null;
  const conversation = snapshot.turns
    // An analysis is not conversation: no surface asks for one any more, and
    // one left from before only keeps the thread busy while it runs.
    .filter((turn) => turn.kind === "message")
    .map(toTurnView)
    // PRO-489: the cards hang on the run's newest status turn, which is the one
    // entry the run's merged status keeps in the transcript.
    .map((turn) =>
      cardsRun === null || turn.id !== cardsRun.turnId
        ? turn
        : Object.freeze({
            ...turn,
            components: Object.freeze([
              ...turn.components,
              {
                kind: "candidate_cards" as const,
                runId: cardsRun.runId,
                strategyVersionId: cardsRun.strategyVersionId,
              },
            ]),
          }),
    );
  const turns = Object.freeze(
    withRunStatuses(
      withProposalStates(conversation, snapshot),
      snapshot,
      evaluationJobId,
    ),
  );
  const activeRunStrategyId = snapshot.activeRun?.strategyId ?? null;
  const threads = Object.freeze(
    snapshot.threads.map((thread) => toThreadView(thread, activeRunStrategyId)),
  );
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

  const activeTurnSnapshot = snapshot.turns.find((turn) =>
    (activeTurnStatuses as readonly string[]).includes(turn.status),
  );

  return Object.freeze({
    activation: unavailableActivation,
    activeRun,
    cardsRun,
    earlierCards: Object.freeze(
      (options.earlierRuns ?? [])
        .filter((run) => run.runId !== snapshot.latestRun?.id)
        .toSorted((left, right) => left.runNumber - right.runNumber)
        .map((run) =>
          Object.freeze({
            runId: run.runId,
            runNumber: run.runNumber,
            turnId: hostTurnId(snapshot, run.runId),
            undecidedCount: run.undecidedCount,
          }),
        ),
    ),
    activeTurn:
      activeTurnSnapshot === undefined
        ? null
        : Object.freeze({
            id: activeTurnSnapshot.id,
            progressDetail: activeTurnSnapshot.progressDetail,
            progressLabel: activeTurnSnapshot.progressLabel,
            status: activeTurnSnapshot.status,
          }),
    brainApproved: snapshot.roleBrainApproved,
    currentVersionId: snapshot.currentVersionId,
    hasActiveTurn:
      activeTurnSnapshot !== undefined || viewedThread?.hasActiveTurn === true,
    imports: noImports,
    latestApprovedVersionId: snapshot.latestApprovedVersionId,
    latestRun: toLatestRunView(snapshot.latestRun, evaluationJobId),
    locked: isSourcingThreadLocked(snapshot),
    lockVersion: snapshot.lockVersion?.toString() ?? null,
    pendingRunStatus: pendingRunStatus(turns, snapshot, evaluationJobId),
    roleId,
    runActive: snapshot.runActive,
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
