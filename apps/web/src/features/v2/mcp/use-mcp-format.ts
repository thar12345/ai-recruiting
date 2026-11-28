"use client";

import { useFormatter, useTranslations } from "next-intl";

import { sampleMcpToday } from "../sample-data/mcp";

const dayMs = 86_400_000;

/** Whole days from `iso` to the sample today. Every time is UTC. */
function daysBeforeToday(iso: string): number {
  return Math.round(
    (Date.parse(sampleMcpToday.slice(0, 10)) - Date.parse(iso.slice(0, 10))) /
      dayMs,
  );
}

/**
 * How the MCP screen writes dates and times. "Today" and "Yesterday" are
 * relative to the sample today, and a null time reads as "Just now": it stands
 * for something a pull in this browser session did.
 */
export function useMcpFormat() {
  const format = useFormatter();
  const t = useTranslations("V2.Mcp.format");

  const date = (iso: string) => format.dateTime(new Date(iso), "shortDate");
  const dayMonth = (iso: string) => format.dateTime(new Date(iso), "dayMonth");
  const time = (iso: string) =>
    format.dateTime(new Date(iso), {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });

  return {
    date,
    dayMonth,
    /** The last pull: "Just now", "Today, 06:10", "Yesterday, 18:42", "20 Nov, 11:03". */
    lastPull: (iso: string | null) => {
      if (iso === null) return t("justNow");
      const days = daysBeforeToday(iso);
      if (days === 0) return t("todayAt", { time: time(iso) });
      if (days === 1) return t("yesterdayAt", { time: time(iso) });

      return t("dateAt", { date: dayMonth(iso), time: time(iso) });
    },
    /** When a source was pulled: "Just now", "Today" or the day. */
    pulled: (iso: string, isNew: boolean) => {
      if (isNew) return t("justNow");

      return daysBeforeToday(iso) === 0 ? t("today") : dayMonth(iso);
    },
    /** When a Brain was updated, with the time of day when `withTime` is set. */
    updated: (iso: string, withTime: boolean) => {
      if (!withTime) return dayMonth(iso);
      const days = daysBeforeToday(iso);
      if (days === 0) return t("atToday", { time: time(iso) });
      if (days === 1) return t("atYesterday", { time: time(iso) });

      return t("atDate", { date: dayMonth(iso), time: time(iso) });
    },
  };
}

export type McpFormat = ReturnType<typeof useMcpFormat>;
