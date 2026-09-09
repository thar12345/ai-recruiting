import { describe, expect, it } from "vitest";
import {
  addSendingCalendarDays,
  parseSendingStoredPolicy,
  resolveSendingDayWindow,
  type SendingModelResult,
} from "@provena/domain";
import {
  parseSendingMailboxLedgerSnapshot,
  parseSendingMailboxLedgerWindow,
  toSendingLedgerHistoryDay,
} from "../src/index.js";

const companyId = "00000000-0000-4000-8000-000000000001";
const sendingInboxId = "00000000-0000-4000-8000-000000000002";
function available<T>(result: SendingModelResult<T>): T {
  if (result.status !== "available")
    throw new Error(`Unexpected ${result.reason}`);
  return result.value;
}
const policy = available(
  parseSendingStoredPolicy({
    schemaVersion: 1,
    readiness: {
      minimumWarmupHours: 96,
      minimumHealthScore: 70,
      inboxDailySendCap: 30,
    },
    dayPolicy: {
      dailyCap: 30,
      rampStart: 10,
      rampIncrement: 4,
      rampRestartDays: 7,
      timeZone: "America/Chicago",
      weekdays: [1, 2, 3, 4, 5],
      windowStartMinute: 480,
      windowEndMinute: 960,
    },
    releaseIntervalMinutes: 30,
    bounceRateHalt: 0.02,
    complaintRateHalt: 0.001,
    rateMinimumSends: 50,
  }),
);
function day(policyDay = "2026-09-07") {
  const window = available(
    resolveSendingDayWindow(policyDay, policy.dayPolicy),
  );
  return {
    companyId,
    sendingInboxId,
    policyDay,
    policySnapshot: policy,
    totalAllowance: window === null ? 0 : 10,
    rampDay: 1,
    sendTimeZone: "America/Chicago",
    windowStartAt:
      window === null ? null : new Date(window.opensAt).toISOString(),
    windowEndAt:
      window === null ? null : new Date(window.closesAt).toISOString(),
    projectedFollowupCount: 0,
    releasedCount: 0,
    sentCount: 0,
    carriedOverCount: 0,
    bouncedCount: 0,
    complainedCount: null,
    overAllowance: false,
    lastReleasedAt: null,
    lastRunAt: null,
  };
}
function days() {
  return Array.from({ length: 7 }, (_, index) => {
    const key = addSendingCalendarDays("2026-09-01", index);
    if (key === null) throw new Error("Invalid synthetic day");
    return day(key);
  });
}
function windowInput() {
  return { companyId, sendingInboxId, throughDay: "2026-09-07", days: days() };
}

describe("canonical mailbox/day read DTO", () => {
  it("preserves canonical policy inputs without installing a policy or creating send authority", () => {
    const result = available(parseSendingMailboxLedgerSnapshot(day()));
    expect(result.windowStartAt).toBe("2026-09-07T13:00:00.000Z");
    expect(result.windowEndAt).toBe("2026-09-07T21:00:00.000Z");
    expect(result.policySnapshot).toEqual(policy);
    expect(result.complainedCount).toBeNull();
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.keys(result)).not.toContain("providerCampaignId");
  });
  it("uses SND-01's DST and closed-weekday windows, never a fixed UTC offset", () => {
    expect(
      available(parseSendingMailboxLedgerSnapshot(day("2026-11-02")))
        .windowStartAt,
    ).toBe("2026-11-02T14:00:00.000Z");
    expect(
      available(parseSendingMailboxLedgerSnapshot(day("2026-11-01"))),
    ).toMatchObject({
      totalAllowance: 0,
      windowStartAt: null,
      windowEndAt: null,
    });
    expect(
      parseSendingMailboxLedgerSnapshot({
        ...day("2026-11-01"),
        totalAllowance: 10,
      }).status,
    ).toBe("unavailable");
  });
  it.each([
    { totalAllowance: 31 },
    { rampDay: 0 },
    { sentCount: -1 },
    { releasedCount: 1.5 },
    { projectedFollowupCount: Number.MAX_SAFE_INTEGER + 1 },
    { complainedCount: "0" },
    { carriedOverCount: 1 },
    { overAllowance: true },
    { sentCount: null },
    { sendingInboxId: "mailbox" },
    { policyDay: "2026-02-29" },
    { sendTimeZone: "UTC" },
    { windowStartAt: "2026-09-07T14:00:00.000Z" },
    { windowEndAt: null },
    { lastRunAt: "2026-02-29T10:00:00.000Z" },
    { lastReleasedAt: "yesterday" },
    { extra: true },
  ])("refuses malformed or contradictory snapshot %#", (override) => {
    expect(
      parseSendingMailboxLedgerSnapshot({ ...day(), ...override }).status,
    ).toBe("unavailable");
  });
  it("binds allowance to the stored ramp index while allowing a lower provider ceiling", () => {
    for (const [rampDay, totalAllowance] of [
      [1, 11],
      [1, 30],
      [2, 15],
    ]) {
      expect(
        parseSendingMailboxLedgerSnapshot({ ...day(), rampDay, totalAllowance })
          .status,
      ).toBe("unavailable");
    }
    for (const [rampDay, totalAllowance] of [
      [1, 10],
      [2, 14],
      [2, 7],
      [9, 30],
    ]) {
      expect(
        available(
          parseSendingMailboxLedgerSnapshot({
            ...day(),
            rampDay,
            totalAllowance,
          }),
        ).totalAllowance,
      ).toBe(totalAllowance);
    }
  });

  it("requires an explicit unavailable marker rather than silently defaulting any missing field", () => {
    for (const key of Object.keys(day())) {
      const input: Record<string, unknown> = { ...day() };
      delete input[key];
      expect(parseSendingMailboxLedgerSnapshot(input).status).toBe(
        "unavailable",
      );
    }
  });
  it("retains incomplete evidence and gives no fabricated complete history day", () => {
    const result = available(
      parseSendingMailboxLedgerSnapshot({
        ...day(),
        sentCount: null,
        overAllowance: null,
        projectedFollowupCount: null,
        releasedCount: null,
        carriedOverCount: null,
      }),
    );
    expect(result).toMatchObject({
      sentCount: null,
      overAllowance: null,
      projectedFollowupCount: null,
    });
    expect(toSendingLedgerHistoryDay(result)).toBeNull();
    expect(
      toSendingLedgerHistoryDay(
        available(parseSendingMailboxLedgerSnapshot(day())),
      ),
    ).toEqual({
      day: "2026-09-07",
      complete: true,
      sentCount: 0,
      allowance: 10,
    });
  });
  it("records over-allowance as a projection of synthetic physical facts, never subtracting carry-over", () => {
    const result = available(
      parseSendingMailboxLedgerSnapshot({
        ...day(),
        sentCount: 12,
        carriedOverCount: 4,
        overAllowance: true,
      }),
    );
    expect(result.sentCount).toBe(12);
    expect(result.totalAllowance).toBe(10);
    expect(
      parseSendingMailboxLedgerSnapshot({ ...result, overAllowance: false })
        .status,
    ).toBe("unavailable");
  });
});

describe("same-mailbox complete calendar read", () => {
  it("sorts canonical dates and preserves unavailable complaint coverage beside measured zeros", () => {
    const input = windowInput();
    input.days.reverse();
    const result = available(parseSendingMailboxLedgerWindow(input));
    expect(result.days.map((row) => row.policyDay)).toEqual(
      days().map((row) => row.policyDay),
    );
    expect(result.rates).toMatchObject({
      sentCount: 0,
      bouncedCount: 0,
      complainedCount: null,
      bounceRate: null,
      complaintRate: null,
    });
  });
  it.each(["companyId", "sendingInboxId"] as const)(
    "refuses a row from another %s",
    (key) => {
      const input = windowInput();
      input.days[0] = {
        ...input.days[0]!,
        [key]: "00000000-0000-4000-8000-000000000009",
      };
      expect(parseSendingMailboxLedgerWindow(input)).toEqual({
        status: "unavailable",
        reason: "evidence_conflict",
      });
    },
  );
  it("refuses duplicate or missing dates rather than constructing a convenient window", () => {
    const duplicate = windowInput();
    duplicate.days[1] = duplicate.days[0]!;
    expect(parseSendingMailboxLedgerWindow(duplicate)).toEqual({
      status: "unavailable",
      reason: "history_conflict",
    });
    const missing = windowInput();
    missing.days.pop();
    expect(parseSendingMailboxLedgerWindow(missing)).toEqual({
      status: "unavailable",
      reason: "history_incomplete",
    });
  });
  it("retains each historical policy snapshot instead of reinterpreting days under today's settings", () => {
    const input = windowInput();
    input.days[0] = {
      ...input.days[0]!,
      policySnapshot: {
        ...policy,
        readiness: { ...policy.readiness, inboxDailySendCap: 15 },
        dayPolicy: { ...policy.dayPolicy, dailyCap: 15 },
      },
    };
    const result = available(parseSendingMailboxLedgerWindow(input));
    expect(result.days[0]?.policySnapshot.readiness.inboxDailySendCap).toBe(15);
    expect(result.days[6]?.policySnapshot.readiness.inboxDailySendCap).toBe(30);
  });
});
