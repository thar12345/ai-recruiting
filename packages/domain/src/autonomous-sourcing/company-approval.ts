/**
 * What the Members' decisions say about one target company: how many of the
 * results its searches found they decided, and how many they approved. The
 * count is over current decisions only (one a later decision superseded is not
 * counted) and leaves out the reject sample, a check of the judge rather than of
 * the company.
 *
 * Two rules read it. The cycle planner drops a company the Members keep
 * turning away, and the target order ranks the companies of a source group by
 * how well their people were received. Both are integer arithmetic, so
 * PostgreSQL and TypeScript cannot round differently.
 *
 * `private.autonomous_sourcing_company_low_approval` and
 * `private.autonomous_sourcing_target_order` run the same rules in SQL, and
 * `company-approval.vectors.json` is executed by both.
 * `scripts/database/autonomous-sourcing-company-approval-catalogue.test.ts`
 * fails when a literal differs from the values here.
 */

export type AutonomousSourcingCompanyApprovalStats = Readonly<{
  /** Current, non-sample decisions on the company's results. */
  decided: number;
  /** Of those, the approvals. */
  approved: number;
}>;

export type AutonomousSourcingCompanyApprovalRule = Readonly<{
  /** The fewest decisions before a company can be dropped. */
  minDecisions: number;
  /** A company is dropped when fewer than this share of them are approvals. */
  maxApprovalPercent: number;
}>;

/** What the policy says when no later version changed it. */
export const autonomousSourcingCompanyApprovalDefaults = {
  maxApprovalPercent: 10,
  minDecisions: 10,
} as const satisfies AutonomousSourcingCompanyApprovalRule;

/** The range each policy column's CHECK allows, both ends included. */
export const autonomousSourcingCompanyApprovalRanges = {
  maxApprovalPercent: [0, 100],
  minDecisions: [1, 1000],
} as const;

/**
 * Whether a company is below the approval bar. A pinned company never is: a
 * Member who pinned it asked for it to be searched. The bar is strict, so 1
 * approval in 10 decisions is exactly 10% and is kept at the default rule.
 */
export function isAutonomousSourcingCompanyLowApproval(
  stats: AutonomousSourcingCompanyApprovalStats,
  rule: AutonomousSourcingCompanyApprovalRule,
  pinned: boolean,
): boolean {
  return (
    !pinned &&
    stats.decided >= rule.minDecisions &&
    stats.approved * 100 < rule.maxApprovalPercent * stats.decided
  );
}

/**
 * Orders two companies of one source group, the better received first. The score
 * is `(approved + 1) / (decided + 2)`, so a company nobody has decided on
 * scores one half: it sits between a well-received company and a poor one and is
 * not buried by a single rejection. Cross-multiplied, so no division rounds.
 * Negative when `left` sorts first, positive when `right` does, zero on a tie.
 */
export function compareAutonomousSourcingCompanyApproval(
  left: AutonomousSourcingCompanyApprovalStats,
  right: AutonomousSourcingCompanyApprovalStats,
): number {
  return (
    (right.approved + 1) * (left.decided + 2) -
    (left.approved + 1) * (right.decided + 2)
  );
}
