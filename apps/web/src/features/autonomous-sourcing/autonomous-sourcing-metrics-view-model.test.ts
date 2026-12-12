import { describe, expect, it } from "vitest";

import {
  acrossMetricsGroup,
  applicationAcrossMetricsView,
  applicationEmptyMetricsView,
  applicationPolicySplitView,
  applicationPromptSplitView,
  applicationRoleMetricsView,
  metricsRoleId,
  metricsRoleThreeId,
  metricsRoleTitles,
  metricsRoleTwoId,
} from "./autonomous-sourcing-metrics-test-fixtures";
import {
  toAutonomousSourcingDecisionTimeView,
  toAutonomousSourcingDurationView,
  toAutonomousSourcingMetricsView,
  toAutonomousSourcingRateView,
} from "./autonomous-sourcing-metrics-view-model";

describe("toAutonomousSourcingRateView", () => {
  it("shows a percentage from ten decisions, with both numbers behind it", () => {
    expect(
      toAutonomousSourcingRateView({ approved: 3, decided: 10, shown: 12 }),
    ).toEqual({
      approved: 3,
      decided: 10,
      fraction: 0.3,
      kind: "rate",
      shown: 12,
    });
  });

  it("shows no percentage at nine decisions, only how many there are", () => {
    const rate = toAutonomousSourcingRateView({
      approved: 9,
      decided: 9,
      shown: 12,
    });

    expect(rate).toEqual({
      decided: 9,
      kind: "too_few",
      needed: 10,
      shown: 12,
    });
    expect(Object.keys(rate)).not.toContain("fraction");
  });

  it("reads a figure with nothing shown as too few", () => {
    expect(
      toAutonomousSourcingRateView({ approved: 0, decided: 0, shown: 0 }),
    ).toEqual({ decided: 0, kind: "too_few", needed: 10, shown: 0 });
  });

  it("refuses counts that contradict each other", () => {
    expect(() =>
      toAutonomousSourcingRateView({ approved: 11, decided: 10, shown: 12 }),
    ).toThrow(RangeError);
  });
});

describe("toAutonomousSourcingDurationView", () => {
  it.each([
    [0, 0, 0],
    [499, 0, 0],
    [500, 0, 1],
    [4_000, 0, 4],
    [59_499, 0, 59],
    [59_500, 1, 0],
    [95_000, 1, 35],
    [300_000, 5, 0],
    [3_600_000, 60, 0],
  ])("reads %s ms as %s min %s s", (milliseconds, minutes, seconds) => {
    expect(toAutonomousSourcingDurationView(milliseconds)).toEqual({
      minutes,
      seconds,
    });
  });
});

describe("toAutonomousSourcingDecisionTimeView", () => {
  it("shows the median and the slowest tenth from ten dwell times", () => {
    expect(
      toAutonomousSourcingDecisionTimeView({
        clampedCount: 1,
        count: 10,
        medianMs: 6_000,
        missingCount: 2,
        p90Ms: 3_600_000,
      }),
    ).toEqual({
      clampedCount: 1,
      count: 10,
      kind: "time",
      median: { minutes: 0, seconds: 6 },
      missingCount: 2,
      slowest: { minutes: 60, seconds: 0 },
    });
  });

  it("shows no time at nine dwell times, and still says how many are missing", () => {
    expect(
      toAutonomousSourcingDecisionTimeView({
        clampedCount: 0,
        count: 9,
        medianMs: 6_000,
        missingCount: 4,
        p90Ms: 9_000,
      }),
    ).toEqual({ count: 9, kind: "too_few", missingCount: 4, needed: 10 });
  });

  it("refuses a time that contradicts itself", () => {
    expect(() =>
      toAutonomousSourcingDecisionTimeView({
        clampedCount: 0,
        count: 10,
        medianMs: 9_000,
        missingCount: 0,
        p90Ms: 6_000,
      }),
    ).toThrow(RangeError);
  });
});

describe("toAutonomousSourcingMetricsView", () => {
  const role = toAutonomousSourcingMetricsView(
    90,
    applicationRoleMetricsView,
    null,
  );

  it("carries the scope and the window the page was asked for", () => {
    expect(role).toMatchObject({
      asOf: "2026-11-20T12:00:00.000Z",
      cyclesIncluded: 2,
      perRole: null,
      perRoleTruncated: false,
      roleId: metricsRoleId,
      rolesIncluded: 1,
      split: "none",
      window: 90,
    });
    expect(
      toAutonomousSourcingMetricsView("all", applicationRoleMetricsView, null)
        .window,
    ).toBe("all");
  });

  it("draws one group of all cycles with a rate where there are ten decisions", () => {
    expect(role.groups).toHaveLength(1);
    const group = role.groups[0]!;

    expect(group.key).toBe("all");
    expect(group.label).toEqual({ kind: "all" });
    expect(group.queue).toEqual({
      approved: 12,
      decided: 20,
      fraction: 0.6,
      kind: "rate",
      shown: 25,
    });
    expect(group.rejectSample).toEqual({
      decided: 3,
      kind: "too_few",
      needed: 10,
      shown: 5,
    });
    expect(group.byVerdict.map((row) => [row.verdict, row.rate.kind])).toEqual([
      ["strong", "rate"],
      ["maybe", "too_few"],
    ]);
    expect(group.byGroup.map((row) => row.group)).toEqual([
      "mentioned",
      "member",
      "recommended",
      "market",
    ]);
    expect(group.bySignal).toHaveLength(16);
    expect(group.bySignal.map((row) => row.bucket).slice(-2)).toEqual([
      "none",
      "untracked",
    ]);
    expect(group.decisionTime).toEqual({
      clampedCount: 1,
      count: 14,
      kind: "time",
      median: { minutes: 0, seconds: 4 },
      missingCount: 2,
      slowest: { minutes: 60, seconds: 0 },
    });
  });

  it("keys one Role's cycles by their identifier and gives them a status and no Role count", () => {
    expect(
      role.groups[0]!.byCycle.map((cycle) => [
        cycle.key,
        cycle.cycleNumber,
        cycle.status,
        cycle.roleCount,
      ]),
    ).toEqual([
      ["00000000-0000-4000-8000-000000000303", 3, "completed", null],
      ["00000000-0000-4000-8000-000000000302", 2, "reviewing", null],
    ]);
  });

  it("keys the cycles across Roles by number, with the number of Roles", () => {
    const across = toAutonomousSourcingMetricsView(
      90,
      applicationAcrossMetricsView,
      metricsRoleTitles,
    );

    expect(
      across.groups[0]!.byCycle.map((cycle) => [
        cycle.key,
        cycle.cycleNumber,
        cycle.status,
        cycle.roleCount,
      ]),
    ).toEqual([
      ["number-1", 1, null, 3],
      ["number-2", 2, null, 2],
    ]);
    expect(across.groups[0]!.decisionTime).toMatchObject({
      kind: "time",
      median: { minutes: 1, seconds: 35 },
      slowest: { minutes: 5, seconds: 0 },
    });
    expect(across.roleId).toBeNull();
    expect(acrossMetricsGroup.byCycle).toHaveLength(2);
  });

  it("names a Role by its title and a Role that is not active by none", () => {
    const across = toAutonomousSourcingMetricsView(
      90,
      applicationAcrossMetricsView,
      metricsRoleTitles,
    );

    expect(across.perRole?.map((row) => [row.roleId, row.roleTitle])).toEqual([
      [metricsRoleId, "Staff Engineer"],
      [metricsRoleTwoId, "Designer"],
      [metricsRoleThreeId, null],
    ]);
    expect(across.perRole?.[0]?.queue).toMatchObject({
      approved: 7,
      decided: 11,
      kind: "rate",
    });
    expect(across.perRole?.[1]?.queue.kind).toBe("too_few");
    expect(across.perRoleTruncated).toBe(false);
  });

  it("names no Role when the titles could not be read", () => {
    const across = toAutonomousSourcingMetricsView(
      90,
      applicationAcrossMetricsView,
      null,
    );

    expect(across.perRole?.map((row) => row.roleTitle)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("labels a judge prompt split by version, newest first, and keys each by id", () => {
    const split = toAutonomousSourcingMetricsView(
      90,
      applicationPromptSplitView,
      null,
    );

    expect(split.split).toBe("judge_prompt");
    expect(split.groups.map((group) => group.label)).toEqual([
      { kind: "judge_prompt", versionNumber: 2 },
      { kind: "judge_prompt", versionNumber: 1 },
    ]);
    expect(split.groups.map((group) => group.key)).toEqual([
      "judge_prompt:a7000000-0000-4000-8000-000000000002",
      "judge_prompt:a7000000-0000-4000-8000-000000000001",
    ]);
  });

  it("labels a settings split by the version number alone", () => {
    const split = toAutonomousSourcingMetricsView(
      90,
      applicationPolicySplitView,
      null,
    );

    expect(split.groups.map((group) => [group.key, group.label])).toEqual([
      [
        "policy:a5000000-0000-4000-8000-000000000001",
        { kind: "policy", versionNumber: 1 },
      ],
    ]);
  });

  it("draws an empty window as one group with no cycle and no time", () => {
    const empty = toAutonomousSourcingMetricsView(
      30,
      applicationEmptyMetricsView,
      null,
    );

    expect(empty.cyclesIncluded).toBe(0);
    expect(empty.groups[0]!.byCycle).toEqual([]);
    expect(empty.groups[0]!.queue).toEqual({
      decided: 0,
      kind: "too_few",
      needed: 10,
      shown: 0,
    });
    expect(empty.groups[0]!.decisionTime).toEqual({
      count: 0,
      kind: "too_few",
      missingCount: 0,
      needed: 10,
    });
  });
});
