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
  type SourcingChatTurnEstimate,
} from "@provena/contracts";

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
  failureCode: string | null;
  id: string;
  queryVariantCap: number | null;
  runNumber: number;
  source: SourcingSearchRunSource;
  status: SourcingRunSummarySnapshot["status"];
  strategyVersionId: string;
}>;

/**
 * PRO-489. The run whose candidate cards the chat shows. Only the chat's newest
 * search run has cards in release 1: a continuation carries the earlier run's
 * rows forward, so the cards of a superseded run would only repeat them.
 * `turnId` is the newest status turn written for the run, the transcript entry
 * the cards hang on and the turn a decision on a card is recorded against; it is
 * null for a run with no status turn (one searched before the Exa chat, or one
 * whose completion wrote none), whose cards follow the last turn.
 */
export type SourcingCardsRunView = Readonly<{
  runId: string;
  strategyVersionId: string;
  turnId: string | null;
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
  /** S4 (PRO-304). The bundle this turn itself asked instead of guessing, or
   * null. */
  questions: readonly SourcingChatQuestionView[] | null;
  status: SourcingChatTurnSnapshot["status"];
  /** F12 (PRO-262). Every page this turn's hosted `web_search` rounds
   * consulted; empty when no search ran. */
  webSources: readonly SourcingChatWebSourceView[];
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
  /** The pending or processing turn of the viewed chat; null when none. */
  activeTurn: SourcingActiveTurnView | null;
  /** PRO-489. The run whose candidate cards the transcript shows; null while
   * the newest run has none to show (still searching, stopped, failed). */
  cardsRun: SourcingCardsRunView | null;
  /** PRO-327. The Role's one active search wherever it lives; null when none. */
  activeRun: SourcingActiveRunView | null;
  brainApproved: boolean;
  currentVersionId: string | null;
  /** True while any turn of the viewed chat is pending or processing: the
   * composer stays closed. */
  hasActiveTurn: boolean;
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

function toLatestRunView(
  run: SourcingRunSummarySnapshot | null,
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
    failureCode: run.failureCode,
    id: run.id,
    queryVariantCap: run.queryVariantCap,
    runNumber: run.runNumber,
    source: run.source,
    status: run.status,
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

/** The cards of the newest run and the status turn they hang on. */
function toCardsRun(
  snapshot: SourcingWorkspaceSnapshot,
): SourcingCardsRunView | null {
  const run = snapshot.latestRun;
  if (run === null || !showsCards(run)) return null;
  const host = snapshot.turns.findLast(
    (turn) =>
      turn.kind === "message" &&
      turn.turnIntent === "system" &&
      turn.components.some(
        (component) =>
          component.kind === "run_status" && component.runId === run.id,
      ),
  );
  return Object.freeze({
    runId: run.id,
    strategyVersionId: run.strategyVersionId,
    turnId: host?.id ?? null,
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
    questions: toQuestionsView(turn.questions),
    status: turn.status,
    webSources: Object.freeze(
      turn.webSources.map((source) =>
        Object.freeze({ title: source.title, url: source.url }),
      ),
    ),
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

export function toSourcingWorkspaceView(
  snapshot: SourcingWorkspaceSnapshot,
  roleId: string,
  options: Readonly<{ threadNotFound?: boolean }> = {},
): SourcingWorkspaceView {
  const storedSpec = snapshot.currentVersion?.spec ?? null;
  const cardsRun = toCardsRun(snapshot);
  const turns = Object.freeze(
    // An analysis is not conversation: no surface asks for one any more, and
    // one left from before only keeps the thread busy while it runs.
    snapshot.turns
      .filter((turn) => turn.kind === "message")
      .map(toTurnView)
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
    activeRun,
    cardsRun,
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
    latestRun: toLatestRunView(snapshot.latestRun),
    locked:
      (storedSpec !== null && !isSourcingChecklistV2Spec(storedSpec)) ||
      viewedThread?.newestRunSource === "crust_search",
    lockVersion: snapshot.lockVersion?.toString() ?? null,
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
