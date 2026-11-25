import type { AutonomousSourcingCycleStatus } from "@provena/application";
import type {
  AutonomousSourcingChatComparability,
  AutonomousSourcingOutcomeCounts,
  CandidacyOrigin,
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

/**
 * A cost per approved candidate in the terms the page draws it. `amount` is the known cost divided
 * by the approvals, in dollars, with how many costs are unknown beside it; `unknown` has costs but
 * none with a known amount, so it is never drawn as nothing. `not_comparable` is a chat side that
 * cannot be compared with the engine because some or all of its runs were on Crustdata, and
 * `no_chat_runs` has no chat-driven search at all in the window. Serialisable.
 */
export type AutonomousSourcingCostPerApprovedView =
  | Readonly<{ kind: "no_chat_runs" }>
  | Readonly<{ kind: "not_comparable"; reason: "crustdata" | "mixed" }>
  | Readonly<{ kind: "no_approvals" }>
  | Readonly<{ kind: "unknown"; approved: number; unknownCount: number }>
  | Readonly<{
      kind: "amount";
      approved: number;
      perApprovedUsd: number;
      knownUsd: number;
      unknownCount: number;
      fewApprovals: boolean;
    }>;

export type AutonomousSourcingOutcomeEngineView = Readonly<{
  approved: number;
  /** Search and judging of the cycles only. */
  searchAndJudging: AutonomousSourcingCostPerApprovedView;
  /** The cost the monthly cap counted for the cycles divided by the approvals; null at no approvals. */
  countedAgainstCapUsd: number | null;
  /** The cycles with the spend outside them: builds, company checks and learning runs. */
  includingSetUp: AutonomousSourcingCostPerApprovedView;
  /** Replay spend, a line of its own that is part of neither figure. */
  replay: Readonly<{ count: number; knownUsd: number; unknownCount: number }>;
}>;

export type AutonomousSourcingOutcomeChatView = Readonly<{
  comparability: AutonomousSourcingChatComparability | null;
  roleCounts: Readonly<Record<AutonomousSourcingChatComparability, number>>;
  exaRuns: number;
  crustRuns: number;
  approved: number;
  approvedOnCrustdataRuns: number;
  searchAndJudging: AutonomousSourcingCostPerApprovedView;
  /** The approvals the conversation figure divides by: those of the Exa-only Roles. */
  conversationApproved: number;
  includingConversation: AutonomousSourcingCostPerApprovedView;
  unattributedAgentTurns: number;
}>;

/** A share of a denominator: counts only below the minimum sample. */
export type AutonomousSourcingOutcomeRateView =
  | Readonly<{
      kind: "too_few";
      numerator: number;
      denominator: number;
      needed: number;
    }>
  | Readonly<{
      kind: "rate";
      numerator: number;
      denominator: number;
      /** From 0 to 1. */
      fraction: number;
    }>;

export type AutonomousSourcingOutcomeOriginView = Readonly<{
  origin: CandidacyOrigin;
  counts: AutonomousSourcingOutcomeCounts;
  /** Contacted of approved. */
  contacted: AutonomousSourcingOutcomeRateView;
  /** Replied of contacted. */
  replied: AutonomousSourcingOutcomeRateView;
  /** Interested of contacted. */
  interested: AutonomousSourcingOutcomeRateView;
}>;

export type AutonomousSourcingOutcomeRoleRowView = Readonly<{
  roleId: string;
  roleTitle: string | null;
  approved: number;
  engine: AutonomousSourcingCostPerApprovedView;
  chat: AutonomousSourcingCostPerApprovedView;
}>;

export type AutonomousSourcingOutcomeView = Readonly<{
  roleId: string | null;
  window: AutonomousSourcingReviewMetricsWindow;
  asOf: string;
  rolesIncluded: number;
  engine: AutonomousSourcingOutcomeEngineView;
  chat: AutonomousSourcingOutcomeChatView;
  /** Sourcing first, then autonomous sourcing. */
  origins: readonly AutonomousSourcingOutcomeOriginView[];
  /** Across Roles only. Null for one Role. */
  perRole: readonly AutonomousSourcingOutcomeRoleRowView[] | null;
  perRoleTruncated: boolean;
}>;

/** The outcome read fails on its own: a failure leaves the review figures and shows only its own sections as unavailable. */
export type AutonomousSourcingOutcomeState =
  | Readonly<{
      status: "ready";
      view: AutonomousSourcingOutcomeView;
      roleTitles: AutonomousSourcingMetricsRoleTitlesStatus;
    }>
  | Readonly<{ status: "unavailable" }>;

/** Unavailable is never drawn as zeros: an honest empty window is a ready view with no cycles. */
export type AutonomousSourcingMetricsState =
  | Readonly<{
      status: "ready";
      view: AutonomousSourcingMetricsView;
      roleTitles: AutonomousSourcingMetricsRoleTitlesStatus;
      outcome: AutonomousSourcingOutcomeState;
    }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{
      status: "unavailable";
      outcome: AutonomousSourcingOutcomeState;
    }>;
