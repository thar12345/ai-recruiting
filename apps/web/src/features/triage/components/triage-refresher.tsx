"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import type { RefreshTriageThreadActionState } from "../triage-action-state";
import { refreshTriageThreadAction } from "../triage-actions";
import {
  triageDirtyAttribute,
  triageMutationAttribute,
  type TriageRefresherContextValue,
} from "./triage-page-props";

export const triageRefreshIntervalMs = 20_000;

/**
 * Open overlays are dialogs and sheets, and the popups of a select, combobox,
 * menu or popover. Base UI unmounts a closed popup or marks it closing, so a
 * mounted and displayed one is open.
 */
const overlaySelector =
  '[role="dialog"], [role="alertdialog"], dialog[open], [role="menu"], [role="listbox"]';

function isDisplayed(element: Element): boolean {
  if (
    element.closest(
      '[hidden], [inert], [aria-hidden="true"], [data-closed]',
    ) !== null
  ) {
    return false;
  }
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

/** True while the list and counts must hold still (brief §5). */
export function triageRefreshIsPaused(): boolean {
  return (
    Array.from(document.querySelectorAll(overlaySelector)).some(isDisplayed) ||
    document.querySelector(
      `[${triageDirtyAttribute}="true"], [${triageMutationAttribute}][aria-busy="true"]`,
    ) !== null
  );
}

const TriageRefresherContext =
  createContext<TriageRefresherContextValue | null>(null);

type ThreadPoll = Readonly<{
  conversationId: string;
  onData: (data: RefreshTriageThreadActionState) => void;
}>;

/**
 * The page's one twenty-second tick. While nothing pauses it, it refreshes the
 * route, which redraws list, counts, thread and sidebar badge together with
 * selection kept in the URL and keys stable, so nothing moves and no focus is
 * taken. While something pauses it, only the registered thread is polled.
 */
export function TriageRefresher({
  children,
}: Readonly<{ children: ReactNode }>) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const [listPending, startListNavigation] = useTransition();
  const [paused, setPaused] = useState(false);
  const [autoSelectedThreadId, setAutoSelectedThreadId] = useState<
    string | null
  >(null);
  const [explicitlyOpenedThreadId, setExplicitlyOpenedThreadId] = useState<
    string | null
  >(null);
  const threadPoll = useRef<ThreadPoll | null>(null);
  const threadPollInFlight = useRef(false);

  const refreshNow = useCallback(() => {
    startRefresh(() => router.refresh());
  }, [router]);

  const navigateList = useCallback(
    (href: Route) => {
      startListNavigation(() => router.push(href, { scroll: false }));
    },
    [router],
  );

  const registerThreadPoll = useCallback<
    TriageRefresherContextValue["registerThreadPoll"]
  >((conversationId, onData) => {
    const registration: ThreadPoll = { conversationId, onData };
    threadPoll.current = registration;
    return () => {
      if (threadPoll.current === registration) threadPoll.current = null;
    };
  }, []);

  const pollThread = useCallback(async () => {
    const registration = threadPoll.current;
    if (registration === null || threadPollInFlight.current) return;
    threadPollInFlight.current = true;
    try {
      const data = await refreshTriageThreadAction(registration.conversationId);
      if (threadPoll.current === registration) registration.onData(data);
    } catch {
      // A missed poll is retried on the next tick; the drawn thread stands.
    } finally {
      threadPollInFlight.current = false;
    }
  }, []);

  const tick = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    const pausedNow = triageRefreshIsPaused();
    setPaused(pausedNow);
    if (pausedNow) {
      void pollThread();
    } else {
      refreshNow();
    }
  }, [pollThread, refreshNow]);

  useEffect(() => {
    const timer = window.setInterval(tick, triageRefreshIntervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [tick]);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setPaused(triageRefreshIsPaused());
    });
    observer.observe(document.body, {
      attributeFilter: [
        "aria-busy",
        "data-closed",
        "hidden",
        "open",
        triageDirtyAttribute,
      ],
      attributes: true,
      childList: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, []);

  const openExplicitly = useCallback((conversationId: string) => {
    setExplicitlyOpenedThreadId(conversationId);
    setAutoSelectedThreadId((current) =>
      current === conversationId ? null : current,
    );
  }, []);

  const value = useMemo<TriageRefresherContextValue>(
    () => ({
      autoSelectedThreadId,
      explicitlyOpenedThreadId,
      listPending,
      navigateList,
      openExplicitly,
      paused,
      refreshNow,
      registerThreadPoll,
      selectAutomatically: setAutoSelectedThreadId,
    }),
    [
      autoSelectedThreadId,
      explicitlyOpenedThreadId,
      listPending,
      navigateList,
      openExplicitly,
      paused,
      refreshNow,
      registerThreadPoll,
    ],
  );

  return (
    <TriageRefresherContext value={value}>{children}</TriageRefresherContext>
  );
}

export function useTriageRefresher(): TriageRefresherContextValue {
  const context = useContext(TriageRefresherContext);
  if (context === null) {
    throw new Error("The Triage refresher requires its page owner");
  }
  return context;
}
