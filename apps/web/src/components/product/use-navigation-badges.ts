"use client";

import { useEffect, useRef, useState } from "react";

import {
  shellBadgesPath,
  shellBadgesResponseSchema,
} from "@/components/product/shell-badges-contract";

type NavigationBadges = Readonly<{
  tasks: Readonly<{
    count: number | null;
    fromLayout: number | null;
    layoutReadAt: number;
  }>;
  triage: Readonly<{
    count: number | null;
    fromLayout: number | null;
    layoutReadAt: number;
  }>;
}>;

/**
 * The badge counts the layout drew, replaced by one fresh read of the badges
 * route on every change of page. A newer count from the layout (a refresh)
 * wins and drops a read still in flight, and a read that fails draws no badge
 * rather than zero. Nothing is read while both gates are closed. The read is a
 * plain request rather than a Server Action, so it never waits behind a
 * refresh or a mutation in the router's action queue.
 */
export function useNavigationBadges(
  pathname: string,
  gates: Readonly<{ tasksEnabled: boolean; triageEnabled: boolean }>,
  fromLayout: Readonly<{
    tasksOpen: number | null;
    tasksReadAt: number;
    triageUnread: number | null;
    triageReadAt: number;
  }>,
): Readonly<{ tasksOpen: number | null; triageUnread: number | null }> {
  const { tasksEnabled, triageEnabled } = gates;
  const { tasksOpen, tasksReadAt, triageUnread, triageReadAt } = fromLayout;
  const [state, setState] = useState<NavigationBadges>({
    tasks: {
      count: tasksOpen,
      fromLayout: tasksOpen,
      layoutReadAt: tasksReadAt,
    },
    triage: {
      count: triageUnread,
      fromLayout: triageUnread,
      layoutReadAt: triageReadAt,
    },
  });
  const triageStale =
    state.triage.fromLayout !== triageUnread ||
    state.triage.layoutReadAt !== triageReadAt;
  const tasksStale =
    state.tasks.fromLayout !== tasksOpen ||
    state.tasks.layoutReadAt !== tasksReadAt;
  if (triageStale || tasksStale) {
    setState({
      tasks: tasksStale
        ? {
            count: tasksOpen,
            fromLayout: tasksOpen,
            layoutReadAt: tasksReadAt,
          }
        : state.tasks,
      triage: triageStale
        ? {
            count: triageUnread,
            fromLayout: triageUnread,
            layoutReadAt: triageReadAt,
          }
        : state.triage,
    });
  }
  const drawnPathname = useRef(pathname);

  useEffect(() => {
    if (drawnPathname.current === pathname) return;
    drawnPathname.current = pathname;
    if (!triageEnabled && !tasksEnabled) return;
    const controller = new AbortController();
    const settle = (counts: {
      tasksOpen: number | null;
      triageUnread: number | null;
    }) => {
      if (controller.signal.aborted) return;
      setState((previous) => ({
        tasks: tasksEnabled
          ? { ...previous.tasks, count: counts.tasksOpen }
          : previous.tasks,
        triage: triageEnabled
          ? { ...previous.triage, count: counts.triageUnread }
          : previous.triage,
      }));
    };
    const failed = { tasksOpen: null, triageUnread: null };
    fetch(shellBadgesPath, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return failed;
        const parsed = shellBadgesResponseSchema.safeParse(
          await response.json(),
        );
        return parsed.success ? parsed.data : failed;
      })
      .then(settle, () => settle(failed));
    return () => {
      controller.abort();
    };
  }, [
    pathname,
    tasksEnabled,
    tasksOpen,
    tasksReadAt,
    triageEnabled,
    triageUnread,
    triageReadAt,
  ]);

  return { tasksOpen: state.tasks.count, triageUnread: state.triage.count };
}
