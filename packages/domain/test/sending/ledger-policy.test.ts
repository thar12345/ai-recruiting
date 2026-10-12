import { describe, expect, it } from "vitest";
import {
  deriveSendingDayAllowance,
  deriveSendingRampCeiling,
  parseSendingStoredPolicy,
} from "../../src/index.js";
import { available, policy } from "./support.js";

const stored = {
  schemaVersion: 1,
  readiness: {
    minimumWarmupHours: 96,
    minimumHealthScore: 70,
    inboxDailySendCap: 30,
  },
  dayPolicy: policy,
  releaseIntervalMinutes: 30,
  bounceRateHalt: 0.02,
  complaintRateHalt: 0.001,
  rateMinimumSends: 50,
};

describe("stored Sending policy preparation", () => {
  it.each([
    [null, 30],
    [12, 12],
  ])(
    "starts at the full cap while respecting provider cap %s",
    (providerReportedCap, expected) => {
      const result = available(
        deriveSendingDayAllowance({
          policy: { ...policy, rampStart: 30 },
          policyDay: "2026-09-07",
          firstPossibleSendDay: "2026-09-07",
          history: [],
          providerReportedCap,
        }),
      );
      expect(result.totalAllowance).toBe(expected);
      expect(result.rampDay).toBe(1);
    },
  );
  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    "refuses invalid canonical ramp index %s",
    (rampDay) => {
      expect(deriveSendingRampCeiling({ policy, rampDay }).status).toBe(
        "unavailable",
      );
    },
  );
  it("caps a large canonical index without overflowing or changing policy", () => {
    expect(
      available(
        deriveSendingRampCeiling({ policy, rampDay: Number.MAX_SAFE_INTEGER }),
      ),
    ).toBe(30);
  });
  it("preserves warm-up operands and reuses the SND-01 allowance without activating it", () => {
    const result = available(parseSendingStoredPolicy(stored));
    expect(result.readiness).toEqual(stored.readiness);
    expect(result.dayPolicy).toEqual(policy);
    expect(
      available(
        deriveSendingDayAllowance({
          policy: result.dayPolicy,
          policyDay: "2026-09-07",
          firstPossibleSendDay: "2026-09-07",
          history: [],
          providerReportedCap: null,
        }),
      ).totalAllowance,
    ).toBe(10);
    expect(Object.isFrozen(result.readiness)).toBe(true);
    expect(Object.isFrozen(result.dayPolicy.weekdays)).toBe(true);
  });
  it("supplies no target defaults when fields or the schema version are absent", () => {
    for (const key of Object.keys(stored)) {
      const input: Record<string, unknown> = { ...stored };
      delete input[key];
      expect(parseSendingStoredPolicy(input)).toEqual({
        status: "unavailable",
        reason: "invalid_policy",
      });
    }
  });
  it.each([
    { schemaVersion: 2 },
    { extra: true },
    { releaseIntervalMinutes: 0 },
    { releaseIntervalMinutes: 1.5 },
    { rateMinimumSends: 0 },
    { bounceRateHalt: Number.NaN },
    { bounceRateHalt: 1.01 },
    { complaintRateHalt: 0 },
    { complaintRateHalt: "0.0010" },
    { readiness: { ...stored.readiness, minimumWarmupHours: 0 } },
    { readiness: { ...stored.readiness, minimumWarmupHours: 8761 } },
    { readiness: { ...stored.readiness, minimumHealthScore: 101 } },
    { readiness: { ...stored.readiness, inboxDailySendCap: 15 } },
    { dayPolicy: { ...policy, timeZone: "unknown/zone" } },
    { dayPolicy: { ...policy, weekdays: [1, 1] } },
    { dayPolicy: { ...policy, windowEndMinute: 480 } },
  ])(
    "refuses malformed, conflicting or unsupported policy operands %#",
    (override) => {
      expect(parseSendingStoredPolicy({ ...stored, ...override }).status).toBe(
        "unavailable",
      );
    },
  );
  it("does not infer that a prepared target has replaced the current stored cap", () => {
    const current = available(
      parseSendingStoredPolicy({
        ...stored,
        readiness: { ...stored.readiness, inboxDailySendCap: 15 },
        dayPolicy: { ...policy, dailyCap: 15 },
      }),
    );
    expect(current.dayPolicy.dailyCap).toBe(15);
  });
});
