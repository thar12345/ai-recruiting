import type { Formats } from "next-intl";

export const formats = {
  dateTime: {
    shortDate: {
      day: "numeric",
      month: "short",
      year: "numeric",
    },
    /** Triage's "4 Sep": the year is implied by recent activity. */
    dayMonth: {
      day: "numeric",
      month: "short",
    },
    /** Triage's inbound sender line, "4 Sep, 11:02". */
    dayMonthTime: {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    },
    shortDateTime: {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
    /** S4 (PRO-304). A safe-narrowing chip's "Sep 2021" -- the day is never
     * shown, since the derived bound is stored in whole months. */
    monthYear: {
      month: "short",
      year: "numeric",
    },
  },
  number: {
    integer: {
      maximumFractionDigits: 0,
    },
    percent: {
      style: "percent",
      maximumFractionDigits: 1,
    },
    /** PRO-660. An approval rate: "58%". A rate over a few dozen decisions has no use for a decimal. */
    wholePercent: {
      style: "percent",
      maximumFractionDigits: 0,
    },
    /** PRO-488. Dollar amounts of a search's spend and cap: "$0.21". */
    usd: {
      style: "currency",
      currency: "USD",
    },
    /** PRO-651. Dollar amounts of what a cycle cost, down to the micro-dollar the cap counts: "$0.007". */
    usdMicro: {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    },
    /** PRO-672. What a company has raised, as a figure to compare: "$90M". */
    usdCompact: {
      style: "currency",
      currency: "USD",
      notation: "compact",
      maximumFractionDigits: 1,
    },
  },
} satisfies Formats;
