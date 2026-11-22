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

/**
 * Why a target company is `not_found` or `dropped`. `low_approval` is the only
 * reason a Member's decisions can write, and only on `dropped`: the cycle
 * planner drops a company the Members keep rejecting, and a pin or a recovered
 * approval rate puts it back in the queue.
 *
 * The status reason CHECK on the target table holds the same list, and
 * `scripts/database/autonomous-sourcing-company-approval-catalogue.test.ts`
 * fails when it differs.
 */
export const autonomousSourcingTargetStatusReasons = [
  "no_match",
  "lookup_failed",
  "lookup_ambiguous",
  "lookup_interrupted",
  "query_refused",
  "duplicate_company",
  "low_approval",
] as const;
export type AutonomousSourcingTargetStatusReason =
  (typeof autonomousSourcingTargetStatusReasons)[number];
