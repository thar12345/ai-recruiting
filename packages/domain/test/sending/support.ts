import {
  addSendingCalendarDays,
  type SendingDayPolicy,
  type SendingHistoryDay,
  type SendingModelResult,
  type SendingPhysicalSend,
} from "../../src/index.js";

export const policy: SendingDayPolicy = Object.freeze({
  dailyCap: 30,
  rampStart: 10,
  rampIncrement: 4,
  rampRestartDays: 7,
  timeZone: "America/Chicago",
  weekdays: Object.freeze([1, 2, 3, 4, 5]),
  windowStartMinute: 480,
  windowEndMinute: 960,
});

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
