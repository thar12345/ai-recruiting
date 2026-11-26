/**
 * What an approved candidate cost, and what happened to the candidates after approval.
 *
 * Cost per approved candidate divides the cost whose real amount is known by the
 * approvals. It is a floor, not a bill: costs whose amount is unknown are counted beside
 * every figure and never read as zero, and a cost that cannot be compared is never shown
 * as a number. A rate after approval (contacted, replied, interested) is shown only when
 * its denominator reaches the minimum sample; below it only the counts are shown. The rules
 * here are display rules: no SQL rule reads the minimum.
 *
 * The comparabilities, the label sources and the outcome origins are also literals in
 * `supabase/migrations/*_autonomous_sourcing_outcome_metrics.sql`.
 * `scripts/database/autonomous-sourcing-outcome-metrics-catalogue.test.ts` fails when a
 * literal differs from the values here.
 */

import { candidacyOrigins } from "../candidacy-origin.ts";
import { replyLabelSources } from "../triage/labels.ts";
import {
  describeAutonomousSourcingCost,
  type AutonomousSourcingCostPart,
} from "./spend.ts";

/** Denominator an outcome rate needs, and approvals a cost per approved is called well-founded at. */
export const autonomousSourcingOutcomeMetricsMinSample = 10;

/**
 * Whether a Role's chat-driven sourcing can be compared with the engine. Exa runs record
 * their dollar cost; a Crustdata run's spend is credits and has no dollar amount here.
 * `exa_only` can be compared in full. `partly_crustdata` has both kinds of run, so only the
 * Exa runs are compared and the conversation is left out. `crustdata_only` cannot be
 * compared. `no_chat_runs` has no chat-driven search in the window at all.
 */
export const autonomousSourcingChatComparabilities = [
  "exa_only",
  "partly_crustdata",
  "crustdata_only",
  "no_chat_runs",
] as const;
export type AutonomousSourcingChatComparability =
  (typeof autonomousSourcingChatComparabilities)[number];

/** Who set the label of a reply: the classifier (`ai`) or a Member. */
export const autonomousSourcingLabelSources = replyLabelSources;
export type AutonomousSourcingLabelSource =
  (typeof autonomousSourcingLabelSources)[number];

/** The origins whose outcomes are reported, one set of counts for each. */
export const autonomousSourcingOutcomeOrigins = candidacyOrigins;

/** The comparability a Role has from the kinds of chat-driven search run it had. */
export function autonomousSourcingChatComparabilityOf(runs: {
  exaRuns: number;
  crustRuns: number;
}): AutonomousSourcingChatComparability {
  if (runs.exaRuns > 0) {
    return runs.crustRuns > 0 ? "partly_crustdata" : "exa_only";
  }
  return runs.crustRuns > 0 ? "crustdata_only" : "no_chat_runs";
}

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * What became of the candidates of one origin approved in a window. Each count is a subset of
 * the one before it: approved, contacted (a first email was sent), replied (a reply was
 * matched after contact) and interested (the latest conversation is labelled interested).
 * The labels of the replied candidates are split by who set them.
 */
export type AutonomousSourcingOutcomeCounts = Readonly<{
  approved: number;
  contacted: number;
  replied: number;
  interested: number;
  labelledByAi: number;
  labelledByMember: number;
  unlabelled: number;
  interestedByAi: number;
  interestedByMember: number;
}>;

export const emptyAutonomousSourcingOutcomeCounts: AutonomousSourcingOutcomeCounts =
  Object.freeze({
    approved: 0,
    contacted: 0,
    interested: 0,
    interestedByAi: 0,
    interestedByMember: 0,
    labelledByAi: 0,
    labelledByMember: 0,
    replied: 0,
    unlabelled: 0,
  });

/**
 * Whole numbers; interested no more than replied, replied no more than contacted and contacted
 * no more than approved; the labelled and unlabelled replies adding up to the replies; and the
 * interested split adding up to the interested, each part inside its own label source.
 */
export function isAutonomousSourcingOutcomeCountsValid(
  counts: AutonomousSourcingOutcomeCounts,
): boolean {
  return (
    isCount(counts.approved) &&
    isCount(counts.contacted) &&
    isCount(counts.replied) &&
    isCount(counts.interested) &&
    isCount(counts.labelledByAi) &&
    isCount(counts.labelledByMember) &&
    isCount(counts.unlabelled) &&
    isCount(counts.interestedByAi) &&
    isCount(counts.interestedByMember) &&
    counts.interested <= counts.replied &&
    counts.replied <= counts.contacted &&
    counts.contacted <= counts.approved &&
    counts.labelledByAi + counts.labelledByMember + counts.unlabelled ===
      counts.replied &&
    counts.interestedByAi + counts.interestedByMember === counts.interested &&
    counts.interestedByAi <= counts.labelledByAi &&
    counts.interestedByMember <= counts.labelledByMember
  );
}

export type AutonomousSourcingOutcomeRate =
  | Readonly<{
      kind: "too_few";
      numerator: number;
      denominator: number;
      needed: number;
    }>
  | Readonly<{ kind: "rate"; numerator: number; denominator: number }>;

/**
 * A share of a denominator. Below the minimum sample there is no rate at all, not even a
 * rounded one, only the counts and how many are needed. A numerator larger than its
 * denominator throws, so a rate is never made of numbers that contradict each other.
 */
export function describeAutonomousSourcingOutcomeRate(
  numerator: number,
  denominator: number,
): AutonomousSourcingOutcomeRate {
  if (!isCount(numerator) || !isCount(denominator) || numerator > denominator) {
    throw new RangeError("The outcome counts contradict each other.");
  }
  if (denominator < autonomousSourcingOutcomeMetricsMinSample) {
    return Object.freeze({
      denominator,
      kind: "too_few",
      needed: autonomousSourcingOutcomeMetricsMinSample,
      numerator,
    });
  }
  return Object.freeze({ denominator, kind: "rate", numerator });
}

/**
 * How a cost per approved candidate reads. `not_comparable` is a side that cannot be compared.
 * `no_approvals` has nothing to divide by. `unknown` has costs but none of them has a known
 * amount, so no figure exists and it is never shown as nothing. `amount` is the known cost
 * divided by the approvals, to the nearest micro-dollar (halves round up), with how many costs
 * are unknown beside it and whether the approvals are under the minimum sample.
 */
export type AutonomousSourcingCostPerApprovedDescription =
  | Readonly<{ kind: "not_comparable" }>
  | Readonly<{ kind: "no_approvals" }>
  | Readonly<{ kind: "unknown"; unknownCount: number; approved: number }>
  | Readonly<{
      kind: "amount";
      perApprovedMicroUsd: number;
      unknownCount: number;
      approved: number;
      knownMicroUsd: number;
      fewApprovals: boolean;
    }>;

/** Rounds a quotient of whole numbers to the nearest whole number, halves up, in exact arithmetic. */
function roundedQuotient(dividend: number, divisor: number): number {
  return Math.floor((dividend * 2 + divisor) / (divisor * 2));
}

export function describeAutonomousSourcingCostPerApproved(
  cost: AutonomousSourcingCostPart,
  approved: number,
  comparable = true,
): AutonomousSourcingCostPerApprovedDescription {
  if (
    !isCount(approved) ||
    !isCount(cost.knownMicroUsd) ||
    !isCount(cost.unknownCount) ||
    !isCount(cost.chargedMicroUsd) ||
    cost.knownMicroUsd > cost.chargedMicroUsd
  ) {
    throw new RangeError("The cost and the approvals must be counts.");
  }
  if (!comparable) return Object.freeze({ kind: "not_comparable" });
  if (approved === 0) return Object.freeze({ kind: "no_approvals" });
  const description = describeAutonomousSourcingCost({
    chargedMicroUsd: cost.knownMicroUsd,
    knownMicroUsd: cost.knownMicroUsd,
    unknownCount: cost.unknownCount,
  });
  if (description.kind === "unknown") {
    return Object.freeze({
      approved,
      kind: "unknown",
      unknownCount: cost.unknownCount,
    });
  }
  return Object.freeze({
    approved,
    fewApprovals: approved < autonomousSourcingOutcomeMetricsMinSample,
    kind: "amount",
    knownMicroUsd: cost.knownMicroUsd,
    perApprovedMicroUsd: roundedQuotient(cost.knownMicroUsd, approved),
    unknownCount: cost.unknownCount,
  });
}
