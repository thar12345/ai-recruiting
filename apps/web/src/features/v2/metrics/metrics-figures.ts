import type { V2Focus } from "@/features/v2/kit/v2-focus-chips";

import {
  sampleMetricGroups,
  sampleMetricSignals,
  sampleMetricsSummaries,
  sampleMetricsWeekStarts,
  sampleMetricsWeeks,
  sampleMetricsWindowWeeks,
  type SampleMetricsSummary,
  type SampleMetricsTotals,
  type SamplePair,
} from "../sample-data/metrics";
import { sampleRoles, type SampleRoleId } from "../sample-data/shared";

/**
 * A rate, a cost per approval and a decision time each need this many
 * decisions or contacts before the page shows them. The real page takes the
 * number from `autonomousSourcingReviewMetricsMinDecisions` and
 * `autonomousSourcingOutcomeMetricsMinSample`; the sample-data preview cannot
 * import the domain package, so the figure is repeated here.
 */
export const minimumSample = 10;

export type MetricsWindow = "30" | "90" | "365" | "all";

export type MetricsState =
  "default" | "outcome-unavailable" | "review-unavailable";

export type MetricsAvailability = Readonly<{
  outcome: boolean;
  review: boolean;
}>;

export function availabilityOf(state: MetricsState): MetricsAvailability {
  return {
    outcome: state !== "outcome-unavailable",
    review: state !== "review-unavailable",
  };
}

export type Rate =
  | Readonly<{
      kind: "rate";
      ratio: number;
      numerator: number;
      denominator: number;
    }>
  | Readonly<{
      kind: "tooFew";
      numerator: number;
      denominator: number;
      needed: number;
    }>;

/** The share a count is of its base, or the counts when the base is too small. */
export function describeRate(numerator: number, denominator: number): Rate {
  if (denominator >= minimumSample) {
    return {
      kind: "rate",
      ratio: numerator / denominator,
      numerator,
      denominator,
    };
  }

  return { kind: "tooFew", numerator, denominator, needed: minimumSample };
}

/**
 * Mirrors the database's `percentile_disc`: the value at the rank
 * `ceil(p * n)` of the sorted values, never an average. Null below the minimum.
 */
export function percentileDisc(
  values: readonly number[],
  percentile: number,
): number | null {
  if (values.length < minimumSample) return null;
  const sorted = [...values].sort((left, right) => left - right);

  return sorted[Math.ceil(percentile * sorted.length) - 1] ?? null;
}

export function scopeRoles(focus: V2Focus): readonly SampleRoleId[] {
  if (focus.roleId !== null) return [focus.roleId];

  return sampleRoles
    .filter(
      (role) => focus.companyId === null || role.companyId === focus.companyId,
    )
    .map((role) => role.id);
}

type SummaryWindow = "30" | "90" | "365";

/** History is shorter than a year, so "All time" reads the 365-day figures. */
export function summaryWindow(window: MetricsWindow): SummaryWindow {
  return window === "all" ? "365" : window;
}

function addTotals(
  left: SampleMetricsTotals,
  right: SampleMetricsTotals,
): SampleMetricsTotals {
  return {
    found: left.found + right.found,
    shown: left.shown + right.shown,
    decided: left.decided + right.decided,
    approved: left.approved + right.approved,
    secondLookDecided: left.secondLookDecided + right.secondLookDecided,
    secondLookApproved: left.secondLookApproved + right.secondLookApproved,
    contacted: left.contacted + right.contacted,
    replied: left.replied + right.replied,
    interested: left.interested + right.interested,
    sentToClient: left.sentToClient + right.sentToClient,
    clientApproved: left.clientApproved + right.clientApproved,
    interviewing: left.interviewing + right.interviewing,
    hired: left.hired + right.hired,
    aiAnswered: left.aiAnswered + right.aiAnswered,
    aiHeld: left.aiHeld + right.aiHeld,
    spendCents: left.spendCents + right.spendCents,
  };
}

export const emptyTotals: SampleMetricsTotals = {
  found: 0,
  shown: 0,
  decided: 0,
  approved: 0,
  secondLookDecided: 0,
  secondLookApproved: 0,
  contacted: 0,
  replied: 0,
  interested: 0,
  sentToClient: 0,
  clientApproved: 0,
  interviewing: 0,
  hired: 0,
  aiAnswered: 0,
  aiHeld: 0,
  spendCents: 0,
};

function addPairs(left: SamplePair, right: SamplePair): SamplePair {
  return {
    decided: left.decided + right.decided,
    approved: left.approved + right.approved,
  };
}

const noPair: SamplePair = { decided: 0, approved: 0 };

/**
 * The figures for the roles in scope. Counts, splits and decision times are
 * added across roles; the cycle rows only exist for a single role.
 */
export function summarise(
  roleIds: readonly SampleRoleId[],
  window: MetricsWindow,
): SampleMetricsSummary {
  const summaries = roleIds.map(
    (roleId) => sampleMetricsSummaries[roleId][summaryWindow(window)],
  );

  return {
    ...summaries.reduce((sum, summary) => addTotals(sum, summary), emptyTotals),
    verdict: {
      strong: summaries.reduce(
        (sum, summary) => addPairs(sum, summary.verdict.strong),
        noPair,
      ),
      maybe: summaries.reduce(
        (sum, summary) => addPairs(sum, summary.verdict.maybe),
        noPair,
      ),
    },
    groups: {
      mentioned: pooledGroup(summaries, "mentioned"),
      member: pooledGroup(summaries, "member"),
      recommended: pooledGroup(summaries, "recommended"),
      market: pooledGroup(summaries, "market"),
    },
    signals: {
      layoffs: pooledSignal(summaries, "layoffs"),
      headcount_shrinking: pooledSignal(summaries, "headcount_shrinking"),
      down_round: pooledSignal(summaries, "down_round"),
      leadership_exits: pooledSignal(summaries, "leadership_exits"),
      none: pooledSignal(summaries, "none"),
    },
    cycles: summaries.length === 1 ? (summaries[0]?.cycles ?? []) : [],
    dwellSeconds: summaries.flatMap((summary) => summary.dwellSeconds),
  };
}

function pooledGroup(
  summaries: readonly SampleMetricsSummary[],
  group: (typeof sampleMetricGroups)[number],
): SamplePair {
  return summaries.reduce(
    (sum, summary) => addPairs(sum, summary.groups[group]),
    noPair,
  );
}

function pooledSignal(
  summaries: readonly SampleMetricsSummary[],
  signal: (typeof sampleMetricSignals)[number],
): SamplePair {
  return summaries.reduce(
    (sum, summary) => addPairs(sum, summary.signals[signal]),
    noPair,
  );
}

export type CostPerApproved = Readonly<{
  cents: number;
  approvals: number;
  fewApprovals: boolean;
}>;

/**
 * Spend over approvals, the second-look approvals included. Under the minimum
 * the amount is kept and flagged; with no approval there is no amount.
 */
export function costPerApproved(
  totals: SampleMetricsTotals,
): CostPerApproved | null {
  const approvals = totals.approved + totals.secondLookApproved;
  if (approvals === 0) return null;

  return {
    cents: totals.spendCents / approvals,
    approvals,
    fewApprovals: approvals < minimumSample,
  };
}

export const pipelineStepKeys = [
  "found",
  "shown",
  "decided",
  "approved",
  "contacted",
  "replied",
  "interested",
  "sentToClient",
  "clientApproved",
  "interviewing",
  "hired",
] as const;

export type PipelineStepKey = (typeof pipelineStepKeys)[number];

/** The first four steps come from the review read, the rest from the outcome read. */
export function pipelineStepRead(key: PipelineStepKey): "review" | "outcome" {
  return pipelineStepKeys.indexOf(key) < 4 ? "review" : "outcome";
}

export type PipelineStep = Readonly<{
  key: PipelineStepKey;
  count: number;
  /** The share of the step before it; null for the first step. */
  conversion: Rate | null;
}>;

export function pipelineSteps(
  totals: SampleMetricsTotals,
): readonly PipelineStep[] {
  return pipelineStepKeys.map((key, index) => {
    const previousKey = pipelineStepKeys[index - 1];

    return {
      key,
      count: totals[key],
      conversion:
        previousKey === undefined
          ? null
          : describeRate(totals[key], totals[previousKey]),
    };
  });
}

export type MetricsBucket = Readonly<{
  startMs: number;
  weekStartsMs: readonly number[];
}>;

export function bucketUnit(window: MetricsWindow): "week" | "month" {
  return window === "30" || window === "90" ? "week" : "month";
}

/** Weekly points for 30 and 90 days; monthly points for a year and all time. */
export function buckets(window: MetricsWindow): readonly MetricsBucket[] {
  if (bucketUnit(window) === "week") {
    const count = sampleMetricsWindowWeeks[summaryWindow(window)];

    return sampleMetricsWeekStarts.slice(-count).map((startMs) => ({
      startMs,
      weekStartsMs: [startMs],
    }));
  }

  const months = new Map<number, number[]>();
  for (const weekStartMs of sampleMetricsWeekStarts) {
    const date = new Date(weekStartMs);
    const monthStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    months.set(monthStart, [...(months.get(monthStart) ?? []), weekStartMs]);
  }

  return [...months].map(([startMs, weekStartsMs]) => ({
    startMs,
    weekStartsMs,
  }));
}

export function bucketTotals(
  roleIds: readonly SampleRoleId[],
  bucket: MetricsBucket,
): SampleMetricsTotals {
  return roleIds
    .flatMap((roleId) => sampleMetricsWeeks[roleId])
    .filter((week) => bucket.weekStartsMs.includes(week.weekStartMs))
    .reduce((sum, week) => addTotals(sum, week), emptyTotals);
}

export type TrendPoint = Readonly<{
  startMs: number;
  /** Approved of decided; null under the minimum decided in the bucket. */
  approvalRate: number | null;
  /** Replied of contacted; null under the minimum contacted in the bucket. */
  replyRate: number | null;
  approved: number;
  /** Null when the bucket has no approval. */
  cost: CostPerApproved | null;
}>;

export function trend(
  roleIds: readonly SampleRoleId[],
  window: MetricsWindow,
): readonly TrendPoint[] {
  return buckets(window).map((bucket) => {
    const totals = bucketTotals(roleIds, bucket);
    const approval = describeRate(totals.approved, totals.decided);
    const reply = describeRate(totals.replied, totals.contacted);

    return {
      startMs: bucket.startMs,
      approvalRate: approval.kind === "rate" ? approval.ratio : null,
      replyRate: reply.kind === "rate" ? reply.ratio : null,
      approved: totals.approved,
      cost: costPerApproved(totals),
    };
  });
}

/** Where a tooltip sits against its point, so it stays inside the chart. */
export function tooltipAlign(
  index: number,
  count: number,
): "start" | "center" | "end" {
  if (index === 0) return "start";
  if (index === count - 1) return "end";

  return "center";
}

/** The top of a chart axis: the largest value rounded up to a multiple of `unit`. */
export function niceMax(largest: number, unit: number): number {
  return Math.max(unit, Math.ceil(largest / unit) * unit);
}
