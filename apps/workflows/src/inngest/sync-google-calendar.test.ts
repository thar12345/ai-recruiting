// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  BookingSecretCipher,
  BookingSyncResult,
  GoogleCalendarRenewalStore,
  GoogleCalendarSyncProvider,
  GoogleCalendarSyncStore,
} from "@provena/application";
import type { MeetingBookingChange } from "@provena/contracts";

import type { GoogleCalendarRuntime } from "../lib/google-calendar";
import {
  createSyncGoogleCalendar,
  syncGoogleCalendarConcurrency,
  syncGoogleCalendarRetries,
} from "./sync-google-calendar";

const connectionA = "00000000-0000-4000-8000-000000000e01";
const companyId = "00000000-0000-4000-8000-000000000e03";
const candidate = "ada@example.test";

const cipher: BookingSecretCipher = {
  provider: "google_calendar",
  encrypt: (purpose, plaintext) => `enc:${purpose}:${plaintext}`,
  decrypt: (purpose, envelope) =>
    envelope.startsWith(`enc:${purpose}:`)
      ? envelope.slice(`enc:${purpose}:`.length)
      : null,
};

function booking(uid: string): MeetingBookingChange {
  return {
    uid,
    previousUid: null,
    status: "accepted",
    startAt: "2026-12-12T15:00:00.000Z",
    endAt: "2026-12-12T15:30:00.000Z",
    eventTypeRef: null,
    attendeeEmails: [candidate],
    declinedAttendeeEmails: [],
    provenaRef: null,
    providerUpdatedAt: "2026-12-10T11:00:00.000Z",
  };
}

type Listed = Awaited<ReturnType<GoogleCalendarSyncProvider["listChanges"]>>;
const page = (
  changes: MeetingBookingChange[],
  nextPageToken: string | null,
  nextCursor: string | null = null,
): Listed => ({
  outcome: "ok",
  value: { changes, nextPageToken, nextCursor },
});

function rig(
  options: {
    claimed?: string[];
    syncTokens?: Record<string, string | null>;
    pages?: Listed[];
  } = {},
) {
  const claimed = options.claimed ?? [connectionA];
  const syncTokens: Record<string, string | null> = {
    [connectionA]: null,
    ...options.syncTokens,
  };
  const pages = [...(options.pages ?? [])];
  const finished: Record<string, BookingSyncResult[]> = {};
  const store: GoogleCalendarSyncStore & GoogleCalendarRenewalStore = {
    claimGoogleCalendarSync: vi.fn(async () =>
      claimed.map((connectionId) => ({ connectionId })),
    ),
    requestDueGoogleCalendarSyncs: vi.fn(),
    requestBookingSync: vi.fn(),
    loadBookingSyncClaim: vi.fn(async (connectionId) => ({
      connectionId,
      provider: "google_calendar" as const,
      authKind: "oauth" as const,
      accessTokenEnvelope: "enc:access_token:access-secret",
      refreshTokenEnvelope: "enc:refresh_token:refresh-secret",
      accessTokenExpiresAt: "2026-12-10T13:00:00.000Z",
      cursor: "2026-12-03T12:00:00.000Z",
      syncToken: syncTokens[connectionId] ?? null,
    })),
    loadGoogleCalendarSyncFilter: vi.fn(async () => ({
      candidateEmails: [candidate],
      storedUids: [],
    })),
    applyMeetingBooking: vi.fn(async () => ({
      outcome: "matched" as const,
      bookingId: null,
      candidacyId: null,
    })),
    resetGoogleCalendarSyncToken: vi.fn(async (connectionId) => {
      syncTokens[connectionId] = null;
      return "reset" as const;
    }),
    finishBookingSync: vi.fn(async (connectionId, _token, result) => {
      (finished[connectionId] ??= []).push(result);
      return "settled" as const;
    }),
    takeBookingTokenLease: vi.fn(async () => ({ outcome: "busy" as const })),
    storeBookingTokens: vi.fn(),
    releaseBookingTokenLease: vi.fn(),
    claimGoogleCalendarRenewals: vi.fn(),
    storeGoogleCalendarChannel: vi.fn(),
    settleGoogleCalendarChannel: vi.fn(),
    discardGoogleCalendarChannel: vi.fn(),
    flagGoogleCalendarChannelAtRisk: vi.fn(),
  };
  const provider: GoogleCalendarSyncProvider = {
    refreshTokens: vi.fn(),
    listChanges: vi.fn(async () => {
      const next = pages.shift();
      if (next === undefined) throw new Error("no scripted page");
      return next;
    }),
  };
  const runtime: GoogleCalendarRuntime = {
    available: true,
    sync: {
      store,
      provider,
      cipher,
      newLeaseToken: () => "00000000-0000-4000-8000-000000000e04",
      newCorrelationId: () => "00000000-0000-4000-8000-000000000e05",
      now: () => new Date("2026-12-10T12:00:00.000Z"),
    },
    renewal: null,
  };
  const fn = createSyncGoogleCalendar(
    new Inngest({ id: "t", isDev: true }),
    runtime,
  );
  return { store, provider, fn, finished, syncTokens };
}

const requested = {
  name: "provena/booking.sync.requested.v1",
  data: {
    candidacyId: null,
    causationId: null,
    companyId,
    correlationId: "00000000-0000-4000-8000-000000000e06",
    outboxEventId: "00000000-0000-4000-8000-000000000e07",
    recordId: connectionA,
    roleId: null,
    schemaVersion: 1,
  },
};

function execute(fn: ReturnType<typeof rig>["fn"], event: object) {
  return new InngestTestEngine({ function: fn }).execute({
    events: [event as never],
    transformCtx: mockCtx,
  });
}

function stepIds(run: Awaited<ReturnType<typeof execute>>): string[] {
  const calls = vi.mocked(
    (run.ctx as unknown as { step: { run: (id: string) => unknown } }).step.run,
  ).mock.calls;
  return [...new Set(calls.map(([id]) => id))];
}

describe("sync-google-calendar-v1", () => {
  it("declares only the request event, one run per connection and four in all, a 30 second debounce and three retries", () => {
    const options = (rig().fn as unknown as { opts: Record<string, unknown> })
      .opts;
    expect(options.id).toBe("sync-google-calendar-v1");
    expect(options.retries).toBe(syncGoogleCalendarRetries);
    expect(options.concurrency).toEqual([
      { limit: syncGoogleCalendarConcurrency },
      { key: "event.data.recordId", limit: 1 },
    ]);
    expect(syncGoogleCalendarConcurrency).toBe(4);
    expect(options.debounce).toEqual({
      key: "event.data.recordId",
      period: "30s",
      timeout: "5m",
    });
    expect(
      (options.triggers as { event?: string; cron?: string }[]).map(
        (trigger) => trigger.event ?? trigger.cron,
      ),
    ).toEqual(["provena/booking.sync.requested.v1"]);
  });

  it("pages a requested first sync one step per page and returns no booking data", async () => {
    const r = rig({
      pages: [
        page([booking("evt-secret-1")], "page-2"),
        page([booking("evt-secret-2")], null, "sync-token-secret"),
      ],
    });
    const run = await execute(r.fn, requested);
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({ available: true, claimed: true, pages: 2 });
    expect(r.store.claimGoogleCalendarSync).toHaveBeenCalledWith(
      connectionA,
      expect.any(String),
    );
    expect(stepIds(run)).toEqual([
      "claim-google-calendar-sync",
      "page-1",
      "page-2",
    ]);
    expect(r.finished[connectionA]).toEqual([
      {
        outcome: "reconciled",
        cursor: "2026-12-10T12:00:00.000Z",
        syncToken: "sync-token-secret",
      },
    ]);
    const outputs = await Promise.all(Object.values(run.state));
    expect(outputs).toContainEqual({
      pageToken: "page-2",
      done: false,
      restartFull: false,
    });
    expect(outputs).toContainEqual({
      pageToken: null,
      done: true,
      restartFull: false,
    });
    const persisted = JSON.stringify([run.result, outputs]);
    for (const secret of ["example.test", "evt-secret", "-secret"])
      expect(persisted).not.toContain(secret);
  });

  it("restarts with a bounded first sync once after a refused sync token", async () => {
    const r = rig({
      syncTokens: { [connectionA]: "sync-token-stale" },
      pages: [
        { outcome: "cursor_invalid" },
        page([booking("evt-1")], null, "sync-token-fresh"),
      ],
    });
    const run = await execute(r.fn, requested);
    expect(run.error).toBeUndefined();
    expect(stepIds(run)).toEqual([
      "claim-google-calendar-sync",
      "page-1",
      "full-page-1",
    ]);
    expect(r.store.resetGoogleCalendarSyncToken).toHaveBeenCalledTimes(1);
    expect(r.finished[connectionA]).toEqual([
      expect.objectContaining({ syncToken: "sync-token-fresh" }),
    ]);
  });

  it("stops when the connection is not claimable", async () => {
    const r = rig({ claimed: [] });
    const run = await execute(r.fn, requested);
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({ available: true, claimed: false, pages: 0 });
    expect(stepIds(run)).toEqual(["claim-google-calendar-sync"]);
    expect(r.store.loadBookingSyncClaim).not.toHaveBeenCalled();
    expect(r.provider.listChanges).not.toHaveBeenCalled();
  });

  it("keeps only a code when the claim fails", async () => {
    const r = rig();
    vi.mocked(r.store.claimGoogleCalendarSync).mockRejectedValue(
      new Error(`claim failed for ${candidate}`),
    );
    const run = await execute(r.fn, requested);
    expect(run.error).toMatchObject({
      message: "google_calendar_sync_claim_failed",
    });
    expect(JSON.stringify(run.error)).not.toContain("example.test");
  });

  it("settles a connection that keeps failing degraded on the last attempt", async () => {
    const r = rig({ syncTokens: { [connectionA]: "a" } });
    vi.mocked(r.store.loadBookingSyncClaim).mockRejectedValue(
      new Error("driver failure"),
    );
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [requested as never],
      transformCtx: (ctx) => ({
        ...mockCtx(ctx),
        attempt: syncGoogleCalendarRetries,
      }),
    });
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({ available: true, claimed: true, pages: 1 });
    expect(r.finished[connectionA]).toEqual([
      {
        outcome: "failed",
        errorCode: "google_calendar_sync_failed",
        revoked: false,
      },
    ]);
  });

  it("waits out a busy token lease instead of refreshing twice", async () => {
    const r = rig();
    vi.mocked(r.store.loadBookingSyncClaim).mockResolvedValue({
      connectionId: connectionA,
      provider: "google_calendar",
      authKind: "oauth",
      accessTokenEnvelope: "enc:access_token:access-secret",
      refreshTokenEnvelope: "enc:refresh_token:refresh-secret",
      accessTokenExpiresAt: "2026-12-10T12:00:30.000Z",
      cursor: "2026-12-03T12:00:00.000Z",
      syncToken: "a",
    });
    const run = await execute(r.fn, requested);
    expect(run.error).toMatchObject({
      name: "RetryAfterError",
      message: "google_calendar_token_busy",
    });
    expect(r.provider.listChanges).not.toHaveBeenCalled();
  });

  it("keeps only a code when a port throws", async () => {
    const r = rig();
    vi.mocked(r.store.loadBookingSyncClaim).mockRejectedValue(
      new Error(`connection refused for ${candidate}`),
    );
    const run = await execute(r.fn, requested);
    expect(run.error).toMatchObject({ message: "google_calendar_sync_failed" });
    expect(JSON.stringify(run.error)).not.toContain("example.test");
  });

  it("refuses an envelope that does not parse", async () => {
    const r = rig();
    const run = await execute(r.fn, {
      ...requested,
      data: { ...requested.data, recordId: "not-a-uuid" },
    });
    // The SDK checks the envelope against the trigger's schema first.
    expect(run.error).toMatchObject({ name: "EventValidationError" });
    expect(r.store.claimGoogleCalendarSync).not.toHaveBeenCalled();
  });

  it("does nothing where Google Calendar is unavailable", async () => {
    const fn = createSyncGoogleCalendar(new Inngest({ id: "t", isDev: true }), {
      available: false,
      sync: null,
      renewal: null,
    });
    const run = await execute(fn, requested);
    expect(run.result).toEqual({ available: false });
  });
});
