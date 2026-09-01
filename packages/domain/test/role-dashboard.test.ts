import { describe, expect, it } from "vitest";

import {
  projectRoleHealthSignals,
  roleStatusMatchesDashboardFilter,
  type RoleLifecycleStatus,
} from "../src/role-dashboard.js";

describe("Role dashboard policy", () => {
  it.each([
    ["active", "active", true],
    ["paused", "active", true],
    ["draft", "active", false],
    ["archived", "active", false],
    ["draft", "draft", true],
    ["active", "draft", false],
    ["archived", "archived", true],
    ["paused", "archived", false],
  ] as const)("maps %s to %s: %s", (status, filter, expected) => {
    expect(
      roleStatusMatchesDashboardFilter(
        status satisfies RoleLifecycleStatus,
        filter,
      ),
    ).toBe(expected);
  });

  it("signals a target shortfall and overdue pending client work independently", () => {
    const result = projectRoleHealthSignals({
      approvedThisWeek: 2,
      oldestPendingBusinessDays: 3,
      pendingCount: 4,
      totalSubmitted: 10,
      weeklyTarget: 3,
    });

    expect(result).toEqual({
      approvalSignal: "behind_target",
      pendingSignal: "overdue",
    });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("does not mark the second business day overdue", () => {
    expect(
      projectRoleHealthSignals({
        approvedThisWeek: 3,
        oldestPendingBusinessDays: 2,
        pendingCount: 1,
        totalSubmitted: 1,
        weeklyTarget: 3,
      }),
    ).toEqual({ approvalSignal: "on_target", pendingSignal: "current" });
  });

  it.each([null, 9])(
    "reports no pending instruction when the pending count is zero (%s days)",
    (oldestPendingBusinessDays) => {
      expect(
        projectRoleHealthSignals({
          approvedThisWeek: 3,
          oldestPendingBusinessDays,
          pendingCount: 0,
          totalSubmitted: 5,
          weeklyTarget: 3,
        }),
      ).toEqual({ approvalSignal: "on_target", pendingSignal: "none" });
    },
  );
});
