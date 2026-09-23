"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";

export const slackPendingRefreshIntervalMs = 5_000;
export const slackHealthRefreshIntervalMs = 20_000;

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

/** Worker results refresh the stored card without replacing an open form. */
export function SlackStateRefresher({
  intervalMs,
}: Readonly<{ intervalMs: number | null }>) {
  const router = useRouter();
  const [pending, startRefresh] = useTransition();

  useEffect(() => {
    if (intervalMs === null || pending) return;
    const tick = () => {
      if (
        document.visibilityState !== "visible" ||
        Array.from(document.querySelectorAll(overlaySelector)).some(
          isDisplayed,
        ) ||
        document.querySelector('[data-slack-mutation][aria-busy="true"]') !==
          null
      ) {
        return;
      }
      startRefresh(() => router.refresh());
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs, pending, router]);

  return null;
}
