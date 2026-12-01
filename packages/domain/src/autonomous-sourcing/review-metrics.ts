/**
 * How well the autonomous review queue works, and how a figure of it is shown.
 *
 * A rate is the share of the decided results a Member approved. It is shown only
 * when enough results are decided, and always beside how many of the shown results
 * were decided, so a small or one-sided sample is never read as a measured one.
 * The time a Member takes is the card's own measured dwell, summarised by its median
 * and its slowest tenth, never a mean, and it is shown only when enough dwell times
 * exist. The rules here are display rules: no SQL rule reads the minimum.
 *
 * The split modes, the windows, the signal buckets and the dwell maximum are also
 * literals in `supabase/migrations/*_autonomous_sourcing_review_metrics.sql`.
 * `scripts/database/autonomous-sourcing-review-metrics-catalogue.test.ts` fails when
 * a literal differs from the values here.
 */

import {
  marketSignalSearchKinds,
  type MarketSignalSearchKind,
} from "../market-signals/signal-kinds.ts";
import { autonomousSourcingReviewDwellMaxMs } from "./review-reason.ts";

/** Decisions a rate needs, and dwell times a time figure needs, before it is shown. */
export const autonomousSourcingReviewMetricsMinDecisions = 10;

/** The days a window reaches back from the as-of time, or all of them. */
export const autonomousSourcingReviewMetricsWindows = [
  30,
  90,
  365,
  "all",
] as const;
export type AutonomousSourcingReviewMetricsWindow =
  (typeof autonomousSourcingReviewMetricsWindows)[number];
export const autonomousSourcingReviewMetricsDefaultWindow = 90 as const;

/** One dimension at a time: no split, the judge prompt version or the settings version. */
export const autonomousSourcingReviewMetricsSplits = [
  "none",
  "judge_prompt",
  "policy",
] as const;
export type AutonomousSourcingReviewMetricsSplit =
  (typeof autonomousSourcingReviewMetricsSplits)[number];

/**
 * The market signal rows of a figure: one for each company-wide kind a search's company
 * had live when it was dispatched, `none` for a company that was scored with nothing
 * live (or with only a team signal) and `untracked` for one that was not tracked, was
 * never scored or had a stale score. A kind that always names a team is never recorded
 * on a search, so it has no row. A search with several kinds is counted in each, so the
 * rows overlap.
 */
export type AutonomousSourcingSignalBucket =
  MarketSignalSearchKind | "none" | "untracked";
export const autonomousSourcingSignalBuckets: readonly AutonomousSourcingSignalBucket[] =
  Object.freeze([...marketSignalSearchKinds, "none", "untracked"]);

/** The days of a window, or null for all of them. */
export function autonomousSourcingReviewMetricsWindowDays(
  window: AutonomousSourcingReviewMetricsWindow,
): 30 | 90 | 365 | null {
  return window === "all" ? null : window;
}

export type AutonomousSourcingApprovalCounts = Readonly<{
  /** Results a Member was shown or could be shown: the queue, or the drawn sample. */
  shown: number;
  /** Shown results that have a current decision. A changed mind counts once. */
  decided: number;
  /** Decided results whose current decision is an approval. */
  approved: number;
}>;

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Whole numbers with approved no more than decided, and decided no more than shown. */
export function isAutonomousSourcingApprovalCountsValid(
  counts: AutonomousSourcingApprovalCounts,
): boolean {
  return (
    isCount(counts.shown) &&
    isCount(counts.decided) &&
    isCount(counts.approved) &&
    counts.approved <= counts.decided &&
    counts.decided <= counts.shown
  );
}

export type AutonomousSourcingApprovalRate =
  | Readonly<{ kind: "too_few"; decided: number; needed: number }>
  | Readonly<{
      kind: "rate";
      approved: number;
      decided: number;
      shown: number;
    }>;

/**
 * Below the minimum there is no rate at all, not even a rounded one, only how many
 * decisions there are and how many are needed. Counts that cannot be right throw, so a
 * figure is never made of numbers that contradict each other.
 */
export function describeAutonomousSourcingApprovalRate(
  counts: AutonomousSourcingApprovalCounts,
): AutonomousSourcingApprovalRate {
  if (!isAutonomousSourcingApprovalCountsValid(counts)) {
    throw new RangeError("The approval counts contradict each other.");
  }
  if (counts.decided < autonomousSourcingReviewMetricsMinDecisions) {
    return Object.freeze({
      decided: counts.decided,
      kind: "too_few",
      needed: autonomousSourcingReviewMetricsMinDecisions,
    });
  }
  return Object.freeze({
    approved: counts.approved,
    decided: counts.decided,
    kind: "rate",
    shown: counts.shown,
  });
}

export type AutonomousSourcingDecisionTime = Readonly<{
  /** Original decisions that carry a measured dwell time. */
  count: number;
  /** Original decisions with no dwell time, which are left out of the figures. */
  missingCount: number;
  /** Dwell times at the one hour maximum, which the browser clamps to. */
  clampedCount: number;
  /** The median dwell time in milliseconds; null when there is none. */
  medianMs: number | null;
  /** The dwell time the slowest tenth starts at, in milliseconds; null when there is none. */
  p90Ms: number | null;
}>;

/**
 * Whole numbers, no more clamped times than times, and a median and a slowest-tenth
 * time that are both there or both not, in order, and within the dwell maximum.
 */
export function isAutonomousSourcingDecisionTimeValid(
  time: AutonomousSourcingDecisionTime,
): boolean {
  if (
    !isCount(time.count) ||
    !isCount(time.missingCount) ||
    !isCount(time.clampedCount) ||
    time.clampedCount > time.count
  ) {
    return false;
  }
  if (time.medianMs === null || time.p90Ms === null) {
    return time.count === 0 && time.medianMs === null && time.p90Ms === null;
  }
  return (
    time.count > 0 &&
    isCount(time.medianMs) &&
    isCount(time.p90Ms) &&
    time.medianMs <= time.p90Ms &&
    time.p90Ms <= autonomousSourcingReviewDwellMaxMs
  );
}

export type AutonomousSourcingDecisionTimeDescription =
  | Readonly<{ kind: "too_few"; count: number; needed: number }>
  | Readonly<{
      kind: "time";
      medianMs: number;
      p90Ms: number;
      count: number;
      missingCount: number;
      clampedCount: number;
    }>;

/** Shown only when enough decisions carry a dwell time. A contradictory figure throws. */
export function describeAutonomousSourcingDecisionTime(
  time: AutonomousSourcingDecisionTime,
): AutonomousSourcingDecisionTimeDescription {
  if (!isAutonomousSourcingDecisionTimeValid(time)) {
    throw new RangeError("The decision time figures contradict each other.");
  }
  if (
    time.count < autonomousSourcingReviewMetricsMinDecisions ||
    time.medianMs === null ||
    time.p90Ms === null
  ) {
    return Object.freeze({
      count: time.count,
      kind: "too_few",
      needed: autonomousSourcingReviewMetricsMinDecisions,
    });
  }
  return Object.freeze({
    clampedCount: time.clampedCount,
    count: time.count,
    kind: "time",
    medianMs: time.medianMs,
    missingCount: time.missingCount,
    p90Ms: time.p90Ms,
  });
}
