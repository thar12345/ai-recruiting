import { daysBetweenTexts } from "./signal-days.ts";

/**
 * Whether a market company belongs on a Role's target list, and how fresh its
 * openness score is. A cycle adds the companies that fit and that have a fresh
 * score above zero, best score first; the fit decides whether a company may be
 * added, the score only orders those that fit.
 *
 * `private.market_company_fit` and `private.market_openness_fresh_score` run the
 * same rules in SQL, and `fit.vectors.json` is executed by both.
 * `scripts/database/market-signals-fit-catalogue.test.ts` fails when a policy
 * default or a CHECK range differs from the values here.
 */

export type MarketFitRule = Readonly<{
  /** The fewest people a company may have, from its latest headcount. */
  minHeadcount: number;
  /** The oldest the snapshot a headcount came from may be, in days. */
  headcountMaxAgeDays: number;
}>;

/** What the policy says when no later version changed it. */
export const marketFitDefaults = {
  headcountMaxAgeDays: 30,
  minHeadcount: 200,
  targetsMax: 30,
  targetsPerCycle: 5,
} as const satisfies MarketFitRule &
  Readonly<{ targetsMax: number; targetsPerCycle: number }>;

/** The range each policy column's CHECK allows, both ends included. */
export const marketFitRanges = {
  headcountMaxAgeDays: [1, 365],
  minHeadcount: [1, 10_000_000],
  targetsMax: [0, 500],
  targetsPerCycle: [0, 50],
} as const;

/** How many days old an openness score may be and still count. */
export const marketOpennessFreshDays = 2;

/** The order a failing company is checked in: the first rule it breaks is its reason. */
export const marketFitFailureReasons = [
  "no_role_industries",
  "no_industries",
  "industry_mismatch",
  "headcount_unknown",
  "headcount_stale",
  "headcount_below_floor",
] as const;

export type MarketFitFailureReason = (typeof marketFitFailureReasons)[number];

export type MarketFitCompany = Readonly<{
  /** The industries Crustdata listed for the company, as it wrote them. */
  industries: readonly string[];
  /** The latest headcount, or null when none was found. */
  latestHeadcount: number | null;
  /** The day of the snapshot that headcount came from, as `YYYY-MM-DD`. */
  latestSnapshotOn: string | null;
}>;

export type MarketFitResult =
  | Readonly<{ fit: true; matchedIndustries: readonly string[] }>
  | Readonly<{ fit: false; reason: MarketFitFailureReason }>;

/**
 * The key two industry labels are compared by: the label without the spaces at
 * its ends, in lower case. A label that is nothing but spaces has no key. SQL's
 * `lower(btrim(label))`, so it removes spaces only, as `btrim` does.
 */
export function marketIndustryKey(label: string): string | null {
  const key = label.replace(/^ +| +$/gu, "").toLowerCase();
  return key === "" ? null : key;
}

/** The distinct keys of a list of labels, in order of first appearance. */
export function marketIndustryKeys(labels: readonly string[]): string[] {
  const keys: string[] = [];
  for (const label of labels) {
    const key = marketIndustryKey(label);
    if (key !== null && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/**
 * Whether the company fits a Role whose companies have these industry keys at
 * `asOf`, a `YYYY-MM-DD` day. It fits when it shares an industry with them, its
 * latest headcount is known, from a snapshot no more than the rule's days old,
 * and at or above the floor. A fit carries the company's own labels that matched,
 * one for each key and in the company's order, so the reason shown to a Member
 * reads as Crustdata wrote it.
 */
export function isMarketCompanyFit(
  company: MarketFitCompany,
  roleIndustryKeys: readonly string[],
  rule: MarketFitRule,
  asOf: string,
): MarketFitResult {
  if (roleIndustryKeys.length === 0) {
    return { fit: false, reason: "no_role_industries" };
  }
  const matched: string[] = [];
  const matchedKeys: string[] = [];
  let hasIndustry = false;
  for (const label of company.industries) {
    const key = marketIndustryKey(label);
    if (key === null) continue;
    hasIndustry = true;
    if (roleIndustryKeys.includes(key) && !matchedKeys.includes(key)) {
      matchedKeys.push(key);
      matched.push(label);
    }
  }
  if (!hasIndustry) return { fit: false, reason: "no_industries" };
  if (matched.length === 0) return { fit: false, reason: "industry_mismatch" };
  if (company.latestHeadcount === null || company.latestSnapshotOn === null) {
    return { fit: false, reason: "headcount_unknown" };
  }
  const age = daysBetweenTexts(company.latestSnapshotOn, asOf);
  if (age === null || age > rule.headcountMaxAgeDays) {
    return { fit: false, reason: "headcount_stale" };
  }
  if (company.latestHeadcount < rule.minHeadcount) {
    return { fit: false, reason: "headcount_below_floor" };
  }
  return { fit: true, matchedIndustries: matched };
}

/**
 * Whether an openness score scored on `scoredOn` still counts at `asOf`: the day
 * it was scored is at most two days before. A score that was never scored does
 * not.
 */
export function isMarketOpennessFresh(
  scoredOn: string | null,
  asOf: string,
): boolean {
  if (scoredOn === null) return false;
  const age = daysBetweenTexts(scoredOn, asOf);
  return age !== null && age <= marketOpennessFreshDays;
}

/** The score when it is fresh, else zero: a stale or missing score orders and admits nothing. */
export function marketOpennessFreshScore(
  score: number | null,
  scoredOn: string | null,
  asOf: string,
): number {
  return score !== null && isMarketOpennessFresh(scoredOn, asOf) ? score : 0;
}
