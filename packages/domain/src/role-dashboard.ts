/**
 * Lifecycle filters and health signals for the Roles register. The database
 * supplies immutable facts; this module owns the small product policy that
 * turns those facts into operator instructions.
 */

export const roleDashboardFilters = Object.freeze([
  "active",
  "draft",
  "archived",
] as const);

export const roleLifecycleStatuses = Object.freeze([
  "active",
  "archived",
  "draft",
  "paused",
] as const);

export type RoleDashboardFilter = (typeof roleDashboardFilters)[number];
export type RoleLifecycleStatus = (typeof roleLifecycleStatuses)[number];

export type RoleHealthFacts = Readonly<{
  approvedThisWeek: number;
  oldestPendingBusinessDays: number | null;
  pendingCount: number;
  totalSubmitted: number;
  weeklyTarget: number;
}>;

export type RoleHealthSignals = Readonly<{
  approvalSignal: "behind_target" | "on_target";
  pendingSignal: "current" | "none" | "overdue";
}>;

/** Active deliberately includes paused Roles so an operational Role cannot disappear. */
export function roleStatusMatchesDashboardFilter(
  status: RoleLifecycleStatus,
  filter: RoleDashboardFilter,
): boolean {
  switch (filter) {
    case "active":
      return status === "active" || status === "paused";
    case "draft":
      return status === "draft";
    case "archived":
      return status === "archived";
  }
}

/** Pending becomes actionable only after more than two whole business days. */
export function projectRoleHealthSignals(
  facts: RoleHealthFacts,
): RoleHealthSignals {
  return Object.freeze({
    approvalSignal:
      facts.approvedThisWeek < facts.weeklyTarget
        ? "behind_target"
        : "on_target",
    pendingSignal:
      facts.pendingCount === 0 || facts.oldestPendingBusinessDays === null
        ? "none"
        : facts.oldestPendingBusinessDays > 2
          ? "overdue"
          : "current",
  });
}
