import { describe, expect, it } from "vitest";

import {
  checkOutboxFinalization,
  isTerminalOutboxStatus,
  outboxEligibilityWindowMs,
  outboxJitterFraction,
  outboxJitterRatio,
  outboxMaximumAttempts,
  outboxRetryDelayMs,
  outboxRetryDelaysMs,
  planOutboxFailure,
  type OutboxAttemptContext,
} from "../src/index.js";

const eventId = "3f1a5c7e-9b2d-4a6f-8c11-0d2e4f6a8b3c";
const otherEventId = "7c9e0d21-4b8a-4f3e-9a55-1b6c8d0e2f47";
const now = new Date("2026-08-31T12:00:00.000Z");

function context(
  overrides: Partial<OutboxAttemptContext> = {},
): OutboxAttemptContext {
  return Object.freeze({
    attemptCount: 0,
    eventId,
    failure: Object.freeze({
      errorCode: "transient_dependency",
      permanent: false,
    }),
    firstEligibleAt: now,
    now,
    ...overrides,
  });
}

describe("outbox retry schedule", () => {
  it("follows ADR 0005's seven delays before the eighth attempt", () => {
    expect(outboxRetryDelaysMs).toEqual([
      5_000, 30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000,
    ]);
    expect(outboxMaximumAttempts).toBe(outboxRetryDelaysMs.length + 1);
  });

  it("keeps jitter inside plus or minus twenty percent", () => {
    for (const attempt of [1, 2, 3, 4, 5, 6, 7]) {
      const base = outboxRetryDelaysMs[attempt - 1];
      expect(base).toBeDefined();
      const delay = outboxRetryDelayMs(eventId, attempt);
      expect(delay).not.toBeNull();
      expect(delay).toBeGreaterThanOrEqual(
        Math.floor((base ?? 0) * (1 - outboxJitterFraction)),
      );
      expect(delay).toBeLessThanOrEqual(
        Math.ceil((base ?? 0) * (1 + outboxJitterFraction)),
      );
    }
  });

  it("derives the same jitter for the same row and a different one for another", () => {
    expect(outboxJitterRatio(eventId)).toBe(outboxJitterRatio(eventId));
    expect(outboxJitterRatio(eventId)).not.toBe(
      outboxJitterRatio(otherEventId),
    );
  });

  it("has no delay left past the schedule", () => {
    expect(outboxRetryDelayMs(eventId, 8)).toBeNull();
  });
});

describe("planOutboxFailure", () => {
  it("retries a transient failure at the scheduled delay", () => {
    const plan = planOutboxFailure(context());
    expect(plan.decision).toBe("retry");
    expect(plan.attemptCount).toBe(1);
    if (plan.decision === "retry") {
      const delay = outboxRetryDelayMs(eventId, 1);
      expect(plan.availableAt.getTime()).toBe(now.getTime() + (delay ?? 0));
    }
  });

  it("dead-letters a permanent failure on the first attempt", () => {
    const plan = planOutboxFailure(
      context({
        failure: Object.freeze({
          errorCode: "unsupported_schema_version",
          permanent: true,
        }),
      }),
    );
    expect(plan).toEqual({
      attemptCount: 1,
      decision: "dead_letter",
      reason: "outbox_permanent_failure",
    });
  });

  it("dead-letters on the eighth failed attempt", () => {
    const plan = planOutboxFailure(context({ attemptCount: 7 }));
    expect(plan).toEqual({
      attemptCount: 8,
      decision: "dead_letter",
      reason: "outbox_attempt_budget_exhausted",
    });
  });

  it("dead-letters when the next attempt would fall outside the day-long window", () => {
    const firstEligibleAt = new Date(
      now.getTime() - outboxEligibilityWindowMs + 60_000,
    );
    const plan = planOutboxFailure(
      context({ attemptCount: 6, firstEligibleAt }),
    );
    expect(plan).toEqual({
      attemptCount: 7,
      decision: "dead_letter",
      reason: "outbox_eligibility_window_exhausted",
    });
  });
});

describe("checkOutboxFinalization", () => {
  const leaseExpiresAt = new Date(now.getTime() + 300_000);
  const claimToken = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  it("accepts the holder of a live claim", () => {
    expect(
      checkOutboxFinalization(
        { claimToken, leaseExpiresAt, status: "processing" },
        claimToken,
        now,
      ),
    ).toEqual({ ok: true });
  });

  it("refuses a stale claim token", () => {
    expect(
      checkOutboxFinalization(
        { claimToken, leaseExpiresAt, status: "processing" },
        "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        now,
      ),
    ).toEqual({ ok: false, reason: "outbox_claim_token_mismatch" });
  });

  it("refuses an expired lease even with the right token", () => {
    expect(
      checkOutboxFinalization(
        {
          claimToken,
          leaseExpiresAt: new Date(now.getTime() - 1),
          status: "processing",
        },
        claimToken,
        now,
      ),
    ).toEqual({ ok: false, reason: "outbox_lease_expired" });
  });

  it("refuses to finalize a row that already reached a terminal status", () => {
    for (const status of [
      "succeeded",
      "failed",
      "dead_lettered",
      "cancelled",
    ] as const) {
      expect(isTerminalOutboxStatus(status)).toBe(true);
      expect(
        checkOutboxFinalization(
          { claimToken, leaseExpiresAt, status },
          claimToken,
          now,
        ),
      ).toEqual({ ok: false, reason: "outbox_row_already_terminal" });
    }
  });
});
