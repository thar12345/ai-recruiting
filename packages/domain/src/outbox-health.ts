/**
 * The alarms BUILD_PLAN's W9 row requires, as a pure evaluation over a counted
 * snapshot. Keeping the thresholds here rather than in a monitoring dashboard
 * means a change to them is reviewed, and a test can prove a synthetic aging or
 * dead-lettered row fires the alarm the runbook expects.
 */

import type { OutboxWorkloadLane } from "./outbox-dispatch.ts";

export type OutboxAlarmCode =
  | "outbox_backlog_age"
  | "outbox_backlog_depth"
  | "outbox_dead_letter"
  | "outbox_interactive_latency";

export type OutboxAlarmSeverity = "critical" | "warning";

export type OutboxAlarm = Readonly<{
  code: OutboxAlarmCode;
  /** The measured value, in milliseconds for an age and a count otherwise. */
  observed: number;
  severity: OutboxAlarmSeverity;
  threshold: number;
}>;

export type OutboxLaneBacklog = Readonly<{
  eligibleCount: number;
  lane: OutboxWorkloadLane;
  /** Oldest still-unpublished eligible row in the lane, or null when empty. */
  oldestEligibleSince: Date | null;
}>;

export type OutboxHealthSnapshot = Readonly<{
  deadLetteredCount: number;
  lanes: readonly OutboxLaneBacklog[];
  observedAt: Date;
}>;

const second = 1_000;
const minute = 60 * second;

/** ADR 0005's launch-blocking signals. */
export const outboxBacklogAgeThresholdMs = 2 * minute;
export const outboxInteractiveAgeThresholdMs = 1 * minute;
export const outboxBacklogDepthThreshold = 100;

function ageMs(observedAt: Date, since: Date | null): number | null {
  if (since === null) {
    return null;
  }
  return observedAt.getTime() - since.getTime();
}

/**
 * Evaluate one snapshot. Alarms are returned in a stable order so an operator
 * task or a page can be deduplicated on the list itself.
 */
export function evaluateOutboxHealth(
  snapshot: OutboxHealthSnapshot,
): readonly OutboxAlarm[] {
  const alarms: OutboxAlarm[] = [];

  let eligibleCount = 0;
  let oldestAge = 0;
  let oldestInteractiveAge = 0;

  for (const lane of snapshot.lanes) {
    eligibleCount += lane.eligibleCount;
    const age = ageMs(snapshot.observedAt, lane.oldestEligibleSince) ?? 0;
    oldestAge = Math.max(oldestAge, age);
    if (lane.lane === "interactive") {
      oldestInteractiveAge = Math.max(oldestInteractiveAge, age);
    }
  }

  if (snapshot.deadLetteredCount > 0) {
    alarms.push(
      Object.freeze({
        code: "outbox_dead_letter",
        observed: snapshot.deadLetteredCount,
        severity: "critical",
        threshold: 0,
      }),
    );
  }

  if (oldestInteractiveAge > outboxInteractiveAgeThresholdMs) {
    alarms.push(
      Object.freeze({
        code: "outbox_interactive_latency",
        observed: oldestInteractiveAge,
        severity: "critical",
        threshold: outboxInteractiveAgeThresholdMs,
      }),
    );
  }

  if (oldestAge > outboxBacklogAgeThresholdMs) {
    alarms.push(
      Object.freeze({
        code: "outbox_backlog_age",
        observed: oldestAge,
        severity: "warning",
        threshold: outboxBacklogAgeThresholdMs,
      }),
    );
  }

  if (eligibleCount > outboxBacklogDepthThreshold) {
    alarms.push(
      Object.freeze({
        code: "outbox_backlog_depth",
        observed: eligibleCount,
        severity: "warning",
        threshold: outboxBacklogDepthThreshold,
      }),
    );
  }

  return Object.freeze(alarms);
}
