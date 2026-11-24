import type { AutonomousSourcingCycleStatus } from "@provena/application";
import type {
  AutonomousSourcingReviewMetricsSplit,
  AutonomousSourcingReviewMetricsWindow,
  AutonomousSourcingSignalBucket,
  AutonomousSourcingTargetSourceGroup,
  AutonomousSourcingVerdict,
} from "@provena/domain";

/**
 * A rate in the terms the page draws it. Both carry how many of the shown results were
 * decided. Below the minimum there is no percentage at all, only how many decisions there are
 * and how many are needed. Serialisable.
 */
export type AutonomousSourcingRateView =
  | Readonly<{
      kind: "too_few";
      shown: number;
      decided: number;
      needed: number;
    }>
  | Readonly<{
      kind: "rate";
      shown: number;
      decided: number;
      approved: number;
      /** Approved of decided, from 0 to 1. */
      fraction: number;
    }>;

/** A length of time in whole seconds, split for the copy: 95 seconds is one minute and 35 seconds. */
export type AutonomousSourcingDurationView = Readonly<{
  minutes: number;
  seconds: number;
}>;

export type AutonomousSourcingDecisionTimeView =
  | Readonly<{
      kind: "too_few";
      count: number;
      needed: number;
      missingCount: number;
    }>
  | Readonly<{
      kind: "time";
      count: number;
      missingCount: number;
      /** Times at the one hour limit the browser clamps to. */
      clampedCount: number;
      median: AutonomousSourcingDurationView;
      /** Where the slowest tenth of the decisions starts. */
      slowest: AutonomousSourcingDurationView;
    }>;

export type AutonomousSourcingMetricsCycleRowView = Readonly<{
  /** The cycle's identifier for one Role, or the cycle number across Roles. */
  key: string;
  cycleNumber: number;
  /** Null across Roles, where a row is every Role's cycle with the number. */
  status: AutonomousSourcingCycleStatus | null;
  /** How many Roles ran a cycle with this number; null for one Role's own cycle. */
  roleCount: number | null;
  rate: AutonomousSourcingRateView;
}>;

/** What a group holds: every cycle, or the cycles of one version of the split's dimension. */
export type AutonomousSourcingMetricsGroupLabel =
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "judge_prompt"; versionNumber: number }>
  | Readonly<{ kind: "policy"; versionNumber: number }>;

export type AutonomousSourcingMetricsGroupView = Readonly<{
  key: string;
  label: AutonomousSourcingMetricsGroupLabel;
  queue: AutonomousSourcingRateView;
  rejectSample: AutonomousSourcingRateView;
  decisionTime: AutonomousSourcingDecisionTimeView;
  byCycle: readonly AutonomousSourcingMetricsCycleRowView[];
  byCycleTruncated: boolean;
  byVerdict: readonly Readonly<{
    verdict: Exclude<AutonomousSourcingVerdict, "no">;
    rate: AutonomousSourcingRateView;
  }>[];
  byGroup: readonly Readonly<{
    group: AutonomousSourcingTargetSourceGroup;
    rate: AutonomousSourcingRateView;
  }>[];
  bySignal: readonly Readonly<{
    bucket: AutonomousSourcingSignalBucket;
    rate: AutonomousSourcingRateView;
  }>[];
}>;

export type AutonomousSourcingMetricsRoleRowView = Readonly<{
  roleId: string;
  /** The Role's title, or null for a Role the home read does not list, which the page calls a Role not listed. */
  roleTitle: string | null;
  queue: AutonomousSourcingRateView;
  rejectSample: AutonomousSourcingRateView;
}>;

export type AutonomousSourcingMetricsView = Readonly<{
  roleId: string | null;
  window: AutonomousSourcingReviewMetricsWindow;
  split: AutonomousSourcingReviewMetricsSplit;
  /** When the figures are as of, as an ISO time. */
  asOf: string;
  rolesIncluded: number;
  cyclesIncluded: number;
  groups: readonly AutonomousSourcingMetricsGroupView[];
  /** Across Roles only. Null for one Role. */
  perRole: readonly AutonomousSourcingMetricsRoleRowView[] | null;
  perRoleTruncated: boolean;
}>;

/** What the Role titles of the cross-Role table came to. They are read apart from the figures. */
export type AutonomousSourcingMetricsRoleTitlesStatus =
  "ready" | "unavailable" | "not_needed";

/** Unavailable is never drawn as zeros: an honest empty window is a ready view with no cycles. */
export type AutonomousSourcingMetricsState =
  | Readonly<{
      status: "ready";
      view: AutonomousSourcingMetricsView;
      roleTitles: AutonomousSourcingMetricsRoleTitlesStatus;
    }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
