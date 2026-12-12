import type {
  AutonomousSourcingCycleStatus,
  AutonomousSourcingOutsideCycleSpendStatus,
  AutonomousSourcingPauseReason,
  AutonomousSourcingStopReason,
} from "@provena/application";
import type {
  AutonomousSourcingCycleTrigger,
  AutonomousSourcingOutsideCycleSpendKind,
  AutonomousSourcingSpendSource,
} from "@provena/domain";

/**
 * A cost in the terms the page draws it: nothing, an exact amount, a known amount beside
 * a number of unknown costs, or only unknown costs. An unknown cost always carries the
 * amount the monthly cap counted for it. Amounts are US dollars, serialisable.
 */
export type AutonomousSourcingCostView =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "exact"; amountUsd: number }>
  | Readonly<{
      kind: "partly_unknown";
      knownUsd: number;
      unknownCount: number;
      countedUsd: number;
    }>
  | Readonly<{ kind: "unknown"; unknownCount: number; countedUsd: number }>;

export type AutonomousSourcingPerApprovedView =
  | Readonly<{ kind: "none" }>
  | Readonly<{
      kind: "per_approved";
      amountUsd: number;
      /** Part of the cost is unknown, so the figure is an estimate. */
      includesUnknown: boolean;
    }>;

export type AutonomousSourcingActivityCycleView = Readonly<{
  cycleId: string;
  cycleNumber: number;
  status: AutonomousSourcingCycleStatus;
  trigger: AutonomousSourcingCycleTrigger;
  stopReason: AutonomousSourcingStopReason | null;
  failureReason: string | null;
  /** When the cycle was created, as an ISO time. */
  createdAt: string;
  counts: Readonly<{
    companiesPlanned: number;
    searched: number;
    profilesFound: number;
    judged: number;
    queued: number;
    rejectSamples: number;
    /** What the cycle showed to Members: the results it queued and the samples drawn. */
    shown: number;
    waiting: number;
    approved: number;
    rejected: number;
  }>;
  /** The search cost plus the agent cost, which is the cycle's stored cost. */
  total: AutonomousSourcingCostView;
  exa: AutonomousSourcingCostView;
  ai: AutonomousSourcingCostView;
  perApproved: AutonomousSourcingPerApprovedView;
  callsInFlight: number;
}>;

export type AutonomousSourcingOutsideCycleRowView = Readonly<{
  kind: AutonomousSourcingOutsideCycleSpendKind;
  id: string;
  /** When it began, as an ISO time. */
  createdAt: string;
  status: AutonomousSourcingOutsideCycleSpendStatus;
  total: AutonomousSourcingCostView;
  exa: AutonomousSourcingCostView | null;
  ai: AutonomousSourcingCostView | null;
}>;

export type AutonomousSourcingMonthPartView = Readonly<{
  source: AutonomousSourcingSpendSource;
  count: number;
  total: AutonomousSourcingCostView;
}>;

export type AutonomousSourcingActivityView = Readonly<{
  roleId: string;
  cap: Readonly<{
    /** False for a Role never switched on, which has no row to hold a cap. */
    hasSettings: boolean;
    enabled: boolean;
    /** The lock version as digits, which a save sends back. */
    lockVersion: string;
    pauseReason: AutonomousSourcingPauseReason | null;
    /** The Role's own cap in whole dollars; null when it uses the policy's. */
    monthlyCapUsd: number | null;
    policyCapUsd: number;
    effectiveCapUsd: number;
  }>;
  month: Readonly<{
    /** The first instant of this month and of the next, as ISO times. */
    startsAt: string;
    resetsAt: string;
    /** What the month cost, which is the number the cap counts. */
    spentUsd: number;
    inFlightUsd: number;
    /** What is left under the cap after the month's spend and what is held for calls in progress. */
    remainingUsd: number;
    capReached: boolean;
    total: AutonomousSourcingCostView;
    /** The four sources in order. They add up to the month's spend. */
    parts: readonly AutonomousSourcingMonthPartView[];
  }>;
  cycles: readonly AutonomousSourcingActivityCycleView[];
  cyclesTruncated: boolean;
  other: readonly AutonomousSourcingOutsideCycleRowView[];
  otherTruncated: boolean;
}>;

/** Unavailable is never drawn as an empty table: an honest empty list is a ready view with no cycles. */
export type AutonomousSourcingActivityState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingActivityView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
