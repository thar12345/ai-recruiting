import { describe, expect, it } from "vitest";
import { taskFixture } from "./tasks-test-fixture";
import { taskAge, taskDestination, taskReasonKey } from "./tasks-view-model";
describe("Tasks projection", () => {
  it.each([
    ["not_in_channel", "bot_removed"],
    ["is_archived", "archived"],
    ["invalid_auth", "token_invalid"],
    ["ratelimited", "rate_limited"],
    ["synthetic_private_error", "unknown"],
    [null, "unknown"],
  ] as const)("maps %s to a safe localized reason", (code, key) => {
    expect(taskReasonKey(code)).toBe(key);
  });
  it("links delivery and health directly to the Company channel anchor", () => {
    for (const type of [
      "submission_delivery_failed",
      "slack_channel_unhealthy",
    ] as const)
      expect(
        taskDestination(
          taskFixture({ type, companySlug: "synthetic-company" }),
        ),
      ).toBe("/companies/synthetic-company#slack-channel");
  });
  it("leaves missing Triage and card destinations unavailable", () => {
    expect(taskDestination(taskFixture({ conversationId: null }))).toBeNull();
    expect(
      taskDestination(
        taskFixture({ type: "pending_client_chase", cardUrl: null }),
      ),
    ).toBeNull();
  });
  it("uses the read snapshot for elapsed age and never shows a negative age", () => {
    expect(taskAge("2026-09-23T11:59:00Z", "2026-09-23T12:00:00Z")).toEqual({
      unit: "minutes",
      count: 1,
    });
    expect(taskAge("2026-09-21T12:00:00Z", "2026-09-23T12:00:00Z")).toEqual({
      unit: "days",
      count: 2,
    });
    expect(taskAge("2026-09-24T12:00:00Z", "2026-09-23T12:00:00Z")).toEqual({
      unit: "minutes",
      count: 0,
    });
  });
});
