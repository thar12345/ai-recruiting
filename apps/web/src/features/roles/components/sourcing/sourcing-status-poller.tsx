"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";

import {
  sourcingStatusCountsSignature,
  sourcingStatusLive,
  sourcingStatusLiveSignature,
  sourcingStatusResponseSchema,
  sourcingStatusTransitionSignature,
  type SourcingStatusLive,
  type SourcingStatusResponse,
} from "@/features/roles/sourcing-status-contract";

/**
 * How often the loop asks, by how long it has been asking without a new watched
 * fact: every two seconds for the first eight minutes (what a search usually
 * takes), then it backs off, so a long Exa run keeps updating without a request
 * every two seconds for an hour.
 */
const pollSchedule: readonly Readonly<{
  everyMilliseconds: number;
  untilMilliseconds: number;
}>[] = [
  { everyMilliseconds: 2_000, untilMilliseconds: 8 * 60_000 },
  { everyMilliseconds: 5_000, untilMilliseconds: 20 * 60_000 },
];
const slowestPollIntervalMilliseconds = 10_000;
/** A run that polled this long with no new watched fact is stuck, not slow. */
const pollingCeilingMilliseconds = 2 * 60 * 60_000;
/** Counts that only moved (a scan page, a judge batch) refresh the route at
 * most this often; a transition refreshes at once. */
const countRefreshSpacingMilliseconds = 10_000;
const maximumStaleRefreshes = 3;
const memberLostStatuses: ReadonlySet<number> = new Set([401, 403, 404]);

function pollIntervalMilliseconds(polledMilliseconds: number): number {
  const stage = pollSchedule.find(
    ({ untilMilliseconds }) => polledMilliseconds < untilMilliseconds,
  );
  return stage?.everyMilliseconds ?? slowestPollIntervalMilliseconds;
}

/** The run the results show, as the render that registered it saw it. */
export type SourcingStatusRunRegistration = Readonly<{
  /** Whether the page shows the run as completed. */
  completed: boolean;
  evaluationJobId: string | null;
  /** The judgement passes the page shows still to come. */
  pendingJudgementCount: number;
  runId: string;
  status: string;
  /** A repair was asked for and the page has not seen its job yet. */
  waitingForRepair: boolean;
}>;

type PollerContext = Readonly<{
  acquireHold: () => () => void;
  /** True once the status route answered 401, 403 or 404: the Member no
   * longer sees this Role, so the page will not update until it is reloaded. */
  connectionLost: boolean;
  /** True once the poller gave up while the page still expects a change: it
   * polled for hours with nothing new, or the route did not answer as this
   * build expects (a deploy in between). The page will not update until it is
   * reloaded. */
  stalled: boolean;
  registerRun: (run: SourcingStatusRunRegistration | null) => void;
}>;

const SourcingStatusPollerContext = createContext<PollerContext | null>(null);

/** The figures the last answer carried that the page updates in place. They
 * have a context of their own so an answer re-renders only what shows them,
 * not every component that holds the poller or registers a run. */
const SourcingStatusLiveContext = createContext<SourcingStatusLive | null>(
  null,
);

/**
 * What the page shows of the live figures after an answer. A figure the answer
 * no longer carries (the turn finished, the run left the view) stays while the
 * render still shows that turn or run, so the thinking row and the spend line
 * do not fall back to the render's older values before the refresh lands.
 */
function mergeLive(
  previous: SourcingStatusLive | null,
  next: SourcingStatusLive,
  render: Readonly<{
    turn: SourcingStatusRender["turn"];
    viewedThreadRun: SourcingStatusRender["viewedThreadRun"];
  }>,
): SourcingStatusLive {
  const previousRun = previous?.viewedThreadRun ?? null;
  const previousTurn = previous?.viewedTurn ?? null;
  return {
    viewedThreadRun:
      next.viewedThreadRun === null &&
      previousRun !== null &&
      render.viewedThreadRun?.id === previousRun.id
        ? previousRun
        : next.viewedThreadRun,
    viewedTurn:
      next.viewedTurn === null &&
      previousTurn !== null &&
      render.turn?.id === previousTurn.id
        ? previousTurn
        : next.viewedTurn,
  };
}

function sameRegistration(
  a: SourcingStatusRunRegistration | null,
  b: SourcingStatusRunRegistration | null,
): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.runId === b.runId &&
      a.status === b.status &&
      a.completed === b.completed &&
      a.evaluationJobId === b.evaluationJobId &&
      a.pendingJudgementCount === b.pendingJudgementCount &&
      a.waitingForRepair === b.waitingForRepair)
  );
}

/** What the render shows of the facts the status carries. */
export type SourcingStatusRender = Readonly<{
  /** PRO-462. The Role's LinkedIn import in flight, as the page shows it. */
  activeImport: Readonly<{ id: string; status: string }> | null;
  activeRun: Readonly<{ id: string; status: string }> | null;
  currentVersionId: string | null;
  otherChatBusy: boolean;
  run: SourcingStatusRunRegistration | null;
  runActive: boolean;
  turn: Readonly<{ id: string; status: string }> | null;
  /** PRO-481. The viewed chat's newest search run, as the page shows it. */
  viewedThreadRun: Readonly<{
    /** PRO-489. Matches and near misses together; null until banded. */
    cardCount: number | null;
    id: string;
    source: string;
    status: string;
  }> | null;
}>;

/**
 * Whether the rendered page disagrees with the status on a fact the page
 * shows: work it still shows in flight that is over, work it does not show that
 * has begun, cards that became available, a new version, a run whose scoring
 * moved on or a repair it has not yet seen. Figures the page updates in place
 * (spend, a turn's progress) and counts that only move are the signatures'
 * business, not this comparison's.
 */
function differsFromRender(
  status: SourcingStatusResponse,
  render: SourcingStatusRender,
): boolean {
  if ((render.activeImport === null) !== (status.activeImport === null)) {
    return true;
  }
  if (
    render.activeImport !== null &&
    (status.activeImport?.id !== render.activeImport.id ||
      status.activeImport.status !== render.activeImport.status)
  ) {
    return true;
  }
  if (render.runActive !== (status.activeRun !== null)) return true;
  if (
    render.activeRun !== null &&
    (status.activeRun?.id !== render.activeRun.id ||
      status.activeRun.status !== render.activeRun.status)
  ) {
    return true;
  }
  const viewedRun = render.viewedThreadRun;
  if ((viewedRun === null) !== (status.viewedThreadRun === null)) return true;
  if (
    viewedRun !== null &&
    status.viewedThreadRun !== null &&
    (status.viewedThreadRun.id !== viewedRun.id ||
      status.viewedThreadRun.status !== viewedRun.status ||
      status.viewedThreadRun.source !== viewedRun.source ||
      (status.viewedThreadRun.cardCount === null) !==
        (viewedRun.cardCount === null))
  ) {
    return true;
  }
  if (render.otherChatBusy !== status.otherThreadTurnActive) return true;
  if (render.currentVersionId !== status.viewedThreadCurrentVersionId) {
    return true;
  }
  const { turn } = render;
  const viewed = status.viewedTurn;
  if ((turn === null) !== (viewed === null)) return true;
  if (
    turn !== null &&
    viewed !== null &&
    (turn.id !== viewed.id || turn.status !== viewed.status)
  ) {
    return true;
  }
  const { run } = render;
  if (run !== null && status.run !== null && status.run.id === run.runId) {
    if (
      status.run.status !== run.status ||
      status.run.evaluationJobId !== run.evaluationJobId ||
      (status.run.pendingJudgementCount === 0) !==
        (run.pendingJudgementCount === 0) ||
      (status.run.completedAt !== null) !== run.completed
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The Sourcing tab's one poller. While the rendered page shows work in flight
 * (a search, a chat turn, a scoring pass), it asks the status route whether
 * anything changed, every two seconds at first and less often as a long run
 * goes on, instead of rendering the whole route on every tick. What it does
 * with an answer depends on what moved:
 *
 * - a transition (status, a new turn or version, cards becoming available, a
 *   run finishing) refreshes the route at once;
 * - counts (scan, scoring and card figures) refresh it at most every ten
 *   seconds;
 * - live figures (spend, a turn's progress) refresh nothing: the run status and
 *   the thinking row read them from this poller.
 *
 * It waits while a Member action, decision or save is pending (see
 * `useSourcingPollHold`), while a refresh it started is still running, while a
 * request is in flight and while the tab is hidden. The first answer is the
 * baseline; a baseline that already contradicts the render (the work moved on
 * before the first answer) refreshes once. A refresh that left the render
 * contradicting the status is repeated a few times, so a refresh Next dropped
 * cannot leave the page waiting on work that is over.
 *
 * An answer of 401, 403 or 404, or one that is not the contract, stops the
 * poller: the Member no longer sees this Role, or the route is not the one this
 * build expects. A 401, 403, 404 or a redirect also sets `connectionLost`,
 * which the chat shows as a quiet line. A 5xx or a network failure tries again
 * on the next tick and counts toward the ceiling like any other. An answer that
 * arrives while a refresh is running is dropped and compared afterwards, so at
 * most one refresh is in flight and a change seen meanwhile costs one more.
 * Whenever the poller stops while the page still expects a change (it polled
 * for two hours with nothing new, or the answer was not the contract) it sets
 * `stalled`, which the chat shows as a prompt to reload, so the page never
 * freezes without saying so.
 */
export function SourcingStatusPoller({
  activeImport,
  activeRun,
  children,
  currentVersionId,
  otherChatBusy,
  roleId,
  runActive,
  threadId,
  turn,
  viewedThreadRun,
}: Readonly<{
  /** The Role's one LinkedIn import in flight, as the page shows it. */
  activeImport: SourcingStatusRender["activeImport"];
  /** The Role's one active search, as the page shows it. */
  activeRun: SourcingStatusRender["activeRun"];
  children: ReactNode;
  /** The viewed thread's current strategy version, as the page shows it. */
  currentVersionId: string | null;
  /** A chat turn is running in an open thread other than the one in view. */
  otherChatBusy: boolean;
  roleId: string;
  /** The Role has an active search. */
  runActive: boolean;
  threadId: string | null;
  /** The viewed thread's pending or running turn, as the page shows it. */
  turn: SourcingStatusRender["turn"];
  /** The viewed thread's newest search run, as the page shows it. */
  viewedThreadRun: SourcingStatusRender["viewedThreadRun"];
}>) {
  const router = useRouter();
  const [refreshPending, startRefresh] = useTransition();
  const [run, setRun] = useState<SourcingStatusRunRegistration | null>(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [pollingStopped, setPollingStopped] = useState(false);
  const [live, setLive] = useState<SourcingStatusLive | null>(null);

  const holds = useRef(0);
  const refreshPendingRef = useRef(false);
  const lastFetchAt = useRef(Number.NEGATIVE_INFINITY);
  // Kept across the restarts a refresh causes, so the spacing between count
  // refreshes holds whatever the loop does.
  const lastRefreshAt = useRef(Number.NEGATIVE_INFINITY);
  const liveRef = useRef<SourcingStatusLive | null>(null);

  const active =
    runActive ||
    activeImport !== null ||
    turn !== null ||
    otherChatBusy ||
    run?.status === "evaluating" ||
    run?.waitingForRepair === true;
  // A stop only matters while the page expects a change: once the work is
  // over the page needs nothing more, and the prompt goes with it.
  const stalled = pollingStopped && active;

  // What the loop below watches for. A new fact (a turn sent while a search is
  // scanning, a run that moved on) starts a fresh period, so the back-off and
  // the ceiling never leave new work unwatched. Progress figures and labels are
  // not part of it: they come back through the answers.
  const watchedFacts = JSON.stringify([
    activeImport?.id ?? null,
    activeImport?.status ?? null,
    activeRun?.id ?? null,
    activeRun?.status ?? null,
    turn?.id ?? null,
    turn?.status ?? null,
    viewedThreadRun?.id ?? null,
    viewedThreadRun?.status ?? null,
    otherChatBusy,
    run?.runId ?? null,
    run?.status ?? null,
    run?.waitingForRepair ?? false,
    threadId,
  ]);

  // The loop below outlives the renders a refresh causes, so it reads the
  // render it last saw through this ref rather than restarting on each one.
  const latest = useRef({
    activeImport,
    activeRun,
    currentVersionId,
    otherChatBusy,
    roleId,
    router,
    run,
    runActive,
    threadId,
    turn,
    viewedThreadRun,
  });
  useLayoutEffect(() => {
    latest.current = {
      activeImport,
      activeRun,
      currentVersionId,
      otherChatBusy,
      roleId,
      router,
      run,
      runActive,
      threadId,
      turn,
      viewedThreadRun,
    };
    refreshPendingRef.current = refreshPending;
  });

  const context = useMemo<PollerContext>(
    () => ({
      acquireHold: () => {
        holds.current += 1;
        let released = false;
        return () => {
          if (released) return;
          released = true;
          holds.current -= 1;
        };
      },
      connectionLost,
      stalled,
      registerRun: (next) =>
        setRun((previous) =>
          sameRegistration(previous, next) ? previous : next,
        ),
    }),
    [connectionLost, stalled],
  );

  useEffect(() => {
    if (!active) return;

    // How long the loop has spent asking, which sets its pace and its ceiling.
    // A tick that waited (a hidden tab, a hold, a refresh) does not count.
    let polledMilliseconds = 0;
    let inFlight = false;
    let stopped = false;
    let baseline: Readonly<{
      counts: string;
      key: string;
      live: string;
      transition: string;
    }> | null = null;
    let countsPending = false;
    let staleRefreshes = 0;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // A stop for a reason of the poller's own leaves the live figures, since
    // the render still shows the work they belong to.
    const stop = () => {
      stopped = true;
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };

    const refresh = () => {
      lastRefreshAt.current = Date.now();
      countsPending = false;
      startRefresh(() => latest.current.router.refresh());
    };

    const settle = (status: SourcingStatusResponse, key: string) => {
      const next = {
        counts: sourcingStatusCountsSignature(status),
        key,
        live: sourcingStatusLiveSignature(status),
        transition: sourcingStatusTransitionSignature(status),
      };
      const previous = baseline;
      baseline = next;
      const sameKey = previous !== null && previous.key === key;
      if (!sameKey || previous.live !== next.live) {
        liveRef.current = mergeLive(
          liveRef.current,
          sourcingStatusLive(status),
          latest.current,
        );
        setLive(liveRef.current);
      }
      if (!sameKey) countsPending = false;
      if (sameKey && previous.transition !== next.transition) {
        staleRefreshes = 0;
        refresh();
        return;
      }
      if (sameKey && previous.counts !== next.counts) countsPending = true;
      if (
        countsPending &&
        Date.now() - lastRefreshAt.current >= countRefreshSpacingMilliseconds
      ) {
        staleRefreshes = 0;
        refresh();
        return;
      }
      if (countsPending) return;
      // The first answer is a baseline, and a later one that did not change
      // is quiet, unless the render contradicts it: the work moved on before
      // the first answer, or a refresh did not land.
      if (!differsFromRender(status, latest.current)) {
        staleRefreshes = 0;
        return;
      }
      if (staleRefreshes < maximumStaleRefreshes) {
        staleRefreshes += 1;
        refresh();
      }
    };

    const tick = async () => {
      if (stopped || inFlight) return;
      if (document.visibilityState !== "visible") return;
      if (holds.current > 0 || refreshPendingRef.current) return;
      if (polledMilliseconds >= pollingCeilingMilliseconds) {
        setPollingStopped(true);
        stop();
        return;
      }
      polledMilliseconds += pollIntervalMilliseconds(polledMilliseconds);
      inFlight = true;
      lastFetchAt.current = Date.now();

      const {
        roleId: askedRoleId,
        run: askedRun,
        threadId: askedThread,
      } = latest.current;
      const query = new URLSearchParams();
      if (askedThread !== null) query.set("thread", askedThread);
      if (askedRun !== null) query.set("run", askedRun.runId);
      const queryString = query.toString();
      const key = `${askedThread ?? ""}|${askedRun?.runId ?? ""}`;
      controller = new AbortController();
      const { signal } = controller;
      try {
        const response = await fetch(
          `/api/roles/${askedRoleId}/sourcing/status${queryString === "" ? "" : `?${queryString}`}`,
          {
            cache: "no-store",
            credentials: "same-origin",
            redirect: "manual",
            signal,
          },
        );
        if (signal.aborted) return;
        if (response.status >= 500) return;
        if (!response.ok) {
          // The Member no longer sees this Role, or their session ended and
          // the route redirected (which `redirect: "manual"` reports as an
          // opaque redirect, not a status).
          if (
            memberLostStatuses.has(response.status) ||
            response.type === "opaqueredirect"
          ) {
            setConnectionLost(true);
          } else {
            // Any other refusal is not one a retry fixes, and no Member loss
            // explains it, so the page asks for a reload instead.
            setPollingStopped(true);
          }
          stop();
          return;
        }
        const parsed = sourcingStatusResponseSchema.safeParse(
          await response.json(),
        );
        if (signal.aborted) return;
        if (!parsed.success) {
          // Not the contract this build reads, as when a deploy lands between
          // the page and the route: the page cannot follow the work any more.
          setPollingStopped(true);
          stop();
          return;
        }
        // An action began while the request was out: leave the baseline as it
        // was and compare again on the next tick.
        if (holds.current > 0 || refreshPendingRef.current) return;
        setConnectionLost(false);
        setPollingStopped(false);
        settle(parsed.data, key);
      } catch {
        // A network failure, or a body that is not JSON, is tried again.
      } finally {
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastFetchAt.current >=
          pollIntervalMilliseconds(polledMilliseconds)
      ) {
        void tick();
      }
    };

    // Each tick is armed from the one before, so the pace follows the schedule;
    // `tick` adds to `polledMilliseconds` before its first await.
    const arm = () => {
      timer = setTimeout(() => {
        void tick();
        if (!stopped) arm();
      }, pollIntervalMilliseconds(polledMilliseconds));
    };
    arm();
    document.addEventListener("visibilitychange", onVisibilityChange);

    // The loop ends because the render changed (a refresh landed, the work is
    // over) or the page left: figures read for the render before it are not
    // shown on the one after.
    return () => {
      stop();
      liveRef.current = null;
      setLive(null);
    };
  }, [active, startRefresh, watchedFacts]);

  return (
    <SourcingStatusPollerContext value={context}>
      <SourcingStatusLiveContext value={live}>
        {children}
      </SourcingStatusLiveContext>
    </SourcingStatusPollerContext>
  );
}

/**
 * Pauses the poller for as long as `pending` is true, so no refresh it starts
 * can sit in the router's queue ahead of the Member's action. A hold is taken
 * in the same commit that shows the pending state. Outside the poller it does
 * nothing.
 */
export function useSourcingPollHold(pending: boolean) {
  const context = useContext(SourcingStatusPollerContext);
  useLayoutEffect(() => {
    if (!pending || context === null) return;
    return context.acquireHold();
  }, [context, pending]);
}

/**
 * Registers the run the results show, which the poller asks about and whose
 * scoring in flight keeps it polling. Pass null when the page shows no run.
 */
export function useSourcingStatusRun(
  registration: SourcingStatusRunRegistration | null,
) {
  const context = useContext(SourcingStatusPollerContext);
  const runId = registration?.runId ?? null;
  const status = registration?.status ?? null;
  const completed = registration?.completed ?? false;
  const evaluationJobId = registration?.evaluationJobId ?? null;
  const pendingJudgementCount = registration?.pendingJudgementCount ?? 0;
  const waitingForRepair = registration?.waitingForRepair ?? false;
  useLayoutEffect(() => {
    // A component with no run to watch leaves the registration alone: the poller
    // follows one run, and clearing it here would drop the one another
    // component registered.
    if (context === null || runId === null || status === null) return;
    context.registerRun({
      completed,
      evaluationJobId,
      pendingJudgementCount,
      runId,
      status,
      waitingForRepair,
    });
    return () => context.registerRun(null);
  }, [
    completed,
    context,
    evaluationJobId,
    pendingJudgementCount,
    runId,
    status,
    waitingForRepair,
  ]);
}

/**
 * True once the poller gave up, with the page still expecting a change, because
 * it polled for hours with nothing new or the route did not answer as this
 * build expects. Outside the poller it is false.
 */
export function useSourcingPollingStalled(): boolean {
  return useContext(SourcingStatusPollerContext)?.stalled ?? false;
}

/**
 * True once the status route said this Member no longer sees the Role (401,
 * 403 or 404) and the poller stopped. Outside the poller it is false.
 */
export function useSourcingConnectionLost(): boolean {
  return useContext(SourcingStatusPollerContext)?.connectionLost ?? false;
}

/**
 * The spend of the run `runId`, as the poller last read it, or null when it has
 * read none for that run (outside the poller, before the first answer, or for
 * another run). The page updates the spend line from it with no refresh.
 */
export function useSourcingLiveRunCost(
  runId: string,
): NonNullable<SourcingStatusLive["viewedThreadRun"]> | null {
  const run = useContext(SourcingStatusLiveContext)?.viewedThreadRun;
  return run?.id === runId ? run : null;
}

/**
 * The progress of the turn `turnId`, as the poller last read it, or null when
 * it has read none for that turn. The thinking row updates from it with no
 * refresh.
 */
export function useSourcingLiveTurnProgress(
  turnId: string | null,
): NonNullable<SourcingStatusLive["viewedTurn"]> | null {
  const turn = useContext(SourcingStatusLiveContext)?.viewedTurn;
  return turnId !== null && turn?.id === turnId ? turn : null;
}
