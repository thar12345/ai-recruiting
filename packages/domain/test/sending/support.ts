import {
  addSendingCalendarDays,
  type SendingDayPolicy,
  type SendingHistoryDay,
  type SendingModelResult,
  type SendingPhysicalSend,
} from "../../src/index.js";
import { dayWindowPolicy } from "./day-window-vectors.js";

// Shared with the generated pgTAP half of suite 44, so the domain and the SQL
// that writes ledger rows describe one sending day rather than two.
export const policy: SendingDayPolicy = dayWindowPolicy;

export function available<T>(result: SendingModelResult<T>): T {
  if (result.status !== "available")
    throw new Error(`Unexpected unavailable: ${result.reason}`);
  return result.value;
}

export function dayAfter(day: string, count: number): string {
  const result = addSendingCalendarDays(day, count);
  if (result === null) throw new Error("Invalid synthetic test day");
  return result;
}

export function history(
  start: string,
  days: number,
  realSends = true,
): SendingHistoryDay[] {
  return Array.from({ length: days }, (_, index) => {
    const day = dayAfter(start, index);
    const weekday = new Date(`${day}T00:00:00.000Z`).getUTCDay();
    const sending = weekday > 0 && weekday < 6;
    return {
      day,
      complete: true,
      allowance: sending ? 30 : 0,
      sentCount: sending && realSends ? 1 : 0,
    };
  });
}

export function sends(
  count: number,
  day = "2026-09-14",
  plannedDay = day,
): SendingPhysicalSend[] {
  return Array.from({ length: count }, (_, index) => ({
    sendId: `physical-${index}`,
    executionId: `execution-${index}`,
    occurredAt: new Date(`${day}T15:00:00.000Z`),
    plannedDay,
  }));
}
