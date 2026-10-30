"use client";

import {
  createContext,
  useCallback,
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
  sourcingStatusResponseSchema,
  sourcingStatusSignature,
  type SourcingStatusResponse,
} from "@/features/roles/sourcing-status-contract";

const pollIntervalMilliseconds = 2_000;
const maximumPolls = 240;
const maximumStaleRefreshes = 3;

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

/**
 * `derived` marks an address the page computes for itself (the resolved band,
 * the pinned step) rather than one the Member chose. `basedOn` is the search it
 * was computed from. With it, the write changes only what the page changed
 * relative to that search: a parameter the page left alone keeps its live value,
 * so a choice made since is not undone, and a parameter the page dropped from
 * it is removed. Without it, the write only adds or changes the parameters it
 * names.
 */
export type SourcingAddressWriteOptions = Readonly<{
  basedOn?: string;
  derived?: boolean;
}>;

type PollerContext = Readonly<{
  acquireHold: () => () => void;
  registerRun: (run: SourcingStatusRunRegistration | null) => void;
  writeAddress: (url: string, options?: SourcingAddressWriteOptions) => void;
}>;

/** An address waiting for the pending action or refresh to end. It keeps the
 * parameters wanted, not the href it was asked for, and the live address it was
 * parked against, so it is dropped when the Member has moved since. */
type ParkedAddress = Readonly<{
  base: string;
  pathname: string;
  search: URLSearchParams;
}>;

const SourcingStatusPollerContext = createContext<PollerContext | null>(null);

function replaceAddress(url: string) {
  history.replaceState(null, "", url);
}

function liveAddress(): string {
  return `${location.pathname}${location.search}`;
}

function baseOf(
  options: SourcingAddressWriteOptions | undefined,
): URLSearchParams | null {
  return options?.basedOn === undefined
    ? null
    : new URLSearchParams(options.basedOn);
}

function addressOf(pathname: string, search: URLSearchParams): string {
  const query = search.toString();
  return query === "" ? pathname : `${pathname}?${query}`;
}

function sameValues(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Lays an address the page computed (`target`, from the search `base`) over the
 * live search. The target's parameters come first in the target's order.
 */
function withDerived(
  live: URLSearchParams,
  target: URLSearchParams,
  base: URLSearchParams | null,
): URLSearchParams {
  const merged = new URLSearchParams();
  for (const key of new Set(target.keys())) {
    const wanted = target.getAll(key);
    const changed = base === null || !sameValues(wanted, base.getAll(key));
    for (const value of changed ? wanted : live.getAll(key)) {
      merged.append(key, value);
    }
  }
  for (const key of new Set(live.keys())) {
    if (target.has(key) || base?.has(key) === true) continue;
    for (const value of live.getAll(key)) merged.append(key, value);
  }
  return merged;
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
  turn: Readonly<{
    id: string;
    progressDetail: string | null;
    progressLabel: string;
    status: string;
  }> | null;
}>;

/**
 * Whether the rendered page disagrees with the status on a fact the page
 * shows: work it still shows in flight that is over, work it does not show that
 * has begun, a progress label that moved, a new version, a run whose scoring
 * moved on or a repair it has not yet seen. Facts the page cannot show (a
 * rescore batch count, a turn's update time) are the signature's business, not
 * this comparison's.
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
    (turn.id !== viewed.id ||
      turn.status !== viewed.status ||
      turn.progressLabel !== viewed.progressLabel ||
      turn.progressDetail !== viewed.progressDetail)
  ) {
    return true;
  }
  const { run } = render;
  if (run !== null && status.run !== null && status.run.id === run.runId) {
    if (
      status.run.status !== run.status ||
      status.run.evaluationJobId !== run.evaluationJobId ||
      status.run.pendingJudgementCount !== run.pendingJudgementCount ||
      (status.run.completedAt !== null) !== run.completed
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The Sourcing tab's one poller. While the rendered page shows work in flight
 * (a search, a chat turn, a scoring pass), it asks the status route every two
 * seconds whether anything changed and refreshes the route once when it did,
 * instead of rendering the whole route on every tick.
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
 * build expects. A 5xx or a network failure tries again on the next tick.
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
}>) {
  const router = useRouter();
  const [refreshPending, startRefresh] = useTransition();
  const [run, setRun] = useState<SourcingStatusRunRegistration | null>(null);

  const holds = useRef(0);
  const refreshPendingRef = useRef(false);
  const parkedAddress = useRef<ParkedAddress | null>(null);
  const lastFetchAt = useRef(Number.NEGATIVE_INFINITY);

  const active =
    runActive ||
    activeImport !== null ||
    turn !== null ||
    otherChatBusy ||
    run?.status === "evaluating" ||
    run?.waitingForRepair === true;

  // What the loop below watches for. A new fact (a turn sent while a search is
  // scanning, a run that moved on) starts a fresh period, so the cap on polls
  // never leaves new work unwatched. Progress figures and labels are not part
  // of it: they come back through the answers.
  const watchedFacts = JSON.stringify([
    activeImport?.id ?? null,
    activeImport?.status ?? null,
    activeRun?.id ?? null,
    activeRun?.status ?? null,
    turn?.id ?? null,
    turn?.status ?? null,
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
    };
    refreshPendingRef.current = refreshPending;
  });

  const flushAddress = useCallback(() => {
    if (holds.current > 0 || refreshPendingRef.current) return;
    const parked = parkedAddress.current;
    parkedAddress.current = null;
    // A move since the address was parked, even within the same page, leaves
    // its parameters meaningless.
    if (parked === null || liveAddress() !== parked.base) return;
    const next = addressOf(parked.pathname, parked.search);
    if (next !== parked.base) replaceAddress(next);
  }, []);

  const context = useMemo<PollerContext>(
    () => ({
      acquireHold: () => {
        holds.current += 1;
        let released = false;
        return () => {
          if (released) return;
          released = true;
          holds.current -= 1;
          flushAddress();
        };
      },
      registerRun: (next) =>
        setRun((previous) =>
          sameRegistration(previous, next) ? previous : next,
        ),
      writeAddress: (url, options) => {
        const derived = options?.derived === true;
        const target = new URL(url, location.href);
        const idle = holds.current === 0 && !refreshPendingRef.current;
        const current = parkedAddress.current;
        const parked =
          current !== null && current.base === liveAddress() ? current : null;
        if (idle && parked === null) {
          parkedAddress.current = null;
          if (!derived) {
            replaceAddress(url);
            return;
          }
          const next = addressOf(
            location.pathname,
            withDerived(
              new URLSearchParams(location.search),
              target.searchParams,
              baseOf(options),
            ),
          );
          if (next !== liveAddress()) replaceAddress(next);
          return;
        }
        if (target.pathname !== location.pathname) return;
        // Only the latest chosen address is kept, and a derived one is laid
        // over it, so an address the page computed while another was waiting
        // cannot drop what the Member chose.
        const base = parked ?? {
          base: liveAddress(),
          pathname: location.pathname,
          search: new URLSearchParams(location.search),
        };
        parkedAddress.current = {
          ...base,
          search: derived
            ? withDerived(base.search, target.searchParams, baseOf(options))
            : new URLSearchParams(target.searchParams),
        };
        if (idle) flushAddress();
      },
    }),
    [flushAddress],
  );

  useEffect(() => {
    if (!refreshPending) flushAddress();
  }, [flushAddress, refreshPending]);

  useEffect(() => {
    if (!active) return;

    let polls = 0;
    let inFlight = false;
    let stopped = false;
    let baseline: Readonly<{ key: string; signature: string }> | null = null;
    let staleRefreshes = 0;
    let controller: AbortController | null = null;

    const stop = () => {
      stopped = true;
      controller?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };

    const refresh = () => startRefresh(() => latest.current.router.refresh());

    const settle = (status: SourcingStatusResponse, key: string) => {
      const signature = sourcingStatusSignature(status);
      const previous = baseline;
      baseline = { key, signature };
      if (
        previous !== null &&
        previous.key === key &&
        previous.signature !== signature
      ) {
        staleRefreshes = 0;
        refresh();
        return;
      }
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
      if (polls >= maximumPolls) {
        stop();
        return;
      }
      polls += 1;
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
          stop();
          return;
        }
        const parsed = sourcingStatusResponseSchema.safeParse(
          await response.json(),
        );
        if (signal.aborted) return;
        if (!parsed.success) {
          stop();
          return;
        }
        // An action began while the request was out: leave the baseline as it
        // was and compare again on the next tick.
        if (holds.current > 0 || refreshPendingRef.current) return;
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
        Date.now() - lastFetchAt.current >= pollIntervalMilliseconds
      ) {
        void tick();
      }
    };

    const timer = setInterval(() => void tick(), pollIntervalMilliseconds);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      stopped = true;
      controller?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [active, startRefresh, watchedFacts]);

  // Nothing waits for an address once the screen is gone. A layout effect, so
  // it runs before the holds below it release and try to flush one.
  useLayoutEffect(
    () => () => {
      parkedAddress.current = null;
    },
    [],
  );

  return (
    <SourcingStatusPollerContext value={context}>
      {children}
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
    if (context === null) return;
    context.registerRun(
      runId === null || status === null
        ? null
        : {
            completed,
            evaluationJobId,
            pendingJudgementCount,
            runId,
            status,
            waitingForRepair,
          },
    );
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
 * The function that writes the address bar without a request. It writes at
 * once when nothing is pending; otherwise it keeps only the latest address and
 * writes it when the pending action or refresh is done, because
 * `history.replaceState` makes Next discard work in flight; the waiting address
 * is dropped if the Member has moved in the meantime. A `derived` address adds
 * or changes the parameters it names and never removes one. Outside the poller
 * it writes at once.
 */
export function useSourcingAddressWriter(): (
  url: string,
  options?: SourcingAddressWriteOptions,
) => void {
  const context = useContext(SourcingStatusPollerContext);
  return context === null ? replaceAddress : context.writeAddress;
}
