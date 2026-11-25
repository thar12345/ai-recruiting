// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  CalcomReconcileClaim,
  CalcomReconcileStore,
} from "@provena/application";
import { FakeCalcomApi, fakeCalcomSecretCipher } from "@provena/testkit";

import type { CalcomRuntime } from "../lib/calcom";
import {
  createReconcileCalcomBookings,
  reconcileCalcomBookingsRetries,
  reconcileCalcomBookingsSchedule,
} from "./reconcile-calcom-bookings";

const connectionId = "00000000-0000-4000-8000-000000000d01";
const apiKey = `cal_live_${"0".repeat(24)}`;

function rig() {
  const claim: CalcomReconcileClaim = {
    connectionId,
    authKind: "api_key",
    accessTokenEnvelope: fakeCalcomSecretCipher.encrypt("access_token", apiKey),
    refreshTokenEnvelope: null,
    accessTokenExpiresAt: null,
    cursor: "2026-11-24T00:00:00.000Z",
  };
  const store: CalcomReconcileStore = {
    claimCalcomReconcile: vi.fn().mockResolvedValue([claim]),
    loadCalcomReconcileClaim: vi.fn().mockResolvedValue(claim),
    applyCalcomBooking: vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "matched",
        bookingId: null,
        candidacyId: null,
      })
      .mockResolvedValue({
        outcome: "dropped",
        bookingId: null,
        candidacyId: null,
      }),
    finishCalcomReconcile: vi.fn().mockResolvedValue("settled"),
  };
  const api = new FakeCalcomApi();
  api.addAccount(apiKey, { id: 1, email: null });
  const booking = (uid: string, email: string, updated: string) => ({
    uid,
    previousUid: null,
    status: "accepted" as const,
    startAt: "2026-12-01T15:00:00.000Z",
    endAt: "2026-12-01T15:30:00.000Z",
    eventTypeId: 7,
    attendeeEmails: [email],
    provenaRef: null,
    providerUpdatedAt: updated,
  });
  api.book(
    apiKey,
    booking("b1", "ada@example.test", "2026-11-24T10:00:00.000Z"),
  );
  api.book(
    apiKey,
    booking("b2", "friend@example.test", "2026-11-24T11:00:00.000Z"),
  );
  api.book(
    apiKey,
    booking("b3", "bo@example.test", "2026-11-24T12:00:00.000Z"),
  );
  const runtime: CalcomRuntime = {
    available: true,
    dependencies: null,
    reconcile: {
      store,
      api,
      cipher: fakeCalcomSecretCipher,
      newCorrelationId: () => "00000000-0000-4000-8000-000000000d02",
      now: () => new Date("2026-11-25T01:00:00.000Z"),
    },
  };
  const fn = createReconcileCalcomBookings(
    new Inngest({ id: "t", isDev: true }),
    runtime,
    { redactDismissedCalcomBookings: vi.fn().mockResolvedValue(0) },
  );
  return { store, api, fn };
}

describe("reconcile-calcom-bookings-v1", () => {
  it("declares an hourly cron with one retry and one run at a time", () => {
    const options = (rig().fn as unknown as { opts: Record<string, unknown> })
      .opts;
    expect(options.id).toBe("reconcile-calcom-bookings-v1");
    expect(options.retries).toBe(reconcileCalcomBookingsRetries);
    expect(options.concurrency).toEqual({ limit: 1 });
    expect(options.triggers).toEqual([
      { cron: reconcileCalcomBookingsSchedule },
    ]);
  });

  it("replays every page of updated bookings and returns counts only", async () => {
    const r = rig();
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [
        {
          name: "inngest/scheduled.timer",
          data: { cron: reconcileCalcomBookingsSchedule },
        },
      ],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({
      available: true,
      connections: 1,
      outcomes: { reconciled: 1 },
      redacted: 0,
    });
    expect(r.store.applyCalcomBooking).toHaveBeenCalledTimes(3);
    expect(r.store.finishCalcomReconcile).toHaveBeenCalledWith(
      connectionId,
      expect.any(String),
      {
        outcome: "reconciled",
        cursor: "2026-11-24T12:00:00.000Z",
      },
    );
    expect(JSON.stringify(run.result)).not.toContain("example.test");
  });

  it("does nothing where cal.com is unavailable", async () => {
    const fn = createReconcileCalcomBookings(
      new Inngest({ id: "t", isDev: true }),
      {
        available: false,
        dependencies: null,
        reconcile: null,
      },
      { redactDismissedCalcomBookings: vi.fn().mockResolvedValue(2) },
    );
    const run = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: "inngest/scheduled.timer",
          data: { cron: reconcileCalcomBookingsSchedule },
        },
      ],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ available: false, redacted: 2 });
  });

  it("the fake refuses an attendee address cal.com cannot deliver to", () => {
    const r = rig();
    expect(() =>
      r.api.book(apiKey, {
        uid: "x",
        previousUid: null,
        status: "accepted",
        startAt: "2026-12-01T15:00:00.000Z",
        endAt: "2026-12-01T15:30:00.000Z",
        eventTypeId: null,
        attendeeEmails: ["someone@example.com"],
        provenaRef: null,
        providerUpdatedAt: null,
      }),
    ).toThrow("calcom_email_refused");
  });
});
