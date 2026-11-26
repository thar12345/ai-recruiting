"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

export const autonomousSourcingCycleRefreshIntervalMs = 5_000;

/**
 * While a cycle is queued or running, asks the server for the page again so the
 * state and the company list follow the worker. It stops when the cycle ends or
 * the tab is hidden, and never queues a second refresh behind a pending one.
 */
export function AutonomousSourcingCycleRefresher({
  active,
}: Readonly<{ active: boolean }>) {
  const router = useRouter();
  const [pending, startRefresh] = useTransition();

  useEffect(() => {
    if (!active || pending) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      startRefresh(() => router.refresh());
    };
    const timer = setInterval(tick, autonomousSourcingCycleRefreshIntervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active, pending, router]);

  return null;
}
