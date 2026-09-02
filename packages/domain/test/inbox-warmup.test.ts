import { describe, expect, it } from "vitest";

import {
  evaluateInboxWarmupGate,
  projectSafeToSendAt,
  warmupTimeProgress,
  type InboxWarmupPolicy,
  type SendingPolicy,
} from "../src/index.js";

const policy: InboxWarmupPolicy = Object.freeze({
  minimumHealthScore: 90,
  minimumWarmupHours: 96,
});

const now = new Date("2026-09-04T12:00:00.000Z");

function hoursBefore(hours: number): Date {
  return new Date(now.getTime() - hours * 3_600_000);
}

function codesOf(
  unmet: readonly { readonly code: string }[],
): readonly string[] {
  return unmet.map(({ code }) => code);
}

describe("the warm-up readiness gate", () => {
  it("opens only when elapsed time and health both clear the policy", () => {
    const result = evaluateInboxWarmupGate(
      { healthScore: 93, warmupStartedAt: hoursBefore(120) },
      policy,
      now,
    );

    expect(result.ready).toBe(true);
    expect(result.unmet).toEqual([]);
    expect(result.elapsedHours).toBe(120);
    expect(result.safeToSendAt).toEqual(hoursBefore(120 - 96));
  });

  // PRD V1-OUT-27: the two operands are conjunctive. Five elapsed days do not
  // buy an unhealthy inbox a launch.
  it("stays shut on day five when the health score is below the threshold", () => {
    const result = evaluateInboxWarmupGate(
      { healthScore: 72, warmupStartedAt: hoursBefore(120) },
      policy,
      now,
    );

    expect(result.ready).toBe(false);
    expect(codesOf(result.unmet)).toEqual([
      "inbox_warmup_health_below_threshold",
    ]);
    expect(result.unmet[0]).toMatchObject({ requiredScore: 90, score: 72 });
  });

  it("stays shut inside the time floor even at perfect health", () => {
    const result = evaluateInboxWarmupGate(
      { healthScore: 100, warmupStartedAt: hoursBefore(24) },
      policy,
      now,
    );

    expect(result.ready).toBe(false);
    expect(codesOf(result.unmet)).toEqual(["inbox_warmup_time_floor_unmet"]);
    expect(result.unmet[0]).toMatchObject({
      elapsedHours: 24,
      requiredHours: 96,
    });
  });

  it("treats an unknown health score as failing, never as passing", () => {
    const result = evaluateInboxWarmupGate(
      { healthScore: null, warmupStartedAt: hoursBefore(500) },
      policy,
      now,
    );

    expect(result.ready).toBe(false);
    expect(codesOf(result.unmet)).toEqual(["inbox_warmup_health_unknown"]);
  });

  it("reports both operands when neither has been met", () => {
    const result = evaluateInboxWarmupGate(
      { healthScore: null, warmupStartedAt: null },
      policy,
      now,
    );

    expect(result.ready).toBe(false);
    expect(codesOf(result.unmet)).toEqual([
      "inbox_warmup_not_started",
      "inbox_warmup_health_unknown",
    ]);
    expect(result.safeToSendAt).toBeNull();
    expect(result.elapsedHours).toBeNull();
  });

  it("rejects a score outside the recordable range rather than trusting it", () => {
    for (const healthScore of [-1, 101, 90.5, Number.NaN]) {
      const result = evaluateInboxWarmupGate(
        { healthScore, warmupStartedAt: hoursBefore(200) },
        policy,
        now,
      );
      expect(result.ready).toBe(false);
      expect(result.healthScore).toBeNull();
    }
  });

  it("moves with the policy, so a settings change moves the gate", () => {
    const observation = {
      healthScore: 80,
      warmupStartedAt: hoursBefore(100),
    } as const;

    expect(evaluateInboxWarmupGate(observation, policy, now).ready).toBe(false);
    expect(
      evaluateInboxWarmupGate(
        observation,
        { minimumHealthScore: 75, minimumWarmupHours: 96 },
        now,
      ).ready,
    ).toBe(true);
  });

  // Provena's daily send cap arrives in the same stored row as the two gate
  // operands, so callers hand the whole row here rather than splitting it. The
  // cap is not a third operand: how much a mailbox may send once it is open
  // says nothing about whether it is open.
  it("takes the whole sending policy without letting the cap move the gate", () => {
    const observation = {
      healthScore: 93,
      warmupStartedAt: hoursBefore(120),
    } as const;
    const sendingPolicy: SendingPolicy = Object.freeze({
      ...policy,
      inboxDailySendCap: 15,
    });

    expect(evaluateInboxWarmupGate(observation, sendingPolicy, now)).toEqual(
      evaluateInboxWarmupGate(observation, policy, now),
    );
  });

  it("projects the safe-to-send date from the clock and the floor alone", () => {
    expect(projectSafeToSendAt(null, policy)).toBeNull();
    expect(
      projectSafeToSendAt(new Date("2026-09-01T00:00:00.000Z"), policy),
    ).toEqual(new Date("2026-09-05T00:00:00.000Z"));
  });

  it("reports warm-up progress as a clamped fraction of the time floor", () => {
    expect(
      warmupTimeProgress(
        { healthScore: 10, warmupStartedAt: null },
        policy,
        now,
      ),
    ).toBeNull();
    expect(
      warmupTimeProgress(
        { healthScore: 10, warmupStartedAt: hoursBefore(48) },
        policy,
        now,
      ),
    ).toBeCloseTo(0.5);
    expect(
      warmupTimeProgress(
        { healthScore: 10, warmupStartedAt: hoursBefore(500) },
        policy,
        now,
      ),
    ).toBe(1);
  });
});
