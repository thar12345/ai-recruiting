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
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";

import { markConversationViewedAction } from "@/features/chat/conversation-actions";
import {
  chatJobWatchesResponseSchema,
  isJobWatchSettled,
  type ChatJobWatch,
} from "@/features/chat/job-watch-contract";
import {
  pollIntervalMilliseconds,
  pollingCeilingMilliseconds,
} from "@/lib/poll-schedule";

type JobWatchContext = Readonly<{
  /** The poller gave up while a job was still expected to move. */
  halted: boolean;
  /** A run a card asked about that no answer has covered yet. */
  pendingRunIds: readonly string[];
  /** Asks the poller to read the watch of a run it does not know yet. */
  expectRun: (runId: string) => void;
  watches: ReadonlyMap<string, ChatJobWatch>;
}>;

const JobWatchPollerContext = createContext<JobWatchContext | null>(null);

type Polled = Readonly<{
  forInitial: string;
  watches: readonly ChatJobWatch[];
}>;

/**
 * Keeps the status of the jobs a chat started current. The page hands over the
 * watches it rendered, so a reload shows each job where it is and polling
 * resumes with no flash. While any watch is unsettled, or a card asked about a
 * run no answer has covered, it asks the jobs route on the shared schedule (2,
 * 5, then 10 seconds), waits while the tab is hidden and stops once every job
 * is settled. It gives up after two hours with nothing new, or when the route
 * refuses or answers something this build cannot read, and the card then asks
 * for a reload.
 *
 * When an answer shows a job that has settled and was not settled before, the
 * chat is open and being watched, so the owner's chat is marked viewed (the dot
 * the settle raised never shows) and the page is read again for the system
 * note the settle wrote. A page that is read again hands over fresh watches,
 * which replace what polling had found.
 */
export function JobWatchPoller({
  canMarkViewed,
  children,
  conversationId,
  initial,
}: Readonly<{
  /** Only the owner's open chat is marked viewed; a teammate's read is not. */
  canMarkViewed: boolean;
  children: ReactNode;
  conversationId: string;
  initial: readonly ChatJobWatch[];
}>) {
  const router = useRouter();
  const initialKey = useMemo(() => JSON.stringify(initial), [initial]);
  const [polled, setPolled] = useState<Polled | null>(null);
  const [pendingIds, setPendingIds] = useState<readonly string[]>([]);
  const [absentIds, setAbsentIds] = useState<readonly string[]>([]);
  const [haltedAt, setHaltedAt] = useState<string | null>(null);

  const watches =
    polled !== null && polled.forInitial === initialKey
      ? polled.watches
      : initial;
  const byRun = useMemo(
    () => new Map(watches.map((watch) => [watch.runId, watch])),
    [watches],
  );
  const pendingRunIds = useMemo(
    () => pendingIds.filter((runId) => !byRun.has(runId)),
    [byRun, pendingIds],
  );
  const active =
    watches.some((watch) => !isJobWatchSettled(watch.state)) ||
    pendingRunIds.length > 0;
  // What the loop watches for: a new fact starts a fresh period, so the
  // back-off and the ceiling never leave a job unwatched.
  const facts = JSON.stringify([
    watches.map((watch) => [watch.runId, watch.state]),
    pendingRunIds,
  ]);
  const halted = haltedAt === facts;

  // The loop outlives the renders an answer causes, so it reads what it needs
  // through this ref instead of restarting on each one.
  const latest = useRef({
    absentIds,
    byRun,
    canMarkViewed,
    conversationId,
    initialKey,
    pendingRunIds,
    router,
  });
  useLayoutEffect(() => {
    latest.current = {
      absentIds,
      byRun,
      canMarkViewed,
      conversationId,
      initialKey,
      pendingRunIds,
      router,
    };
  });

  const expectRun = useCallback((runId: string) => {
    setPendingIds((current) =>
      current.includes(runId) ||
      latest.current.byRun.has(runId) ||
      latest.current.absentIds.includes(runId)
        ? current
        : [...current, runId],
    );
  }, []);

  const context = useMemo<JobWatchContext>(
    () => ({ expectRun, halted, pendingRunIds, watches: byRun }),
    [byRun, expectRun, halted, pendingRunIds],
  );

  useEffect(() => {
    if (!active) return;

    // How long the loop has spent asking, which sets its pace and its ceiling.
    // A tick that waited (a hidden tab) does not count.
    let polledMilliseconds = 0;
    let inFlight = false;
    let stopped = false;
    let lastFetchAt = Number.NEGATIVE_INFINITY;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
      stopped = true;
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
    const halt = () => {
      setHaltedAt(facts);
      stop();
    };

    const settle = async () => {
      const {
        canMarkViewed: mark,
        conversationId: id,
        router: r,
      } = latest.current;
      if (mark) {
        const form = new FormData();
        form.set("conversationId", id);
        await markConversationViewedAction(form).catch(() => undefined);
      }
      r.refresh();
    };

    const tick = async () => {
      if (stopped || inFlight) return;
      if (document.visibilityState !== "visible") return;
      if (polledMilliseconds >= pollingCeilingMilliseconds) {
        halt();
        return;
      }
      polledMilliseconds += pollIntervalMilliseconds(polledMilliseconds);
      inFlight = true;
      lastFetchAt = Date.now();
      // Runs a card asked about before this request went out: an answer that
      // lacks one of these has no watch for it, which is a finished answer. A
      // card that asks while the request is out is covered by the next one.
      const asked = new Set(latest.current.pendingRunIds);
      controller = new AbortController();
      const { signal } = controller;
      try {
        const response = await fetch(
          `/api/chat/conversations/${encodeURIComponent(latest.current.conversationId)}/jobs`,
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
          // The Member no longer sees this chat, their session ended, or the
          // route is not the one this build expects: a retry cannot help.
          halt();
          return;
        }
        const parsed = chatJobWatchesResponseSchema.safeParse(
          await response.json(),
        );
        if (signal.aborted) return;
        if (!parsed.success) {
          halt();
          return;
        }
        const answer = parsed.data.watches;
        const known = latest.current.byRun;
        const newlySettled = answer.some((watch) => {
          if (!isJobWatchSettled(watch.state)) return false;
          const before = known.get(watch.runId);
          return before === undefined || !isJobWatchSettled(before.state);
        });
        setPolled({
          forInitial: latest.current.initialKey,
          watches: answer,
        });
        setPendingIds((current) =>
          current.filter((runId) => !asked.has(runId)),
        );
        setAbsentIds((current) => [
          ...current,
          ...[...asked].filter(
            (runId) => !answer.some((watch) => watch.runId === runId),
          ),
        ]);
        if (newlySettled) await settle();
      } catch {
        // A network failure, or a body that is not JSON, is tried again.
      } finally {
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastFetchAt >= pollIntervalMilliseconds(polledMilliseconds)
      )
        void tick();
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
    // A card that just asked about a run is waiting for its first answer.
    if (latest.current.pendingRunIds.length > 0) void tick();

    return stop;
  }, [active, facts]);

  return (
    <JobWatchPollerContext value={context}>{children}</JobWatchPollerContext>
  );
}

export type JobWatchRead = Readonly<{
  /** The poller gave up while this job could still have moved. */
  halted: boolean;
  /** Asked about, with no answer yet: the job was just confirmed. */
  pending: boolean;
  watch: ChatJobWatch | null;
}>;

/**
 * The watch of one run, as the poller last read it. A run it does not know yet
 * is asked about once; if the answer has no watch for it (a search confirmed
 * before watches existed) `watch` stays null and `pending` is false. Outside a
 * poller it is always null.
 */
export function useJobWatch(runId: string): JobWatchRead {
  const context = useContext(JobWatchPollerContext);
  const expectRun = context?.expectRun;
  useEffect(() => {
    expectRun?.(runId);
  }, [expectRun, runId]);
  if (context === null) return { halted: false, pending: false, watch: null };
  const watch = context.watches.get(runId) ?? null;
  return {
    halted: context.halted,
    pending: watch === null && context.pendingRunIds.includes(runId),
    watch,
  };
}
