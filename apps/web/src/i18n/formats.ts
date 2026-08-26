import type { Formats } from "next-intl";

export const formats = {
  dateTime: {
    shortDate: {
      day: "numeric",
      month: "short",
      year: "numeric",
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
