"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export const runningTurnPollMilliseconds = 2_000;

/**
 * Reads the page again while a saved turn is running and this tab is not
 * streaming it: after a reload mid-turn, or for a turn started in another tab.
 * It stops as soon as the page shows the turn settled.
 */
export function RunningTurnPoller({ active }: Readonly<{ active: boolean }>) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(
      () => router.refresh(),
      runningTurnPollMilliseconds,
    );
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}
