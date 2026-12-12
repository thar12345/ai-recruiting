import type {
  AutonomousSourcingCycleStatus,
  AutonomousSourcingReviewMetricsCycleRow,
  AutonomousSourcingReviewMetricsGroup,
  AutonomousSourcingReviewMetricsGroupRow,
  AutonomousSourcingReviewMetricsSignalRow,
  AutonomousSourcingReviewMetricsView,
} from "@provena/application";
import {
  autonomousSourcingSignalBuckets,
  autonomousSourcingTargetSourceGroups,
  type AutonomousSourcingSignalBucket,
  type AutonomousSourcingTargetSourceGroup,
} from "@provena/domain";

import { toAutonomousSourcingMetricsView } from "./autonomous-sourcing-metrics-view-model";

export const metricsRoleId = "00000000-0000-4000-8000-000000000201";
export const metricsRoleTwoId = "00000000-0000-4000-8000-000000000202";
export const metricsRoleThreeId = "00000000-0000-4000-8000-000000000203";
const cycleThree = "00000000-0000-4000-8000-000000000303";
const cycleTwo = "00000000-0000-4000-8000-000000000302";
const promptOne = "a7000000-0000-4000-8000-000000000001";
const promptTwo = "a7000000-0000-4000-8000-000000000002";
const policyOne = "a5000000-0000-4000-8000-000000000001";

export const metricsAsOf = new Date("2026-11-20T12:00:00.000Z");

const counts = (shown: number, decided: number, approved: number) => ({
  approved,
  decided,
  shown,
});

const noKey = {
  judgePromptVersionId: null,
  judgePromptVersionNumber: null,
  policyVersionId: null,
  policyVersionNumber: null,
};

type Triple = readonly [number, number, number];

/** The fourteen signal buckets, with the counts of the ones named and zeros for the rest. */
function signals(
  named: Readonly<Partial<Record<AutonomousSourcingSignalBucket, Triple>>>,
): readonly AutonomousSourcingReviewMetricsSignalRow[] {
  return autonomousSourcingSignalBuckets.map((bucket) => {
    const [shown, decided, approved] = named[bucket] ?? [0, 0, 0];
    return { bucket, ...counts(shown, decided, approved) };
  });
}

function companyGroups(
  named: Readonly<Partial<Record<AutonomousSourcingTargetSourceGroup, Triple>>>,
): readonly AutonomousSourcingReviewMetricsGroupRow[] {
  return autonomousSourcingTargetSourceGroups.map((group) => {
    const [shown, decided, approved] = named[group] ?? [0, 0, 0];
    return { group, ...counts(shown, decided, approved) };
  });
}

function cycleRow(
  cycleId: string | null,
  cycleNumber: number,
  status: AutonomousSourcingCycleStatus | null,
  roleCount: number,
  [shown, decided, approved]: Triple,
): AutonomousSourcingReviewMetricsCycleRow {
  return {
    cycleId,
    cycleNumber,
    roleCount,
    status,
    ...counts(shown, decided, approved),
  };
}

/**
 * One Role's group: 25 queued, 20 decided and 12 approved, in two cycles. The strong matches
 * have a rate (12 decided) and the maybes have too few (8). The sample has too few decisions.
 */
export const roleMetricsGroup: AutonomousSourcingReviewMetricsGroup = {
  byCycle: [
    cycleRow(cycleThree, 3, "completed", 1, [9, 8, 5]),
    cycleRow(cycleTwo, 2, "reviewing", 1, [16, 12, 7]),
  ],
  byCycleTruncated: false,
  byGroup: companyGroups({
    market: [2, 2, 2],
    member: [4, 3, 1],
    mentioned: [15, 12, 8],
    recommended: [4, 3, 1],
  }),
  bySignal: signals({
    acquired: [4, 2, 1],
    layoffs: [10, 10, 6],
    none: [5, 4, 3],
    untracked: [10, 6, 3],
  }),
  byVerdict: { maybe: counts(13, 8, 3), strong: counts(12, 12, 9) },
  decisionTime: {
    clampedCount: 1,
    count: 14,
    medianMs: 4_000,
    missingCount: 2,
    p90Ms: 3_600_000,
  },
  key: noKey,
  queue: counts(25, 20, 12),
  rejectSample: counts(5, 3, 2),
};

export const applicationRoleMetricsView: AutonomousSourcingReviewMetricsView = {
  groups: [roleMetricsGroup],
  perRole: null,
  perRoleTruncated: null,
  scope: {
    asOf: metricsAsOf,
    cyclesIncluded: 2,
    roleId: metricsRoleId,
    rolesIncluded: 1,
    split: "none",
    windowStartsAt: new Date("2026-08-22T12:00:00.000Z"),
  },
};

/** Every Role: cycle numbers across Roles, three Roles, a decision time of 1 minute 35 seconds. */
export const acrossMetricsGroup: AutonomousSourcingReviewMetricsGroup = {
  ...roleMetricsGroup,
  byCycle: [
    cycleRow(null, 1, null, 3, [14, 11, 6]),
    cycleRow(null, 2, null, 2, [11, 9, 6]),
  ],
  decisionTime: {
    clampedCount: 0,
    count: 12,
    medianMs: 95_000,
    missingCount: 0,
    p90Ms: 300_000,
  },
};

export const applicationAcrossMetricsView: AutonomousSourcingReviewMetricsView =
  {
    groups: [acrossMetricsGroup],
    perRole: [
      {
        queue: counts(12, 11, 7),
        rejectSample: counts(2, 1, 1),
        roleId: metricsRoleId,
      },
      {
        queue: counts(9, 6, 3),
        rejectSample: counts(2, 2, 1),
        roleId: metricsRoleTwoId,
      },
      {
        queue: counts(4, 3, 2),
        rejectSample: counts(1, 0, 0),
        roleId: metricsRoleThreeId,
      },
    ],
    perRoleTruncated: false,
    scope: {
      asOf: metricsAsOf,
      cyclesIncluded: 5,
      roleId: null,
      rolesIncluded: 3,
      split: "none",
      windowStartsAt: new Date("2026-08-22T12:00:00.000Z"),
    },
  };

/** Two judge prompt versions, newest first, over the Role's cycles. */
export const applicationPromptSplitView: AutonomousSourcingReviewMetricsView = {
  ...applicationRoleMetricsView,
  groups: [
    {
      ...roleMetricsGroup,
      byCycle: [roleMetricsGroup.byCycle[0]!],
      byGroup: companyGroups({ mentioned: [9, 8, 5] }),
      bySignal: signals({ layoffs: [9, 8, 5] }),
      byVerdict: { maybe: counts(4, 3, 2), strong: counts(5, 5, 3) },
      decisionTime: {
        clampedCount: 0,
        count: 8,
        medianMs: 3_000,
        missingCount: 0,
        p90Ms: 9_000,
      },
      key: {
        ...noKey,
        judgePromptVersionId: promptTwo,
        judgePromptVersionNumber: 2,
      },
      queue: counts(9, 8, 5),
      rejectSample: counts(2, 1, 1),
    },
    {
      ...roleMetricsGroup,
      byCycle: [roleMetricsGroup.byCycle[1]!],
      byGroup: companyGroups({
        market: [2, 2, 2],
        member: [4, 3, 1],
        mentioned: [6, 4, 3],
        recommended: [4, 3, 1],
      }),
      bySignal: signals({ untracked: [16, 12, 7] }),
      byVerdict: { maybe: counts(9, 5, 1), strong: counts(7, 7, 6) },
      key: {
        ...noKey,
        judgePromptVersionId: promptOne,
        judgePromptVersionNumber: 1,
      },
      queue: counts(16, 12, 7),
      rejectSample: counts(3, 2, 1),
    },
  ],
  scope: { ...applicationRoleMetricsView.scope, split: "judge_prompt" },
};

/** A settings split, version 1 only, which is the seeded version. */
export const applicationPolicySplitView: AutonomousSourcingReviewMetricsView = {
  ...applicationRoleMetricsView,
  groups: [
    {
      ...roleMetricsGroup,
      key: {
        ...noKey,
        policyVersionId: policyOne,
        policyVersionNumber: 1,
      },
    },
  ],
  scope: { ...applicationRoleMetricsView.scope, split: "policy" },
};

/** An empty window: one group of zeros, no cycle and no time. */
export const applicationEmptyMetricsView: AutonomousSourcingReviewMetricsView =
  {
    ...applicationRoleMetricsView,
    groups: [
      {
        ...roleMetricsGroup,
        byCycle: [],
        byGroup: companyGroups({}),
        bySignal: signals({}),
        byVerdict: { maybe: counts(0, 0, 0), strong: counts(0, 0, 0) },
        decisionTime: {
          clampedCount: 0,
          count: 0,
          medianMs: null,
          missingCount: 0,
          p90Ms: null,
        },
        queue: counts(0, 0, 0),
        rejectSample: counts(0, 0, 0),
      },
    ],
    scope: {
      ...applicationRoleMetricsView.scope,
      cyclesIncluded: 0,
      rolesIncluded: 0,
    },
  };

/** The titles of the two active Roles; the third Role is not active. */
export const metricsRoleTitles: ReadonlyMap<string, string> = new Map([
  [metricsRoleId, "Staff Engineer"],
  [metricsRoleTwoId, "Designer"],
]);

export const screenRoleMetricsView = toAutonomousSourcingMetricsView(
  90,
  applicationRoleMetricsView,
  null,
);
export const screenAcrossMetricsView = toAutonomousSourcingMetricsView(
  90,
  applicationAcrossMetricsView,
  metricsRoleTitles,
);
