// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { BookingSyncClaim } from "@provena/application";
import {
  FakeBookingProviderAdapter,
  createFakeBookingSecretCipher,
} from "@provena/testkit";

import type { BookingSyncRuntime } from "../lib/booking-sync";
import {
  createSyncBookingConnections,
  syncBookingConnectionsRetries,
  syncBookingConnectionsSchedule,
} from "./sync-booking-connections";

const connectionId = "00000000-0000-4000-8000-000000000d01";
const apiKey = `cal_live_${"0".repeat(24)}`;
const cipher = createFakeBookingSecretCipher("calcom");
const timer = {
  name: "inngest/scheduled.timer",
  data: { cron: syncBookingConnectionsSchedule },
} as const;

function rig(claimOverrides: Partial<BookingSyncClaim> = {}) {
  const claim: BookingSyncClaim = {
    connectionId,
    provider: "calcom",
    authKind: "api_key",
    accessTokenEnvelope: cipher.encrypt("access_token", apiKey),
    refreshTokenEnvelope: null,
    accessTokenExpiresAt: null,
    cursor: "2026-11-24T00:00:00.000Z",
    syncToken: null,
    ...claimOverrides,
  };
  const store = {
    claimBookingSync: vi.fn().mockResolvedValue([claim]),
    loadBookingSyncClaim: vi.fn().mockResolvedValue(claim),
    applyMeetingBooking: vi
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
    finishBookingSync: vi.fn().mockResolvedValue("settled"),
    takeBookingTokenLease: vi.fn().mockResolvedValue({ outcome: "busy" }),
    storeBookingTokens: vi.fn(),
    releaseBookingTokenLease: vi.fn(),
  };
  const api = new FakeBookingProviderAdapter("calcom");
  api.addAccount(apiKey, { id: "1", email: null });
  const booking = (uid: string, email: string, updated: string) => ({
    uid,
    previousUid: null,
    status: "accepted" as const,
    startAt: "2026-12-01T15:00:00.000Z",
    endAt: "2026-12-01T15:30:00.000Z",
    eventTypeRef: "7",
    attendeeEmails: [email],
    declinedAttendeeEmails: [],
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
  const runtime: BookingSyncRuntime = {
    available: true,
    connectionWork: null,
    sync: {
      store,
      providers: {
        calcom: {
          adapter: api,
          cipher,
          webhookUrl: () => "https://workflows.example.test",
          needsCandidateEmails: false,
          catchUp: true,
        },
      },
      context: null,
      newCorrelationId: () => "00000000-0000-4000-8000-000000000d02",
      newLeaseToken: () => "00000000-0000-4000-8000-000000000d03",
      now: () => new Date("2026-11-25T01:00:00.000Z"),
    },
  };
  const fn = createSyncBookingConnections(
    new Inngest({ id: "t", isDev: true }),
    runtime,
    { redactDismissedMeetingBookings: vi.fn().mockResolvedValue(0) },
  );
  return { store, api, fn, runtime };
}

describe("reconcile-calcom-bookings-v1", () => {
  it("declares an hourly cron with one retry and one run at a time", () => {
    const options = (rig().fn as unknown as { opts: Record<string, unknown> })
      .opts;
    expect(options.id).toBe("reconcile-calcom-bookings-v1");
    expect(options.retries).toBe(syncBookingConnectionsRetries);
    expect(options.concurrency).toEqual({ limit: 1 });
    expect(options.triggers).toEqual([
      { cron: syncBookingConnectionsSchedule },
    ]);
  });

  it("claims each reachable provider and replays every page, returning counts only", async () => {
    const r = rig();
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [timer],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({
      available: true,
      connections: 1,
      outcomes: { reconciled: 1 },
      redacted: 0,
    });
    expect(r.store.claimBookingSync).toHaveBeenCalledWith(
      "calcom",
      expect.any(String),
      10,
    );
    expect(r.store.applyMeetingBooking).toHaveBeenCalledTimes(3);
    expect(r.store.finishBookingSync).toHaveBeenCalledWith(
      connectionId,
      expect.any(String),
      {
        outcome: "reconciled",
        cursor: "2026-11-24T12:00:00.000Z",
        syncToken: null,
      },
    );
    expect(r.store.takeBookingTokenLease).not.toHaveBeenCalled();
    expect(JSON.stringify(run.result)).not.toContain("example.test");
  });

  it("never claims a provider that syncs in its own function", async () => {
    const r = rig();
    const sync = r.runtime.sync;
    if (sync === null) throw new Error("rig has no sync dependencies");
    const calcom = sync.providers.calcom;
    if (calcom === undefined) throw new Error("rig has no cal.com runtime");
    const fn = createSyncBookingConnections(
      new Inngest({ id: "t", isDev: true }),
      {
        ...r.runtime,
        sync: {
          ...sync,
          providers: {
            google_calendar: { ...calcom, catchUp: false },
            calcom,
          },
        },
      },
      { redactDismissedMeetingBookings: vi.fn().mockResolvedValue(0) },
    );
    await new InngestTestEngine({ function: fn }).execute({
      events: [timer],
      transformCtx: mockCtx,
    });
    expect(r.store.claimBookingSync).toHaveBeenCalledTimes(1);
    expect(r.store.claimBookingSync).toHaveBeenCalledWith(
      "calcom",
      expect.any(String),
      10,
    );
  });

  it("refreshes an expiring token only under the lease and waits while it is held", async () => {
    const r = rig({
      authKind: "oauth",
      refreshTokenEnvelope: cipher.encrypt("refresh_token", "rt"),
      accessTokenExpiresAt: "2026-11-25T00:30:00.000Z",
    });
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [timer],
      transformCtx: mockCtx,
    });
    expect(run.result).toMatchObject({ outcomes: { busy: 1 } });
    expect(r.store.takeBookingTokenLease).toHaveBeenCalledWith(
      connectionId,
      "00000000-0000-4000-8000-000000000d03",
      60,
    );
    expect(r.api.calls).not.toContain("refreshTokens");
    expect(r.store.finishBookingSync).not.toHaveBeenCalled();
  });

  it("does nothing where no provider is reachable", async () => {
    const fn = createSyncBookingConnections(
      new Inngest({ id: "t", isDev: true }),
      { available: false, connectionWork: null, sync: null },
      { redactDismissedMeetingBookings: vi.fn().mockResolvedValue(2) },
    );
    const run = await new InngestTestEngine({ function: fn }).execute({
      events: [timer],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ available: false, redacted: 2 });
  });
});
