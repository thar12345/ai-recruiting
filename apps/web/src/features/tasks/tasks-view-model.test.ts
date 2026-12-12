import { describe, expect, it } from "vitest";
import { linkedInTaskFixture, taskFixture } from "./tasks-test-fixture";
import {
  linkedInTaskDestination,
  mergeTaskRows,
  taskAge,
  taskBookingProvider,
  taskDestination,
  taskReasonKey,
} from "./tasks-view-model";
describe("Tasks projection", () => {
  it("reads the booking tool only from the two booking tasks' reason", () => {
    for (const type of [
      "booking_ambiguous",
      "booking_connection_unhealthy",
    ] as const) {
      for (const provider of ["calcom", "calendly", "google_calendar"] as const)
        expect(
          taskBookingProvider(taskFixture({ type, reason: provider })),
        ).toBe(provider);
      expect(taskBookingProvider(taskFixture({ type, reason: null }))).toBe(
        null,
      );
      expect(
        taskBookingProvider(taskFixture({ type, reason: "outlook" })),
      ).toBe(null);
    }
    expect(
      taskBookingProvider(
        taskFixture({ type: "slack_channel_unhealthy", reason: "calcom" }),
      ),
    ).toBe(null);
  });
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
  it("links booking-sync tasks to the Company card or the Role's Candidates tab", () => {
    const roleId = "00000000-0000-4000-8000-000000000031";
    for (const type of [
      "booking_ambiguous",
      "booking_connection_unhealthy",
    ] as const)
      expect(
        taskDestination(
          taskFixture({ type, companySlug: "synthetic-company" }),
        ),
      ).toBe("/companies/synthetic-company#booking-sync");
    for (const type of [
      "candidate_meeting_cancelled",
      "candidate_not_booked",
    ] as const)
      expect(taskDestination(taskFixture({ type, roleId }))).toBe(
        `/roles/${roleId}/candidates`,
      );
    expect(
      taskDestination(
        taskFixture({
          type: "candidate_meeting_cancelled",
          roleId: null,
          companySlug: "synthetic-company",
        }),
      ),
    ).toBe("/companies/synthetic-company#booking-sync");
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

describe("LinkedIn sender task projection", () => {
  it("merges without reordering one source and interleaves two by status and age", () => {
    const slack = [
      taskFixture({ id: "s1", createdAt: "2026-09-23T11:00:00Z" }),
      taskFixture({ id: "s2", createdAt: "2026-09-23T09:00:00Z" }),
      taskFixture({
        id: "s3",
        status: "dismissed",
        dismissedAt: "2026-09-23T10:00:00Z",
        createdAt: "2026-09-23T08:00:00Z",
      }),
    ];
    expect(mergeTaskRows(slack, []).map((row) => row.task)).toEqual(slack);
    const linkedIn = [
      linkedInTaskFixture({ id: "l1", createdAt: "2026-09-23T10:00:00+00:00" }),
      linkedInTaskFixture({
        id: "l2",
        status: "dismissed",
        dismissedAt: "2026-09-23T11:00:00Z",
        createdAt: "2026-09-23T11:30:00Z",
      }),
    ];
    expect(
      mergeTaskRows(slack, linkedIn).map(
        (row) => `${row.source}:${row.task.id}`,
      ),
    ).toEqual([
      "slack:s1",
      "linkedin:l1",
      "slack:s2",
      "linkedin:l2",
      "slack:s3",
    ]);
  });

  it("reconnects on the Role the door chose, with the sender preselected", () => {
    const task = linkedInTaskFixture();
    expect(linkedInTaskDestination(task)).toEqual({
      kind: "reconnect",
      href: `/roles/${task.reconnectRoleId}/outreach?linkedinReconnect=${task.senderAccountId}#linkedin-setup`,
      roleTitle: "Synthetic Engineer",
    });
    expect(
      linkedInTaskDestination({ ...task, affectedRoles: [] }),
    ).toMatchObject({ kind: "reconnect", roleTitle: null });
  });

  it("falls back honestly to the Company senders card when no Role uses the account", () => {
    expect(
      linkedInTaskDestination(
        linkedInTaskFixture({
          reconnectRoleId: null,
          affectedRoles: [],
          companySlug: "a b",
        }),
      ),
    ).toEqual({ kind: "company", href: "/companies/a%20b#linkedin-senders" });
  });
});
