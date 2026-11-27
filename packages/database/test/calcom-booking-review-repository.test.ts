import { describe, expect, it, vi } from "vitest";

import {
  createCalcomBookingAlertRepository,
  createCalcomBookingReviewRepository,
} from "../src/calcom-booking-review-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const actor = { actorMemberId: id, actorAuthUserId: id };
const error = () => new Error("database_unavailable");
const value = (result: unknown) =>
  vi.fn().mockResolvedValue([{ value: result }]);

describe("cal.com booking review database boundary", () => {
  it("reads resolve outcomes and refuses an unknown one", async () => {
    await expect(
      createCalcomBookingReviewRepository(
        value({ outcome: "accepted" }),
        error,
      ).resolveCalcomBooking(actor, {
        bookingId: id,
        action: "dismiss",
        candidacyId: null,
        correlationId: id,
      }),
    ).resolves.toEqual({ outcome: "accepted" });
    await expect(
      createCalcomBookingReviewRepository(
        value({ outcome: "merged" }),
        error,
      ).resolveCalcomBooking(actor, {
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
      status: "cancelled",
    };
    await expect(
      createCalcomBookingReviewRepository(
        value({ outcome: "loaded", roleId: id, bookings: [booking] }),
        error,
      ).loadRoleCalcomBookings(actor, id),
    ).resolves.toMatchObject({
      outcome: "loaded",
      bookings: [{ status: "cancelled" }],
    });
    await expect(
      createCalcomBookingReviewRepository(
        value({
          outcome: "loaded",
          roleId: id,
          bookings: [{ ...booking, status: "held" }],
        }),
        error,
      ).loadRoleCalcomBookings(actor, id),
    ).rejects.toThrow("database_unavailable");
  });
});

describe("cal.com booking alert and sweep database boundary", () => {
  it("reads the sweep counts and refuses a malformed result", async () => {
    const execute = value({ schemaVersion: 1, raisedCount: 2, closedCount: 1 });
    const now = new Date("2026-11-30T15:23:00Z");
    await expect(
      createCalcomBookingAlertRepository(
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
        createCalcomBookingAlertRepository(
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
        createCalcomBookingAlertRepository(
          execute,
          error,
        ).raiseUnbookedCandidateTasks(input),
      ).rejects.toThrow("database_unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reads the retention count and an alert settlement", async () => {
    await expect(
      createCalcomBookingAlertRepository(
        value(3),
        error,
      ).redactDismissedCalcomBookings(),
    ).resolves.toBe(3);
    await expect(
      createCalcomBookingAlertRepository(
        value("claim_lost"),
        error,
      ).settleCalcomBookingAlert(id, id, {
        outcome: "posted",
        messageTs: "1700000000.000001",
      }),
    ).resolves.toBe("claim_lost");
    await expect(
      createCalcomBookingAlertRepository(
        value(null),
        error,
      ).claimCalcomBookingAlert(null, id, "C0INTERNAL"),
    ).resolves.toBeNull();
  });

  it("sends the channel with the claim and reads a refusal or a claimed alert", async () => {
    const refused = value({
      outcome: "refused",
      alertId: id,
      errorCode: "client_channel_refused",
    });
    await expect(
      createCalcomBookingAlertRepository(
        refused,
        error,
      ).claimCalcomBookingAlert(null, id, "C0CLIENT01"),
    ).resolves.toEqual({
      outcome: "refused",
      alertId: id,
      errorCode: "client_channel_refused",
    });
    expect(refused.mock.calls[0]).toContain("C0CLIENT01");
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
      createCalcomBookingAlertRepository(
        value(claimed),
        error,
      ).claimCalcomBookingAlert(id, id, "C0INTERNAL"),
    ).resolves.toMatchObject({ outcome: "claimed", kind: "booked" });
    for (const malformed of [
      { ...claimed, outcome: "posted" },
      { outcome: "refused", alertId: id, errorCode: "other" },
    ])
      await expect(
        createCalcomBookingAlertRepository(
          value(malformed),
          error,
        ).claimCalcomBookingAlert(id, id, "C0INTERNAL"),
      ).rejects.toThrow("database_unavailable");
  });
});
