"use client";

import { useFormatter } from "next-intl";

/** The number and date shapes every Database table shares. All times are UTC. */
export function useDatabaseFormat() {
  const format = useFormatter();

  return {
    date: (iso: string) => format.dateTime(new Date(iso), "shortDate"),
    time: (iso: string) =>
      format.dateTime(new Date(iso), {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }),
    month: (iso: string) => format.dateTime(new Date(iso), { month: "short" }),
    money: (cents: number) => format.number(cents / 100, "usd"),
    wholeDollars: (cents: number) =>
      format.number(cents / 100, {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      }),
    compactDollars: (dollars: number) =>
      format.number(dollars, {
        style: "currency",
        currency: "USD",
        notation: "compact",
        maximumFractionDigits: 0,
      }),
    percent: (fraction: number) =>
      format.number(fraction, {
        style: "percent",
        maximumFractionDigits: 0,
        signDisplay: "exceptZero",
      }),
    isToday: (iso: string, today: string) =>
      iso.slice(0, 10) === today.slice(0, 10),
  };
}
