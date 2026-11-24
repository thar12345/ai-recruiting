import type {
  AutonomousSourcingReviewMetricsGroup,
  AutonomousSourcingReviewMetricsView,
} from "@provena/application";
import {
  describeAutonomousSourcingApprovalRate,
  describeAutonomousSourcingDecisionTime,
  type AutonomousSourcingApprovalCounts,
  type AutonomousSourcingDecisionTime,
  type AutonomousSourcingReviewMetricsWindow,
} from "@provena/domain";

import type {
  AutonomousSourcingDecisionTimeView,
  AutonomousSourcingDurationView,
  AutonomousSourcingMetricsGroupLabel,
  AutonomousSourcingMetricsGroupView,
  AutonomousSourcingMetricsView,
  AutonomousSourcingRateView,
} from "./autonomous-sourcing-metrics-state";

/** A rate as the page draws it: a percentage only from the minimum number of decisions. */
export function toAutonomousSourcingRateView(
  counts: AutonomousSourcingApprovalCounts,
): AutonomousSourcingRateView {
  const description = describeAutonomousSourcingApprovalRate(counts);
  if (description.kind === "too_few") {
    return Object.freeze({
      decided: description.decided,
      kind: "too_few",
      needed: description.needed,
      shown: counts.shown,
    });
  }
  return Object.freeze({
    approved: description.approved,
    decided: description.decided,
    fraction: description.approved / description.decided,
    kind: "rate",
    shown: description.shown,
  });
}

const millisecondsPerSecond = 1_000;
const secondsPerMinute = 60;

/** Whole seconds, rounded, in minutes and seconds. */
export function toAutonomousSourcingDurationView(
  milliseconds: number,
): AutonomousSourcingDurationView {
  const totalSeconds = Math.round(milliseconds / millisecondsPerSecond);
  return Object.freeze({
    minutes: Math.floor(totalSeconds / secondsPerMinute),
    seconds: totalSeconds % secondsPerMinute,
  });
}

export function toAutonomousSourcingDecisionTimeView(
  time: AutonomousSourcingDecisionTime,
): AutonomousSourcingDecisionTimeView {
  const description = describeAutonomousSourcingDecisionTime(time);
  if (description.kind === "too_few") {
    return Object.freeze({
      count: description.count,
      kind: "too_few",
      missingCount: time.missingCount,
      needed: description.needed,
    });
  }
  return Object.freeze({
    clampedCount: description.clampedCount,
    count: description.count,
    kind: "time",
    median: toAutonomousSourcingDurationView(description.medianMs),
    missingCount: description.missingCount,
    slowest: toAutonomousSourcingDurationView(description.p90Ms),
  });
}

function toGroupLabel(
  group: AutonomousSourcingReviewMetricsGroup,
  split: AutonomousSourcingReviewMetricsView["scope"]["split"],
): AutonomousSourcingMetricsGroupLabel {
  if (split === "judge_prompt") {
    return Object.freeze({
      kind: "judge_prompt",
      versionNumber: group.key.judgePromptVersionNumber ?? 0,
    });
  }
  if (split === "policy") {
    return Object.freeze({
      kind: "policy",
      versionNumber: group.key.policyVersionNumber ?? 0,
    });
  }
  return Object.freeze({ kind: "all" });
}

function toGroupView(
  group: AutonomousSourcingReviewMetricsGroup,
  split: AutonomousSourcingReviewMetricsView["scope"]["split"],
): AutonomousSourcingMetricsGroupView {
  return Object.freeze({
    byCycle: Object.freeze(
      group.byCycle.map((cycle) =>
        Object.freeze({
          cycleNumber: cycle.cycleNumber,
          key: cycle.cycleId ?? `number-${cycle.cycleNumber}`,
          rate: toAutonomousSourcingRateView(cycle),
          roleCount: cycle.cycleId === null ? cycle.roleCount : null,
          status: cycle.status,
        }),
      ),
    ),
    byCycleTruncated: group.byCycleTruncated,
    byGroup: Object.freeze(
      group.byGroup.map((row) =>
        Object.freeze({
          group: row.group,
          rate: toAutonomousSourcingRateView(row),
        }),
      ),
    ),
    bySignal: Object.freeze(
      group.bySignal.map((row) =>
        Object.freeze({
          bucket: row.bucket,
          rate: toAutonomousSourcingRateView(row),
        }),
      ),
    ),
    byVerdict: Object.freeze([
      Object.freeze({
        rate: toAutonomousSourcingRateView(group.byVerdict.strong),
        verdict: "strong" as const,
      }),
      Object.freeze({
        rate: toAutonomousSourcingRateView(group.byVerdict.maybe),
        verdict: "maybe" as const,
      }),
    ]),
    decisionTime: toAutonomousSourcingDecisionTimeView(group.decisionTime),
    key:
      split === "judge_prompt"
        ? `judge_prompt:${group.key.judgePromptVersionId}`
        : split === "policy"
          ? `policy:${group.key.policyVersionId}`
          : "all",
    label: toGroupLabel(group, split),
    queue: toAutonomousSourcingRateView(group.queue),
    rejectSample: toAutonomousSourcingRateView(group.rejectSample),
  });
}

/**
 * The figures as the page draws them. `roleTitles` names the active Roles that the cross-Role
 * table can link; a Role it does not name is a Role not listed (inactive, or past the cut of
 * the home list). Pass null when the titles could not be read, and the table says so instead of
 * calling every Role not listed.
 */
export function toAutonomousSourcingMetricsView(
  window: AutonomousSourcingReviewMetricsWindow,
  view: AutonomousSourcingReviewMetricsView,
  roleTitles: ReadonlyMap<string, string> | null,
): AutonomousSourcingMetricsView {
  return Object.freeze({
    asOf: view.scope.asOf.toISOString(),
    cyclesIncluded: view.scope.cyclesIncluded,
    groups: Object.freeze(
      view.groups.map((group) => toGroupView(group, view.scope.split)),
    ),
    perRole:
      view.perRole === null
        ? null
        : Object.freeze(
            view.perRole.map((row) =>
              Object.freeze({
                queue: toAutonomousSourcingRateView(row.queue),
                rejectSample: toAutonomousSourcingRateView(row.rejectSample),
                roleId: row.roleId,
                roleTitle: roleTitles?.get(row.roleId) ?? null,
              }),
            ),
          ),
    perRoleTruncated: view.perRoleTruncated ?? false,
    roleId: view.scope.roleId,
    rolesIncluded: view.scope.rolesIncluded,
    split: view.scope.split,
    window,
  });
}
