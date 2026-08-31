import { describe, expect, it } from "vitest";

import {
  evaluateOutboxHealth,
  outboxBacklogAgeThresholdMs,
  outboxBacklogDepthThreshold,
  outboxInteractiveAgeThresholdMs,
  type OutboxHealthSnapshot,
} from "../src/index.js";

const observedAt = new Date("2026-08-31T12:00:00.000Z");

function ageing(ms: number): Date {
  return new Date(observedAt.getTime() - ms);
}

function snapshot(
  overrides: Partial<OutboxHealthSnapshot> = {},
): OutboxHealthSnapshot {
  return Object.freeze({
    deadLetteredCount: 0,
    lanes: Object.freeze([
      Object.freeze({
        eligibleCount: 0,
        lane: "interactive" as const,
        oldestEligibleSince: null,
      }),
      Object.freeze({
        eligibleCount: 0,
        lane: "integration" as const,
        oldestEligibleSince: null,
      }),
    ]),
    observedAt,
    ...overrides,
  });
}

describe("evaluateOutboxHealth", () => {
  it("is silent on a healthy snapshot", () => {
    expect(evaluateOutboxHealth(snapshot())).toEqual([]);
  });

  it("raises a critical alarm for any dead letter", () => {
    expect(evaluateOutboxHealth(snapshot({ deadLetteredCount: 1 }))).toEqual([
      {
        code: "outbox_dead_letter",
        observed: 1,
        severity: "critical",
        threshold: 0,
      },
    ]);
  });

  it("holds interactive work to the tighter one-minute bound", () => {
    const age = outboxInteractiveAgeThresholdMs + 1_000;
    const alarms = evaluateOutboxHealth(
      snapshot({
        lanes: [
          {
            eligibleCount: 1,
            lane: "interactive",
            oldestEligibleSince: ageing(age),
          },
        ],
      }),
    );
    expect(alarms.map(({ code }) => code)).toEqual([
      "outbox_interactive_latency",
    ]);
  });

  it("does not raise the interactive alarm for an equally old bulk row", () => {
    const age = outboxInteractiveAgeThresholdMs + 1_000;
    const alarms = evaluateOutboxHealth(
      snapshot({
        lanes: [
          { eligibleCount: 1, lane: "bulk", oldestEligibleSince: ageing(age) },
        ],
      }),
    );
    expect(alarms).toEqual([]);
  });

  it("raises the backlog age alarm past two minutes in any lane", () => {
    const age = outboxBacklogAgeThresholdMs + 1_000;
    const alarms = evaluateOutboxHealth(
      snapshot({
        lanes: [
          { eligibleCount: 1, lane: "bulk", oldestEligibleSince: ageing(age) },
        ],
      }),
    );
    expect(alarms).toEqual([
      {
        code: "outbox_backlog_age",
        observed: age,
        severity: "warning",
        threshold: outboxBacklogAgeThresholdMs,
      },
    ]);
  });

  it("raises the depth alarm on the summed backlog", () => {
    const alarms = evaluateOutboxHealth(
      snapshot({
        lanes: [
          {
            eligibleCount: 60,
            lane: "bulk",
            oldestEligibleSince: ageing(1_000),
          },
          {
            eligibleCount: 41,
            lane: "integration",
            oldestEligibleSince: ageing(1_000),
          },
        ],
      }),
    );
    expect(alarms).toEqual([
      {
        code: "outbox_backlog_depth",
        observed: 101,
        severity: "warning",
        threshold: outboxBacklogDepthThreshold,
      },
    ]);
  });
});
