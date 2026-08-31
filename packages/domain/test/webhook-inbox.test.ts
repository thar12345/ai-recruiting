import { describe, expect, it } from "vitest";

import {
  decideWebhookProcessing,
  planWebhookFailure,
  webhookMaximumAttempts,
  webhookRetryDelaysMs,
} from "../src/index.js";

const now = new Date("2026-08-31T12:00:00.000Z");

describe("decideWebhookProcessing", () => {
  it("accepts an unknown event type without changing state", () => {
    expect(
      decideWebhookProcessing(false, {
        appliedWatermarkAt: null,
        observedAt: now,
      }),
    ).toEqual({
      decision: "accept_without_state_change",
      reasonCode: "webhook_unknown_event_type",
    });
  });

  it("applies a known delivery that is newer than the watermark", () => {
    expect(
      decideWebhookProcessing(true, {
        appliedWatermarkAt: new Date(now.getTime() - 1_000),
        observedAt: now,
      }),
    ).toEqual({ decision: "apply" });
  });

  it("skips a delivery that arrives after a newer observation was applied", () => {
    expect(
      decideWebhookProcessing(true, {
        appliedWatermarkAt: new Date(now.getTime() + 1_000),
        observedAt: now,
      }),
    ).toEqual({ decision: "skip_superseded" });
  });

  it("skips a redelivery of the observation already applied", () => {
    expect(
      decideWebhookProcessing(true, {
        appliedWatermarkAt: now,
        observedAt: now,
      }),
    ).toEqual({ decision: "skip_superseded" });
  });
});

describe("planWebhookFailure", () => {
  it("retries a transient failure on the inbox schedule", () => {
    const plan = planWebhookFailure(
      0,
      { errorCode: "transient", permanent: false },
      now,
    );
    expect(plan.decision).toBe("retry");
    if (plan.decision === "retry") {
      expect(plan.nextAttemptAt.getTime()).toBe(
        now.getTime() + (webhookRetryDelaysMs[0] ?? 0),
      );
    }
  });

  it("dead-letters a poison delivery once the budget is spent", () => {
    const plan = planWebhookFailure(
      webhookMaximumAttempts - 1,
      { errorCode: "transient", permanent: false },
      now,
    );
    expect(plan).toEqual({
      attemptCount: webhookMaximumAttempts,
      decision: "dead_letter",
      reason: "webhook_attempt_budget_exhausted",
    });
  });

  it("dead-letters a permanently invalid payload immediately", () => {
    expect(
      planWebhookFailure(
        0,
        { errorCode: "invalid_payload", permanent: true },
        now,
      ),
    ).toEqual({
      attemptCount: 1,
      decision: "dead_letter",
      reason: "webhook_permanent_failure",
    });
  });
});
