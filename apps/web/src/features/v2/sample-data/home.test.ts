import { describe, expect, it } from "vitest";

import {
  sampleHomeDashboard,
  sampleHomeEmptyDashboard,
  type HomeDashboard,
} from "./home";
import { sampleRoles } from "./shared";

function counts(dashboard: HomeDashboard): readonly number[] {
  return [
    ...Object.values(dashboard.candidatesToReview),
    ...Object.values(dashboard.clientDecisions),
    ...Object.values(dashboard.approvals),
  ];
}

describe("the /v2 Home sample data", () => {
  const roleIds: readonly string[] = sampleRoles.map((role) => role.id);

  it("points every role at a role that exists", () => {
    for (const role of sampleHomeDashboard.activeRoles) {
      expect(roleIds).toContain(role.roleId);
    }
    for (const item of sampleHomeDashboard.dueToday) {
      expect(roleIds).toContain(item.roleId);
    }
  });

  it("gives every due item its own id", () => {
    const ids = sampleHomeDashboard.dueToday.map((item) => item.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("holds non-negative whole counts and weekly targets of at least one", () => {
    for (const count of counts(sampleHomeDashboard)) {
      expect(Number.isInteger(count)).toBe(true);
      expect(count).toBeGreaterThanOrEqual(0);
    }
    for (const role of sampleHomeDashboard.activeRoles) {
      expect(role.weeklyApprovalTarget).toBeGreaterThanOrEqual(1);
      expect(role.approvedThisWeek).toBeGreaterThanOrEqual(0);
    }
  });

  it("has no more clients past their chase date than awaiting a decision", () => {
    const { awaiting, pastChaseDate } = sampleHomeDashboard.clientDecisions;

    expect(pastChaseDate).toBeLessThanOrEqual(awaiting);
  });

  it("has an empty dashboard with every count zero and no rows", () => {
    expect(counts(sampleHomeEmptyDashboard).every((count) => count === 0)).toBe(
      true,
    );
    expect(sampleHomeEmptyDashboard.activeRoles).toEqual([]);
    expect(sampleHomeEmptyDashboard.dueToday).toEqual([]);
  });
});
