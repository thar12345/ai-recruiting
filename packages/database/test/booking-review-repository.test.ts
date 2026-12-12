import { describe, expect, it, vi } from "vitest";

import {
  createBookingReviewRepository,
  createMeetingBookingAlertRepository,
} from "../src/booking-review-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const actor = { actorMemberId: id, actorAuthUserId: id };
const error = () => new Error("database_unavailable");
const value = (result: unknown) =>
  vi.fn().mockResolvedValue([{ value: result }]);
function call(execute: ReturnType<typeof vi.fn>) {
  const [strings, ...values] = execute.mock.calls[0] as [
    TemplateStringsArray,
    ...unknown[],
  ];
  return { text: strings.join("$"), values };
}

describe("booking review database boundary", () => {
  it("reads resolve outcomes and refuses an unknown one", async () => {
    const execute = value({ outcome: "accepted" });
    await expect(
      createBookingReviewRepository(execute, error).resolveMeetingBooking(
        actor,
        {
          bookingId: id,
          action: "dismiss",
          candidacyId: null,
          correlationId: id,
        },
      ),
    ).resolves.toEqual({ outcome: "accepted" });
    expect(call(execute).text).toContain("private.resolve_meeting_booking(");
    expect(call(execute).values).toEqual([id, id, id, "dismiss", null, id]);
    await expect(
      createBookingReviewRepository(
        value({ outcome: "merged" }),
        error,
      ).resolveMeetingBooking(actor, {
        bookingId: id,
        action: "dismiss",
        candidacyId: null,
        correlationId: id,
      }),
    ).rejects.toThrow("database_unavailable");
  });

  it("reads a Role's bookings and refuses an unknown status", async () => {
    const booking = {
      candidacyId: id,
      startAt: "2026-12-01T15:00:00+00:00",
      endAt: "2026-12-01T15:30:00+00:00",
      status: "rescheduled",
      provider: "calendly",
    };
    const execute = value({
      outcome: "loaded",
      roleId: id,
      bookings: [booking],
    });
    await expect(
      createBookingReviewRepository(execute, error).loadRoleMeetingBookings(
        actor,
        id,
      ),
    ).resolves.toEqual({ outcome: "loaded", roleId: id, bookings: [booking] });
    expect(call(execute).text).toContain("private.load_role_meeting_bookings(");
    for (const malformed of [
      { ...booking, provider: "outlook" },
      {
        candidacyId: id,
        startAt: booking.startAt,
        endAt: booking.endAt,
        status: "accepted",
      },
    ])
      await expect(
        createBookingReviewRepository(
          value({ outcome: "loaded", roleId: id, bookings: [malformed] }),
          error,
        ).loadRoleMeetingBookings(actor, id),
      ).rejects.toThrow("database_unavailable");
    await expect(
      createBookingReviewRepository(
        value({
          outcome: "loaded",
          roleId: id,
          bookings: [{ ...booking, status: "held" }],
        }),
        error,
      ).loadRoleMeetingBookings(actor, id),
    ).rejects.toThrow("database_unavailable");
  });

  it("reads a Company's ambiguous bookings with their provider", async () => {
    const booking = {
      id,
      provider: "calcom",
      startAt: "2026-12-01T15:00:00+00:00",
      status: "accepted",
      attendeeEmail: "ada@example.test",
      options: [
        {
          candidacyId: id,
          candidateName: "Ada Synthetic",
          roleTitle: "Engineer",
          pipelineState: "introduced",
        },
      ],
    };
    const execute = value({ outcome: "loaded", bookings: [booking] });
    await expect(
      createBookingReviewRepository(
        execute,
        error,
      ).loadAmbiguousMeetingBookings(actor, id),
    ).resolves.toEqual({ outcome: "loaded", bookings: [booking] });
    expect(call(execute).text).toContain(
      "private.load_ambiguous_meeting_bookings(",
    );
    await expect(
      createBookingReviewRepository(
        value({
          outcome: "loaded",
          bookings: [{ ...booking, provider: null }],
        }),
        error,
      ).loadAmbiguousMeetingBookings(actor, id),
    ).rejects.toThrow("database_unavailable");
  });
});

describe("meeting booking alert and sweep database boundary", () => {
  it("reads the sweep counts and refuses a malformed result", async () => {
    const execute = value({ schemaVersion: 1, raisedCount: 2, closedCount: 1 });
    const now = new Date("2026-11-30T15:23:00Z");
    await expect(
      createMeetingBookingAlertRepository(
        execute,
        error,
      ).raiseUnbookedCandidateTasks({
        now,
        limit: 100,
      }),
    ).resolves.toEqual({ raisedCount: 2, closedCount: 1 });
    for (const result of [
      { schemaVersion: 2, raisedCount: 0, closedCount: 0 },
      { schemaVersion: 1, raisedCount: -1, closedCount: 0 },
      { schemaVersion: 1, raisedCount: 0 },
    ])
      await expect(
        createMeetingBookingAlertRepository(
          value(result),
          error,
        ).raiseUnbookedCandidateTasks({
          now,
          limit: 100,
        }),
      ).rejects.toThrow("database_unavailable");
  });

  it("never sends an unbounded batch or an invalid time", async () => {
    for (const input of [
      { now: new Date("2026-11-30T15:23:00Z"), limit: 0 },
      { now: new Date("2026-11-30T15:23:00Z"), limit: 501 },
      { now: new Date(Number.NaN), limit: 100 },
    ]) {
      const execute = value({
        schemaVersion: 1,
        raisedCount: 0,
        closedCount: 0,
      });
      await expect(
        createMeetingBookingAlertRepository(
          execute,
          error,
        ).raiseUnbookedCandidateTasks(input),
      ).rejects.toThrow("database_unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reads the retention count and an alert settlement", async () => {
    const redact = value(3);
    await expect(
      createMeetingBookingAlertRepository(
        redact,
        error,
      ).redactDismissedMeetingBookings(),
    ).resolves.toBe(3);
    expect(call(redact).text).toContain(
      "private.redact_dismissed_meeting_bookings()",
    );
    const settle = value("claim_lost");
    await expect(
      createMeetingBookingAlertRepository(
        settle,
        error,
      ).settleMeetingBookingAlert(id, id, {
        outcome: "posted",
        messageTs: "1700000000.000001",
      }),
    ).resolves.toBe("claim_lost");
    expect(call(settle).text).toContain(
      "private.settle_meeting_booking_alert(",
    );
    await expect(
      createMeetingBookingAlertRepository(
        value(null),
        error,
      ).claimMeetingBookingAlert(null, id, "C0INTERNAL"),
    ).resolves.toBeNull();
  });

  it("sends the channel with the claim and reads a refusal or a claimed alert", async () => {
    const refused = value({
      outcome: "refused",
      alertId: id,
      errorCode: "client_channel_refused",
    });
    await expect(
      createMeetingBookingAlertRepository(
        refused,
        error,
      ).claimMeetingBookingAlert(null, id, "C0CLIENT01"),
    ).resolves.toEqual({
      outcome: "refused",
      alertId: id,
      errorCode: "client_channel_refused",
    });
    expect(call(refused).text).toContain(
      "private.claim_meeting_booking_alert(",
    );
    expect(call(refused).values).toEqual([null, id, "C0CLIENT01"]);
    const claimed = {
      outcome: "claimed",
      alertId: id,
      kind: "booked",
      candidateName: "Ada Synthetic",
      roleTitle: "Engineer",
      companyName: "Alerts Co",
      startAt: "2026-12-01T15:00:00+00:00",
      timeZone: "UTC",
      roleId: id,
    };
    await expect(
      createMeetingBookingAlertRepository(
        value(claimed),
        error,
      ).claimMeetingBookingAlert(id, id, "C0INTERNAL"),
    ).resolves.toMatchObject({ outcome: "claimed", kind: "booked" });
    for (const malformed of [
      { ...claimed, outcome: "posted" },
      { outcome: "refused", alertId: id, errorCode: "other" },
    ])
      await expect(
        createMeetingBookingAlertRepository(
          value(malformed),
          error,
        ).claimMeetingBookingAlert(id, id, "C0INTERNAL"),
      ).rejects.toThrow("database_unavailable");
  });
});
