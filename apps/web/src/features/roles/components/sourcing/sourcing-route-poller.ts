import { useEffect } from "react";
import { useRouter } from "next/navigation";

const pollIntervalMilliseconds = 2_000;

/**
 * Refreshes the route every two seconds while `active` is true and the tab is
 * visible, so work a worker settles later (a chat turn, a search, a scoring
 * pass) shows up without a manual reload. Hidden ticks are not spent, and
 * `maxTicks` stops a forgotten tab from polling forever. Becoming visible
 * refreshes at once. An inactive poller holds no timer and no listener, which
 * keeps an idle Sourcing tab off the network.
 */
export function useSourcingRoutePoller(active: boolean, maxTicks: number) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return;

    let ticks = 0;
    const refreshIfVisible = () => {
      if (document.visibilityState !== "visible") return;
      ticks += 1;
      if (ticks > maxTicks) return;
      router.refresh();
    };
    const timer = setInterval(refreshIfVisible, pollIntervalMilliseconds);
    document.addEventListener("visibilitychange", refreshIfVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [active, maxTicks, router]);
}
