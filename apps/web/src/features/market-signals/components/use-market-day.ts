"use client";

import { useFormatter } from "next-intl";

import { utcMomentOf } from "../market-signals-view-model";

/**
 * Formats a stored calendar day. The day was written in UTC, so it is formatted in UTC: a viewer's
 * zone would move it by a day.
 */
export function useMarketDay(): (day: string) => string {
  const format = useFormatter();
  return (day) =>
    format.dateTime(utcMomentOf(day), {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
      year: "numeric",
    });
}

/** Formats a moment as a UTC date and time, as the copy says "(UTC)". */
export function useMarketMoment(): (isoTime: string) => string {
  const format = useFormatter();
  return (isoTime) =>
    format.dateTime(new Date(isoTime), {
      day: "numeric",
      hour: "2-digit",
      hourCycle: "h23",
      minute: "2-digit",
      month: "short",
      timeZone: "UTC",
      year: "numeric",
    });
}
