import {
  addSendingCalendarDays,
  isSendingCount,
  sendingAvailable,
  sendingDayNumber,
  sendingUnavailable,
  type SendingModelResult,
} from "./day-policy.ts";

/** Counts are distinct-fact projections. Null means coverage is incomplete, not zero. */
export type SendingLedgerDayEvidence = Readonly<{
  policyDay: string;
  sentCount: number | null;
  bouncedCount: number | null;
  complainedCount: number | null;
}>;
export type SendingSevenDayRates = Readonly<{
  fromDay: string;
  throughDay: string;
  sentCount: number | null;
  bouncedCount: number | null;
  complainedCount: number | null;
  /** Null also covers a known zero denominator; the measured counts remain visible. */
  bounceRate: number | null;
  complaintRate: number | null;
}>;

/** No arbitrary nonzero-row window, missing-day fill, provider proof or halt decision. */
export function deriveSevenDaySendingRates(
  input: Readonly<{
    throughDay: string;
    days: readonly SendingLedgerDayEvidence[];
  }>,
): SendingModelResult<SendingSevenDayRates> {
  const through = sendingDayNumber(input.throughDay);
  const fromDay = addSendingCalendarDays(input.throughDay, -6);
  if (through === null || fromDay === null)
    return sendingUnavailable("invalid_day");
  const days = new Map<string, SendingLedgerDayEvidence>();
  for (const row of input.days) {
    const day = sendingDayNumber(row.policyDay);
    if (
      day === null ||
      day < through - 6 ||
      day > through ||
      days.has(row.policyDay)
    )
      return sendingUnavailable("history_conflict");
    if (
      [row.sentCount, row.bouncedCount, row.complainedCount].some(
        (count) => count !== null && !isSendingCount(count),
      )
    )
      return sendingUnavailable("invalid_accounting");
    days.set(row.policyDay, row);
  }
  if (days.size !== 7) return sendingUnavailable("history_incomplete");
  function sum(key: "sentCount" | "bouncedCount" | "complainedCount") {
    let count = 0;
    for (const row of days.values()) {
      const value = row[key];
      if (value === null) return null;
      count += value;
    }
    return count;
  }
  const sentCount = sum("sentCount");
  const bouncedCount = sum("bouncedCount");
  const complainedCount = sum("complainedCount");
  if (
    [sentCount, bouncedCount, complainedCount].some(
      (count) => count !== null && !isSendingCount(count),
    )
  )
    return sendingUnavailable("invalid_accounting");
  return sendingAvailable(
    Object.freeze({
      fromDay,
      throughDay: input.throughDay,
      sentCount,
      bouncedCount,
      complainedCount,
      bounceRate:
        sentCount !== null && sentCount > 0 && bouncedCount !== null
          ? bouncedCount / sentCount
          : null,
      complaintRate:
        sentCount !== null && sentCount > 0 && complainedCount !== null
          ? complainedCount / sentCount
          : null,
    }),
  );
}
