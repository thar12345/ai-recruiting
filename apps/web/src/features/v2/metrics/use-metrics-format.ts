"use client";

import { useFormatter, useTranslations } from "next-intl";

/** How the Metrics screen writes a percentage, amount, duration and date. */
export function useMetricsFormat() {
  const format = useFormatter();
  const t = useTranslations("V2.Metrics.duration");

  return {
    count: (value: number) => format.number(value),
    percent: (ratio: number) =>
      format.number(ratio, { style: "percent", maximumFractionDigits: 0 }),
    money: (cents: number) =>
      format.number(cents / 100, { style: "currency", currency: "USD" }),
    moneyWhole: (cents: number) =>
      format.number(cents / 100, {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      }),
    duration: (totalSeconds: number) => {
      const seconds = Math.round(totalSeconds);

      return seconds < 60
        ? t("seconds", { seconds })
        : t("minutesSeconds", {
            minutes: Math.floor(seconds / 60),
            seconds: seconds % 60,
          });
    },
    bucket: (startMs: number, unit: "week" | "month") =>
      format.dateTime(
        new Date(startMs),
        unit === "week"
          ? { day: "numeric", month: "short" }
          : { month: "short" },
      ),
  };
}

export type MetricsFormat = ReturnType<typeof useMetricsFormat>;
