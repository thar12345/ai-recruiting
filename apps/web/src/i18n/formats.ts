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
  },
  number: {
    integer: {
      maximumFractionDigits: 0,
    },
    percent: {
      style: "percent",
      maximumFractionDigits: 1,
    },
  },
} satisfies Formats;
