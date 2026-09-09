import { describe, expect, it } from "vitest";
import {
  deriveSevenDaySendingRates,
  type SendingLedgerDayEvidence,
} from "../../src/index.js";
import { available, dayAfter } from "./support.js";

const days: readonly SendingLedgerDayEvidence[] = Array.from(
  { length: 7 },
  (_, index) => ({
    policyDay: dayAfter("2026-09-01", index),
    sentCount: index === 0 ? 50 : 0,
    bouncedCount: index === 0 ? 1 : 0,
    complainedCount: 0,
  }),
);
const run = (rows: readonly SendingLedgerDayEvidence[]) =>
  deriveSevenDaySendingRates({ throughDay: "2026-09-07", days: rows });

describe("seven canonical calendar days of Sending evidence", () => {
  it("includes explicit zero/weekend days in an unordered full window", () => {
    expect(available(run(days.toReversed()))).toEqual({
      fromDay: "2026-09-01",
      throughDay: "2026-09-07",
      sentCount: 50,
      bouncedCount: 1,
      complainedCount: 0,
      bounceRate: 0.02,
      complaintRate: 0,
    });
  });
  it("preserves counts but does not divide by a known zero denominator", () => {
    const result = available(
      run(days.map((row) => ({ ...row, sentCount: 0, bouncedCount: 0 }))),
    );
    expect(result).toMatchObject({
      sentCount: 0,
      bouncedCount: 0,
      complainedCount: 0,
      bounceRate: null,
      complaintRate: null,
    });
  });
  it("does not fabricate zero complaints when the source or one day's coverage is absent", () => {
    const result = available(
      run(
        days.map((row, index) => ({
          ...row,
          complainedCount: index === 3 ? null : row.complainedCount,
        })),
      ),
    );
    expect(result).toMatchObject({
      sentCount: 50,
      bouncedCount: 1,
      bounceRate: 0.02,
      complainedCount: null,
      complaintRate: null,
    });
  });
  it("keeps independent numerators but refuses both rates when sends are incomplete", () => {
    const result = available(
      run(
        days.map((row, index) => ({
          ...row,
          sentCount: index === 2 ? null : row.sentCount,
        })),
      ),
    );
    expect(result).toMatchObject({
      sentCount: null,
      bouncedCount: 1,
      complainedCount: 0,
      bounceRate: null,
      complaintRate: null,
    });
  });
  it("does not silently fill missing dates or take seven arbitrary nonzero rows", () => {
    expect(run(days.filter((_, index) => index !== 2))).toEqual({
      status: "unavailable",
      reason: "history_incomplete",
    });
    expect(
      run(
        days.map((row, index) => ({
          ...row,
          policyDay: dayAfter(row.policyDay, index * -7),
        })),
      ),
    ).toEqual({ status: "unavailable", reason: "history_conflict" });
  });
  it("refuses duplicate mailbox/day rows, even identical ones", () => {
    expect(run([...days, days[0]!])).toEqual({
      status: "unavailable",
      reason: "history_conflict",
    });
  });
  it.each([-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    "refuses invalid count %s",
    (sentCount) => {
      expect(run(days.map((row) => ({ ...row, sentCount }))).status).toBe(
        "unavailable",
      );
    },
  );
  it("refuses aggregate overflow rather than rounding away physical facts", () => {
    expect(
      run(days.map((row) => ({ ...row, sentCount: Number.MAX_SAFE_INTEGER }))),
    ).toEqual({ status: "unavailable", reason: "invalid_accounting" });
  });
  it("validates the actual calendar across month and leap-year boundaries", () => {
    const rows = days.map((row, index) => ({
      ...row,
      policyDay: dayAfter("2028-02-26", index),
    }));
    expect(
      available(
        deriveSevenDaySendingRates({ throughDay: "2028-03-03", days: rows }),
      ).fromDay,
    ).toBe("2028-02-26");
    expect(
      deriveSevenDaySendingRates({ throughDay: "2026-02-29", days: [] }).status,
    ).toBe("unavailable");
  });
});
