import { describe, expect, it } from "vitest";

import {
  sampleMetricGroups,
  sampleMetricSignals,
  sampleMetricsAsOfMs,
  sampleMetricsSummaries,
  sampleMetricsWeekStarts,
  sampleMetricsWeeks,
  sampleMetricsWindowWeeks,
  type SampleMetricsSummary,
} from "./metrics";
import { sampleRoles, type SampleRoleId } from "./shared";

const roleIds = Object.keys(sampleMetricsSummaries);
const windows = ["30", "90", "365"] as const;

function everySummary(): readonly [string, SampleMetricsSummary][] {
  return sampleRoles.flatMap((role) =>
    windows.map((window): [string, SampleMetricsSummary] => [
      `${role.id} ${window}`,
      sampleMetricsSummaries[role.id][window],
    ]),
  );
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

describe("the /v2 metrics sample data", () => {
  it("has figures for exactly the shared roles, and none for Harbor", () => {
    expect([...roleIds].sort()).toEqual(
      sampleRoles.map((role) => role.id).sort(),
    );
    const owners: readonly string[] = sampleRoles.map((role) => role.companyId);

    expect(owners).not.toContain("harbor");
  });

  it("starts in June, in whole Mondays, and ends in the week of the as-of day", () => {
    const first = new Date(sampleMetricsWeekStarts[0] ?? 0);
    const last = sampleMetricsWeekStarts.at(-1) ?? 0;

    expect(first.getUTCMonth()).toBe(5);
    expect(first.getUTCDay()).toBe(1);
    for (const start of sampleMetricsWeekStarts) {
      expect(new Date(start).getUTCDay()).toBe(1);
    }
    expect(sampleMetricsAsOfMs - last).toBeGreaterThanOrEqual(0);
    expect(sampleMetricsAsOfMs - last).toBeLessThan(7 * 86_400_000);
    expect(sampleMetricsWindowWeeks).toEqual({ "30": 4, "90": 13, "365": 26 });
  });

  it("makes each summary the sum of its weekly rows", () => {
    for (const role of sampleRoles) {
      for (const window of windows) {
        const weeks = sampleMetricsWeeks[role.id].slice(
          -sampleMetricsWindowWeeks[window],
        );
        const earliest =
          sampleMetricsWeekStarts[
            sampleMetricsWeekStarts.length - sampleMetricsWindowWeeks[window]
          ] ?? 0;
        const inWindow = weeks.filter((week) => week.weekStartMs >= earliest);
        const summary = sampleMetricsSummaries[role.id][window];

        expect(summary.decided, `${role.id} ${window}`).toBe(
          sum(inWindow.map((week) => week.decided)),
        );
        expect(summary.approved, `${role.id} ${window}`).toBe(
          sum(inWindow.map((week) => week.approved)),
        );
        expect(summary.spendCents, `${role.id} ${window}`).toBe(
          sum(inWindow.map((week) => week.spendCents)),
        );
      }
    }
  });

  it("splits decided and approved the same way in every split", () => {
    for (const [name, summary] of everySummary()) {
      const { strong, maybe } = summary.verdict;
      expect(strong.decided + maybe.decided, name).toBe(summary.decided);
      expect(strong.approved + maybe.approved, name).toBe(summary.approved);

      const groups = sampleMetricGroups.map((group) => summary.groups[group]);
      expect(sum(groups.map((pair) => pair.decided)), name).toBe(
        summary.decided,
      );
      expect(sum(groups.map((pair) => pair.approved)), name).toBe(
        summary.approved,
      );

      expect(sum(summary.cycles.map((cycle) => cycle.decided)), name).toBe(
        summary.decided,
      );
      expect(sum(summary.cycles.map((cycle) => cycle.approved)), name).toBe(
        summary.approved,
      );
    }
  });

  it("keeps every part within its whole", () => {
    for (const [name, summary] of everySummary()) {
      const pairs = [
        summary.verdict.strong,
        summary.verdict.maybe,
        ...sampleMetricGroups.map((group) => summary.groups[group]),
        ...sampleMetricSignals.map((signal) => summary.signals[signal]),
        ...summary.cycles,
      ];

      for (const pair of pairs) {
        expect(pair.approved, name).toBeLessThanOrEqual(pair.decided);
      }
      for (const signal of sampleMetricSignals) {
        expect(summary.signals[signal].decided, name).toBeLessThanOrEqual(
          summary.decided,
        );
      }
    }
  });

  it("never grows from one pipeline step to the next", () => {
    for (const [name, summary] of everySummary()) {
      const steps = [
        summary.found,
        summary.shown,
        summary.decided,
        summary.approved,
        summary.contacted,
        summary.replied,
        summary.interested,
        summary.sentToClient,
        summary.clientApproved,
        summary.interviewing,
        summary.hired,
      ];

      steps.forEach((count, index) => {
        const previous = steps[index - 1];
        if (previous !== undefined) {
          expect(count, `${name} step ${index}`).toBeLessThanOrEqual(previous);
        }
      });
      expect(summary.aiAnswered + summary.aiHeld, name).toBeLessThanOrEqual(
        summary.replied,
      );
    }
  });

  it("holds one decision time for each decided result", () => {
    for (const [name, summary] of everySummary()) {
      expect(summary.dwellSeconds, name).toHaveLength(summary.decided);
    }
  });

  it("leaves the default scope with figures under the minimum", () => {
    const ids: readonly SampleRoleId[] = ["fe", "pe", "ae", "hod"];
    const sentToClient = sum(
      ids.map((id) => sampleMetricsSummaries[id]["90"].sentToClient),
    );
    const member = sum(
      ids.map((id) => sampleMetricsSummaries[id]["90"].groups.member.decided),
    );

    expect(sentToClient).toBeLessThan(10);
    expect(member).toBeLessThan(10);
  });
});
