import { describe, expect, it } from "vitest";

import {
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewMetricsDefaultWindow,
  autonomousSourcingReviewMetricsMinDecisions,
  autonomousSourcingReviewMetricsSplits,
  autonomousSourcingReviewMetricsWindowDays,
  autonomousSourcingReviewMetricsWindows,
  autonomousSourcingSignalBuckets,
  describeAutonomousSourcingApprovalRate,
  describeAutonomousSourcingDecisionTime,
  isAutonomousSourcingApprovalCountsValid,
  isAutonomousSourcingDecisionTimeValid,
  marketSignalKinds,
  type AutonomousSourcingDecisionTime,
} from "../src/index.js";

const time = (
  overrides: Partial<AutonomousSourcingDecisionTime> = {},
): AutonomousSourcingDecisionTime => ({
  clampedCount: 1,
  count: 10,
  medianMs: 6_000,
  missingCount: 2,
  p90Ms: 10_000,
  ...overrides,
});

describe("autonomous sourcing review metrics vocabulary", () => {
  it("holds the constants the database and the page share", () => {
    expect(autonomousSourcingReviewMetricsMinDecisions).toBe(10);
    expect(autonomousSourcingReviewMetricsWindows).toEqual([
      30,
      90,
      365,
      "all",
    ]);
    expect(autonomousSourcingReviewMetricsDefaultWindow).toBe(90);
    expect(autonomousSourcingReviewMetricsSplits).toEqual([
      "none",
      "judge_prompt",
      "policy",
    ]);
  });

  it("lists the fourteen company-wide signal kinds and then none and untracked", () => {
    expect(autonomousSourcingSignalBuckets).toHaveLength(16);
    expect(autonomousSourcingSignalBuckets.slice(0, 14)).toEqual(
      marketSignalKinds.filter((kind) => kind !== "function_shrinking"),
    );
    expect(autonomousSourcingSignalBuckets.slice(14)).toEqual([
      "none",
      "untracked",
    ]);
    expect(autonomousSourcingSignalBuckets).not.toContain("function_shrinking");
  });

  it("turns a window into its days, and all into none", () => {
    expect(
      autonomousSourcingReviewMetricsWindows.map(
        autonomousSourcingReviewMetricsWindowDays,
      ),
    ).toEqual([30, 90, 365, null]);
  });
});

describe("autonomous sourcing approval counts", () => {
  it.each([
    [{ approved: 0, decided: 0, shown: 0 }, true],
    [{ approved: 3, decided: 10, shown: 12 }, true],
    [{ approved: 10, decided: 10, shown: 10 }, true],
    [{ approved: 11, decided: 10, shown: 12 }, false],
    [{ approved: 3, decided: 13, shown: 12 }, false],
    [{ approved: -1, decided: 0, shown: 0 }, false],
    [{ approved: 0, decided: 0, shown: 1.5 }, false],
    [{ approved: 0, decided: Number.NaN, shown: 1 }, false],
    [{ approved: 0, decided: 0, shown: Number.MAX_SAFE_INTEGER + 1 }, false],
  ])("judges %j valid: %s", (counts, valid) => {
    expect(isAutonomousSourcingApprovalCountsValid(counts)).toBe(valid);
  });

  it("shows no rate at nine decisions", () => {
    expect(
      describeAutonomousSourcingApprovalRate({
        approved: 9,
        decided: 9,
        shown: 20,
      }),
    ).toEqual({ decided: 9, kind: "too_few", needed: 10 });
  });

  it("shows the counts behind a rate at ten decisions", () => {
    expect(
      describeAutonomousSourcingApprovalRate({
        approved: 4,
        decided: 10,
        shown: 20,
      }),
    ).toEqual({ approved: 4, decided: 10, kind: "rate", shown: 20 });
  });

  it("never carries a percentage below the minimum", () => {
    for (let decided = 0; decided < 10; decided += 1) {
      const description = describeAutonomousSourcingApprovalRate({
        approved: decided,
        decided,
        shown: decided,
      });
      expect(description.kind).toBe("too_few");
      expect(Object.keys(description).sort()).toEqual([
        "decided",
        "kind",
        "needed",
      ]);
    }
  });

  it("refuses counts that contradict each other", () => {
    expect(() =>
      describeAutonomousSourcingApprovalRate({
        approved: 11,
        decided: 10,
        shown: 12,
      }),
    ).toThrow(RangeError);
    expect(() =>
      describeAutonomousSourcingApprovalRate({
        approved: 0,
        decided: 5,
        shown: 4,
      }),
    ).toThrow(RangeError);
  });
});

describe("autonomous sourcing decision time", () => {
  it("accepts a figure with a median and a slowest tenth in order", () => {
    expect(isAutonomousSourcingDecisionTimeValid(time())).toBe(true);
    expect(
      isAutonomousSourcingDecisionTimeValid(
        time({
          clampedCount: 0,
          count: 0,
          medianMs: null,
          missingCount: 4,
          p90Ms: null,
        }),
      ),
    ).toBe(true);
    expect(
      isAutonomousSourcingDecisionTimeValid(
        time({
          medianMs: autonomousSourcingReviewDwellMaxMs,
          p90Ms: autonomousSourcingReviewDwellMaxMs,
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ["a median above the slowest tenth", { medianMs: 11_000 }],
    ["a time above the dwell maximum", { p90Ms: 3_600_001 }],
    ["more clamped times than times", { clampedCount: 11 }],
    ["a median with no slowest tenth", { p90Ms: null }],
    ["a slowest tenth with no median", { medianMs: null }],
    ["a negative missing count", { missingCount: -1 }],
    ["a fractional count", { count: 10.5 }],
    ["times with no median or slowest tenth", { medianMs: null, p90Ms: null }],
    ["a median with no times", { count: 0, clampedCount: 0 }],
  ] satisfies [string, Partial<AutonomousSourcingDecisionTime>][])(
    "refuses %s",
    (_label, overrides) => {
      expect(isAutonomousSourcingDecisionTimeValid(time(overrides))).toBe(
        false,
      );
      expect(() =>
        describeAutonomousSourcingDecisionTime(time(overrides)),
      ).toThrow(RangeError);
    },
  );

  it("shows no time at nine dwell times and one at ten", () => {
    expect(describeAutonomousSourcingDecisionTime(time({ count: 9 }))).toEqual({
      count: 9,
      kind: "too_few",
      needed: 10,
    });
    expect(describeAutonomousSourcingDecisionTime(time())).toEqual({
      clampedCount: 1,
      count: 10,
      kind: "time",
      medianMs: 6_000,
      missingCount: 2,
      p90Ms: 10_000,
    });
  });

  it("shows no time when none is measured", () => {
    expect(
      describeAutonomousSourcingDecisionTime(
        time({
          clampedCount: 0,
          count: 0,
          medianMs: null,
          missingCount: 3,
          p90Ms: null,
        }),
      ),
    ).toEqual({ count: 0, kind: "too_few", needed: 10 });
  });
});
