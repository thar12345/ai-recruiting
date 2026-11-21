/**
 * Where a company on a Role's target list came from. The tuple is in rank
 * order: a company listed by more than one group sorts by the earliest group
 * it came from, so a company the Role Brain named is searched before one a
 * Member added, that before one the agent recommended, and that before one the
 * market signals suggested.
 *
 * The same order is written in SQL, in `private.autonomous_sourcing_target_order`
 * and the source table's CHECK, because the cycle planner runs in the database.
 * `scripts/database/autonomous-sourcing-target-group-catalogue.test.ts` fails
 * when either differs from this tuple.
 */
export const autonomousSourcingTargetSourceGroups = [
  "mentioned",
  "member",
  "recommended",
  "market",
] as const;
export type AutonomousSourcingTargetSourceGroup =
  (typeof autonomousSourcingTargetSourceGroups)[number];
