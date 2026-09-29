"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";

export const tasksRefreshIntervalMs = 20_000;

export function TasksRefresher() {
  const router = useRouter();
  const [pending, startRefresh] = useTransition();
  useEffect(() => {
    if (pending) return;
    const tick = () => {
      if (
        document.visibilityState !== "visible" ||
        document.querySelector('[data-task-mutation][aria-busy="true"]')
      )
        return;
      startRefresh(() => router.refresh());
    };
    const timer = window.setInterval(tick, tasksRefreshIntervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [pending, router]);
  return null;
}
