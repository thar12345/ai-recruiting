import { useMemo, useSyncExternalStore } from "react";

/**
 * A stand-in for `useSearchParams` in unit tests that follows the real History
 * API, as Next's does: call `followHistory()` before a test and its restore
 * after, and a `pushState`, `replaceState` or Back is seen by every consumer.
 * Use it as
 * `vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"))`.
 */
const announcement = "search-stub-navigation";

function subscribe(notify: () => void): () => void {
  addEventListener(announcement, notify);
  addEventListener("popstate", notify);
  return () => {
    removeEventListener(announcement, notify);
    removeEventListener("popstate", notify);
  };
}

export function useSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(
    subscribe,
    () => location.search,
    () => "",
  );
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function followHistory(): () => void {
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  history.pushState = (...args) => {
    push(...args);
    dispatchEvent(new Event(announcement));
  };
  history.replaceState = (...args) => {
    replace(...args);
    dispatchEvent(new Event(announcement));
  };
  return () => {
    history.pushState = push;
    history.replaceState = replace;
    replace(null, "", "/");
  };
}
