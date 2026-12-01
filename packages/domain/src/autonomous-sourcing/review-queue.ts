/**
 * The review queue of a Role in the persona mode. The Client Placement Lead reads it in three
 * groups that never mix: the strong cards, then the maybe cards, then the people the judge turned
 * away that the reviewer sample drew, each labelled a second look. Inside a group the order is the
 * fit rank (the most nice-to-haves met first) and then the oldest judgement. The Member may order
 * inside each group by the willingness score instead. The score never moves a card to another group
 * and never hides one.
 *
 * Each list is also a SQL literal in `private.load_autonomous_sourcing_role_review_queue`, and
 * `scripts/database/autonomous-sourcing-role-review-queue-catalogue.test.ts` fails when one differs
 * from the values here. The queue sorts and the decision vocabulary are the one-click review's own:
 * see `review-decision.ts`.
 */

export const autonomousSourcingReviewQueueGroups = Object.freeze([
  "strong",
  "maybe",
  "second_look",
] as const);
export type AutonomousSourcingReviewQueueGroup =
  (typeof autonomousSourcingReviewQueueGroups)[number];

/**
 * The group of a judged card, or null for a rejection that was not drawn into the reviewer sample,
 * which the queue never lists.
 */
export function autonomousSourcingReviewQueueGroupOf(
  input: Readonly<{
    verdict: "strong" | "maybe" | "no";
    rejectSample: boolean;
  }>,
): AutonomousSourcingReviewQueueGroup | null {
  if (input.rejectSample) return "second_look";
  return input.verdict === "no" ? null : input.verdict;
}

/**
 * True when no group comes before one that an earlier card was in. A page that fails this was
 * ordered by something other than the group first.
 */
export function isAutonomousSourcingReviewQueueInGroupOrder(
  groups: readonly AutonomousSourcingReviewQueueGroup[],
): boolean {
  let highest = 0;
  for (const group of groups) {
    const index = autonomousSourcingReviewQueueGroups.indexOf(group);
    if (index < highest) return false;
    highest = index;
  }
  return true;
}

export const autonomousSourcingReviewQueueOutcomes = Object.freeze([
  "loaded",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "not_role_personas",
] as const);
export type AutonomousSourcingReviewQueueOutcome =
  (typeof autonomousSourcingReviewQueueOutcomes)[number];

/** What found a person: a Role persona, or the company search of the engine before personas. */
export const autonomousSourcingReviewQueueFoundByKinds = Object.freeze([
  "role_persona",
  "company_search",
] as const);
export type AutonomousSourcingReviewQueueFoundByKind =
  (typeof autonomousSourcingReviewQueueFoundByKinds)[number];

/** Whether a persona search looked at one company or at the market. */
export const autonomousSourcingReviewQueueSearchScopes = Object.freeze([
  "company",
  "market",
] as const);
export type AutonomousSourcingReviewQueueSearchScope =
  (typeof autonomousSourcingReviewQueueSearchScopes)[number];

/** Whether a must-have reading rests on what the profile states or on what the judge inferred. */
export const autonomousSourcingReviewQueueReadingBases = Object.freeze([
  "stated",
  "inferred",
] as const);
export type AutonomousSourcingReviewQueueReadingBasis =
  (typeof autonomousSourcingReviewQueueReadingBases)[number];

export const autonomousSourcingReviewQueuePageSizeDefault = 25;
export const autonomousSourcingReviewQueuePageSizeMaximum = 50;
export const autonomousSourcingReviewQueuePageOffsetMaximum = 10_000;
/** How many of the Member's current decisions the queue read lists. */
export const autonomousSourcingReviewQueueDecidedLimit = 20;
/** How many live market signals of the employer a card lists. */
export const autonomousSourcingReviewQueueSignalsPerCard = 5;
