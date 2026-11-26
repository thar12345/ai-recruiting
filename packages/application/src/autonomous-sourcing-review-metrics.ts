/**
 * PRO-660. How well a Role's autonomous review queue works, or every Role's: the share of
 * the results Members were shown that they approved, by cycle, by the judge's verdict, by the
 * company's group and by the market signals its search ran under, the reject sample on its
 * own, and how long Members take to decide. Every figure can be split by the judge prompt
 * version or the settings version the cycle ran under.
 *
 * The read is computed in PostgreSQL from the stored rows as of a time and over a window, so
 * a figure always agrees with the rows behind it. It returns counts, version numbers and
 * millisecond amounts only: never a person, a result, a decision, a name, a note or a reason.
 * The domain package holds the minimum number of decisions a rate needs and how a figure is
 * shown, which the page applies; this module checks the question before the port is reached.
 */

import {
  autonomousSourcingReviewMetricsSplits,
  autonomousSourcingReviewMetricsWindows,
  type AutonomousSourcingApprovalCounts,
  type AutonomousSourcingDecisionTime,
  type AutonomousSourcingReviewMetricsSplit,
  type AutonomousSourcingSignalBucket,
  type AutonomousSourcingTargetSourceGroup,
} from "@provena/domain";

import type { AutonomousSourcingCycleStatus } from "./autonomous-sourcing-cycle.ts";
import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";

export type AutonomousSourcingReviewMetricsQuery = Readonly<{
  /** One Role, or null for every Role. */
  roleId: string | null;
  /** The time the figures are as of: a decision or a judgement after it is not counted. */
  asOf: Date;
  /** Cycles made within this many days before the as-of time, or null for all of them. */
  windowDays: 30 | 90 | 365 | null;
  split: AutonomousSourcingReviewMetricsSplit;
}>;

/** What a split group is: the version it holds, in the dimension of the split. */
export type AutonomousSourcingReviewMetricsGroupKey = Readonly<{
  judgePromptVersionId: string | null;
  judgePromptVersionNumber: number | null;
  policyVersionId: string | null;
  policyVersionNumber: number | null;
}>;

/**
 * A cycle of one Role, or every Role's cycle with one number. Across Roles the cycle and its
 * status are null and `roleCount` is how many Roles ran a cycle with that number.
 */
export type AutonomousSourcingReviewMetricsCycleRow =
  AutonomousSourcingApprovalCounts &
    Readonly<{
      cycleId: string | null;
      cycleNumber: number;
      status: AutonomousSourcingCycleStatus | null;
      roleCount: number;
    }>;

export type AutonomousSourcingReviewMetricsGroupRow =
  AutonomousSourcingApprovalCounts &
    Readonly<{ group: AutonomousSourcingTargetSourceGroup }>;

export type AutonomousSourcingReviewMetricsSignalRow =
  AutonomousSourcingApprovalCounts &
    Readonly<{ bucket: AutonomousSourcingSignalBucket }>;

export type AutonomousSourcingReviewMetricsGroup = Readonly<{
  key: AutonomousSourcingReviewMetricsGroupKey;
  /** The results the judge sent to review: strong and maybe. */
  queue: AutonomousSourcingApprovalCounts;
  /** Judge rejections drawn for review, reported apart and never added to the queue. */
  rejectSample: AutonomousSourcingApprovalCounts;
  /** Newest first for one Role, oldest first across Roles; at most 100. */
  byCycle: readonly AutonomousSourcingReviewMetricsCycleRow[];
  byCycleTruncated: boolean;
  byVerdict: Readonly<{
    strong: AutonomousSourcingApprovalCounts;
    maybe: AutonomousSourcingApprovalCounts;
  }>;
  /** The four source groups, always. */
  byGroup: readonly AutonomousSourcingReviewMetricsGroupRow[];
  /** The twelve signal buckets, always. A search with several kinds is in each, so rows overlap. */
  bySignal: readonly AutonomousSourcingReviewMetricsSignalRow[];
  decisionTime: AutonomousSourcingDecisionTime;
}>;

export type AutonomousSourcingReviewMetricsRoleRow = Readonly<{
  roleId: string;
  queue: AutonomousSourcingApprovalCounts;
  rejectSample: AutonomousSourcingApprovalCounts;
}>;

export type AutonomousSourcingReviewMetricsView = Readonly<{
  scope: Readonly<{
    roleId: string | null;
    asOf: Date;
    /** The start of the window, or null when the window is all of time. */
    windowStartsAt: Date | null;
    split: AutonomousSourcingReviewMetricsSplit;
    rolesIncluded: number;
    cyclesIncluded: number;
  }>;
  /** One group with no split. A split lists its groups newest version first. */
  groups: readonly AutonomousSourcingReviewMetricsGroup[];
  /** Across Roles: each Role with a cycle in scope, most decided first, at most 500. Null for one Role. */
  perRole: readonly AutonomousSourcingReviewMetricsRoleRow[] | null;
  perRoleTruncated: boolean | null;
}>;

export type LoadAutonomousSourcingReviewMetricsPortResult =
  | Readonly<{ outcome: "loaded"; view: AutonomousSourcingReviewMetricsView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "invalid_request" }>
  | Readonly<{ outcome: "role_not_found" }>;

export interface AutonomousSourcingReviewMetricsPort {
  loadAutonomousSourcingReviewMetrics: (
    actor: AutonomousSourcingActor,
    query: AutonomousSourcingReviewMetricsQuery,
  ) => Promise<LoadAutonomousSourcingReviewMetricsPortResult>;
}

/** The windows in days: the domain's list ends with all of time, which the query writes as null. */
const dayWindows: readonly number[] =
  autonomousSourcingReviewMetricsWindows.filter(
    (window): window is Exclude<typeof window, "all"> => window !== "all",
  );

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * A question the read can answer: a Role by identifier or every Role, a real time, a window
 * of 30, 90 or 365 days or all of them, and one of the three splits. Anything else is refused
 * here and never reaches the database.
 */
export function isValidAutonomousSourcingReviewMetricsQuery(
  query: AutonomousSourcingReviewMetricsQuery,
): boolean {
  return (
    (query.roleId === null || uuidPattern.test(query.roleId)) &&
    query.asOf instanceof Date &&
    !Number.isNaN(query.asOf.getTime()) &&
    (query.windowDays === null ||
      dayWindows.includes(query.windowDays as number)) &&
    (autonomousSourcingReviewMetricsSplits as readonly unknown[]).includes(
      query.split,
    )
  );
}

export async function loadAutonomousSourcingReviewMetrics(
  port: AutonomousSourcingReviewMetricsPort,
  actor: AutonomousSourcingActor,
  query: AutonomousSourcingReviewMetricsQuery,
): Promise<LoadAutonomousSourcingReviewMetricsPortResult> {
  if (!isValidAutonomousSourcingReviewMetricsQuery(query)) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  return port.loadAutonomousSourcingReviewMetrics(actor, query);
}
