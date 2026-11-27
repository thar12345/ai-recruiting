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
 * Why a target company is `not_found` or `dropped`. Only a `dropped` company
 * carries the last six. `low_approval` and `too_strong_rejects` are the two a
 * Member's decisions can write: the cycle planner drops a company the Members keep
 * rejecting, or keep rejecting as too strong for the Role, and a pin or a recovered
 * rate puts it back in the queue. The three `above_client` reasons and
 * `stage_unknown` come from the company stage rule, see `company-stage.ts`: a
 * company stronger than the client is left out, and one whose size is not known is
 * held for a lookup. A pin puts all of them back.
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
  "above_client",
  "above_client_growth_unknown",
  "above_client_by_funding",
  "stage_unknown",
  "too_strong_rejects",
] as const;
export type AutonomousSourcingTargetStatusReason =
  (typeof autonomousSourcingTargetStatusReasons)[number];
