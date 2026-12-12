import type { BookingChangePage } from "../src/booking-sync/ports.ts";
import { describe, expect, it, vi } from "vitest";

import type { MeetingBookingChange } from "@provena/contracts";

import {
  googleCalendarFirstSyncPageCap,
  syncGoogleCalendarPage,
  type GoogleCalendarSyncDependencies,
  type GoogleCalendarSyncPageInput,
  type GoogleCalendarSyncProvider,
  type GoogleCalendarSyncStore,
} from "../src/booking-sync/google-calendar-sync.ts";
import type {
  BookingSecretCipher,
  BookingSyncClaim,
  BookingSyncResult,
  BookingTokenLeaseStore,
} from "../src/booking-sync/ports.ts";

const connectionId = "20000000-0000-4000-8000-000000000001";
const claimToken = "20000000-0000-4000-8000-000000000002";
const now = new Date("2026-12-10T12:00:00.000Z");
const candidate = "ada@example.test";
const stranger = "stranger@example.com";

const cipher: BookingSecretCipher = {
  provider: "google_calendar",
  encrypt: (purpose, plaintext) => `enc:${purpose}:${plaintext}`,
  decrypt: (purpose, envelope) =>
    envelope.startsWith(`enc:${purpose}:`)
      ? envelope.slice(`enc:${purpose}:`.length)
      : null,
};

function booking(
  uid: string,
  attendeeEmails: readonly string[] = [candidate],
): MeetingBookingChange {
  return {
    uid,
    previousUid: null,
    status: "accepted",
    startAt: "2026-12-12T15:00:00.000Z",
    endAt: "2026-12-12T15:30:00.000Z",
    eventTypeRef: null,
    attendeeEmails: [...attendeeEmails],
    declinedAttendeeEmails: [],
    provenaRef: null,
    providerUpdatedAt: "2026-12-10T11:00:00.000Z",
  };
}

type Listed = Awaited<ReturnType<GoogleCalendarSyncProvider["listChanges"]>>;

function page(
  changes: readonly MeetingBookingChange[],
  nextPageToken: string | null,
  nextCursor: string | null = null,
): Listed {
  const value: BookingChangePage = {
    changes,
    nextPageToken,
    nextCursor,
  };
  return { outcome: "ok", value };
}

/** An in-memory store with the lease and claim fences of the SQL doors. */
function rig(
  options: {
    syncToken?: string | null;
    accessTokenExpiresAt?: string | null;
    storedUids?: string[];
    pages?: Listed[];
  } = {},
) {
  const account = {
    accessTokenEnvelope: "enc:access_token:old-access",
    refreshTokenEnvelope: "enc:refresh_token:refresh-1" as string | null,
    accessTokenExpiresAt:
      options.accessTokenExpiresAt === undefined
        ? "2026-12-10T13:00:00.000Z"
        : options.accessTokenExpiresAt,
    syncToken: options.syncToken ?? null,
    claimToken: claimToken as string | null,
    leaseToken: null as string | null,
    finished: [] as BookingSyncResult[],
  };
  const claim = (): BookingSyncClaim => ({
    connectionId,
    provider: "google_calendar",
    authKind: "oauth",
    accessTokenEnvelope: account.accessTokenEnvelope,
    refreshTokenEnvelope: account.refreshTokenEnvelope,
    accessTokenExpiresAt: account.accessTokenExpiresAt,
    cursor: "2026-12-03T12:00:00.000Z",
    syncToken: account.syncToken,
  });
  const leases: BookingTokenLeaseStore = {
    takeBookingTokenLease: vi.fn(async (_id: string, leaseToken: string) => {
      if (account.leaseToken !== null && account.leaseToken !== leaseToken)
        return { outcome: "busy" as const };
      account.leaseToken = leaseToken;
      return {
        outcome: "taken" as const,
        provider: "google_calendar" as const,
        authKind: "oauth" as const,
        accessTokenEnvelope: account.accessTokenEnvelope,
        refreshTokenEnvelope: account.refreshTokenEnvelope,
        accessTokenExpiresAt: account.accessTokenExpiresAt,
      };
    }),
    storeBookingTokens: vi.fn(async (_id, leaseToken, tokens) => {
      if (account.leaseToken !== leaseToken) return "lease_lost" as const;
      if (account.refreshTokenEnvelope !== tokens.previousRefreshTokenEnvelope)
        return "refresh_changed" as const;
      account.accessTokenEnvelope = tokens.accessTokenEnvelope;
      account.refreshTokenEnvelope = tokens.refreshTokenEnvelope;
      account.accessTokenExpiresAt = tokens.accessTokenExpiresAt;
      return "stored" as const;
    }),
    releaseBookingTokenLease: vi.fn(async (_id, leaseToken) => {
      if (account.leaseToken !== leaseToken) return "not_held" as const;
      account.leaseToken = null;
      return "released" as const;
    }),
  };
  const sync: GoogleCalendarSyncStore = {
    claimGoogleCalendarSync: vi.fn(),
    requestDueGoogleCalendarSyncs: vi.fn(),
    requestBookingSync: vi.fn(),
    loadBookingSyncClaim: vi.fn(async (_id, token) =>
      account.claimToken === token ? claim() : null,
    ),
    loadGoogleCalendarSyncFilter: vi.fn(async (_id, token) =>
      account.claimToken === token
        ? { candidateEmails: [candidate], storedUids: options.storedUids ?? [] }
        : null,
    ),
    applyMeetingBooking: vi.fn(async (_id, change: MeetingBookingChange) => ({
      outcome:
        "attendeeEmails" in change && change.attendeeEmails.length === 0
          ? ("dropped" as const)
          : ("matched" as const),
      bookingId: null,
      candidacyId: null,
    })),
    resetGoogleCalendarSyncToken: vi.fn(async (_id, token) => {
      if (account.claimToken !== token) return "claim_lost" as const;
      account.syncToken = null;
      return "reset" as const;
    }),
    finishBookingSync: vi.fn(async (_id, token, result: BookingSyncResult) => {
      if (account.claimToken !== token) return "claim_lost" as const;
      account.finished.push(result);
      account.claimToken = null;
      if (result.outcome === "reconciled" && result.syncToken !== null)
        account.syncToken = result.syncToken;
      return "settled" as const;
    }),
  };
  const scripted = [...(options.pages ?? [])];
  const provider: GoogleCalendarSyncProvider = {
    refreshTokens: vi.fn(async () => ({
      outcome: "ok" as const,
      value: {
        accessToken: "new-access",
        refreshToken: null,
        expiresAt: new Date("2026-12-10T13:00:00.000Z"),
      },
    })),
    listChanges: vi.fn(async () => {
      const next = scripted.shift();
      if (next === undefined) throw new Error("no scripted page");
      return next;
    }),
  };
  let leaseCounter = 0;
  const deps: GoogleCalendarSyncDependencies = {
    store: { ...sync, ...leases },
    provider,
    cipher,
    newLeaseToken: () => `20000000-0000-4000-8000-00000000010${++leaseCounter}`,
    newCorrelationId: () => "20000000-0000-4000-8000-000000000003",
    now: () => now,
  };
  return { account, deps, sync, leases, provider };
}

function input(
  overrides: Partial<GoogleCalendarSyncPageInput> = {},
): GoogleCalendarSyncPageInput {
  return {
    connectionId,
    claimToken,
    pageToken: null,
    pageNumber: 1,
    startedAt: now.toISOString(),
    lastAttempt: false,
    ...overrides,
  };
}

describe("syncGoogleCalendarPage", () => {
  it("runs a first sync over several pages from 30 days back and stores the last page's sync token", async () => {
    const r = rig({
      pages: [
        page([booking("evt1"), booking("evt2", [])], "page-2"),
        page([booking("evt3")], null, "sync-token-1"),
      ],
    });
    const first = await syncGoogleCalendarPage(r.deps, input());
    expect(first).toEqual({
      outcome: "page",
      nextPageToken: "page-2",
      done: false,
      restartFull: false,
      applied: 1,
      dropped: 1,
      errorCode: null,
    });
    expect(r.provider.listChanges).toHaveBeenLastCalledWith("old-access", {
      cursor: null,
      windowStart: "2026-11-10T12:00:00.000Z",
      pageToken: null,
      providerUserId: null,
      candidateEmails: [candidate],
    });
    // The candidate-less event is unknown, so it is never written.
    expect(r.sync.applyMeetingBooking).toHaveBeenCalledTimes(1);

    const second = await syncGoogleCalendarPage(
      r.deps,
      input({ pageToken: "page-2", pageNumber: 2 }),
    );
    expect(second).toMatchObject({
      outcome: "reconciled",
      nextPageToken: null,
      done: true,
      restartFull: false,
      applied: 1,
    });
    expect(r.provider.listChanges).toHaveBeenLastCalledWith(
      "old-access",
      expect.objectContaining({ pageToken: "page-2", cursor: null }),
    );
    expect(r.account.finished).toEqual([
      {
        outcome: "reconciled",
        cursor: now.toISOString(),
        syncToken: "sync-token-1",
      },
    ]);
    expect(r.account.syncToken).toBe("sync-token-1");
  });

  it("reads changes since the stored sync token and drops tombstones of events Provena never stored", async () => {
    const r = rig({
      syncToken: "sync-token-1",
      storedUids: ["evt-stored", "evt-dropped-candidate"],
      pages: [
        page(
          [
            { uid: "evt-stored", status: "cancelled" },
            { uid: "evt-unknown", status: "cancelled" },
            booking("evt-dropped-candidate", []),
          ],
          null,
          "sync-token-2",
        ),
      ],
    });
    const result = await syncGoogleCalendarPage(r.deps, input());
    expect(result).toMatchObject({ outcome: "reconciled", done: true });
    expect(r.provider.listChanges).toHaveBeenCalledWith(
      "old-access",
      expect.objectContaining({ cursor: "sync-token-1" }),
    );
    expect(
      vi
        .mocked(r.sync.applyMeetingBooking)
        .mock.calls.map((call) => call[1].uid),
    ).toEqual(["evt-stored", "evt-dropped-candidate"]);
    expect(r.account.syncToken).toBe("sync-token-2");
  });

  it("clears a refused sync token and asks for a first sync", async () => {
    const r = rig({
      syncToken: "sync-token-stale",
      pages: [
        { outcome: "cursor_invalid" },
        page([booking("evt1")], null, "sync-token-fresh"),
      ],
    });
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "restart_full",
      done: true,
      restartFull: true,
    });
    expect(r.account.syncToken).toBeNull();
    expect(r.account.finished).toEqual([]);

    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "reconciled",
    });
    expect(r.provider.listChanges).toHaveBeenLastCalledWith(
      "old-access",
      expect.objectContaining({ cursor: null }),
    );
    expect(r.account.syncToken).toBe("sync-token-fresh");
  });

  it("cancels a stored booking whose event was deleted across a refused sync token", async () => {
    const r = rig({
      syncToken: "sync-token-stale",
      storedUids: ["evt-stored"],
      pages: [
        { outcome: "cursor_invalid" },
        page(
          [
            { uid: "evt-stored", status: "cancelled" },
            { uid: "evt-unknown", status: "cancelled" },
          ],
          null,
          "sync-token-fresh",
        ),
      ],
    });
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "restart_full",
    });
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "reconciled",
      applied: 1,
      dropped: 1,
    });
    expect(r.provider.listChanges).toHaveBeenLastCalledWith(
      "old-access",
      expect.objectContaining({ cursor: null }),
    );
    expect(r.sync.applyMeetingBooking).toHaveBeenCalledTimes(1);
    expect(r.sync.applyMeetingBooking).toHaveBeenCalledWith(
      connectionId,
      { uid: "evt-stored", status: "cancelled" },
      expect.any(String),
    );
    expect(r.account.syncToken).toBe("sync-token-fresh");
  });

  it("stops a first sync with more than 40 pages without revoking", async () => {
    const r = rig({ pages: [page([booking("evt1")], "page-41")] });
    const result = await syncGoogleCalendarPage(
      r.deps,
      input({
        pageToken: "page-40",
        pageNumber: googleCalendarFirstSyncPageCap,
      }),
    );
    expect(result).toMatchObject({
      outcome: "failed",
      done: true,
      nextPageToken: null,
      errorCode: "google_calendar_too_many_events",
    });
    expect(r.account.finished).toEqual([
      {
        outcome: "failed",
        errorCode: "google_calendar_too_many_events",
        revoked: false,
      },
    ]);
  });

  it("refreshes an expiring token under the lease and keeps the stored refresh token", async () => {
    const r = rig({
      accessTokenExpiresAt: "2026-12-10T12:00:30.000Z",
      pages: [page([], null, "sync-token-1")],
    });
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "reconciled",
    });
    expect(r.provider.refreshTokens).toHaveBeenCalledWith("refresh-1");
    expect(r.leases.storeBookingTokens).toHaveBeenCalledWith(
      connectionId,
      expect.any(String),
      {
        previousRefreshTokenEnvelope: "enc:refresh_token:refresh-1",
        accessTokenEnvelope: "enc:access_token:new-access",
        refreshTokenEnvelope: "enc:refresh_token:refresh-1",
        accessTokenExpiresAt: "2026-12-10T13:00:00.000Z",
      },
    );
    expect(r.provider.listChanges).toHaveBeenCalledWith(
      "new-access",
      expect.anything(),
    );
    expect(r.account.leaseToken).toBeNull();
  });

  it("asks for a retry while another run holds the token lease, without refreshing", async () => {
    const r = rig({ accessTokenExpiresAt: "2026-12-10T12:00:30.000Z" });
    r.account.leaseToken = "20000000-0000-4000-8000-0000000009ff";
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "retry",
      done: false,
      errorCode: "google_calendar_token_busy",
    });
    expect(r.provider.refreshTokens).not.toHaveBeenCalled();
    expect(r.provider.listChanges).not.toHaveBeenCalled();
    expect(r.account.finished).toEqual([]);
  });

  it("asks for a retry when another run rotated the refresh token first", async () => {
    const r = rig({ accessTokenExpiresAt: "2026-12-10T12:00:30.000Z" });
    vi.mocked(r.provider.refreshTokens).mockImplementationOnce(async () => {
      r.account.refreshTokenEnvelope = "enc:refresh_token:refresh-2";
      return {
        outcome: "ok",
        value: {
          accessToken: "new-access",
          refreshToken: "refresh-3",
          expiresAt: new Date("2026-12-10T13:00:00.000Z"),
        },
      };
    });
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "retry",
      errorCode: "google_calendar_refresh_changed",
    });
    expect(r.account.refreshTokenEnvelope).toBe("enc:refresh_token:refresh-2");
    expect(r.account.leaseToken).toBeNull();
    expect(r.provider.listChanges).not.toHaveBeenCalled();
  });

  it("revokes the connection when Google refuses the refresh token", async () => {
    const r = rig({ accessTokenExpiresAt: "2026-12-10T12:00:30.000Z" });
    vi.mocked(r.provider.refreshTokens).mockResolvedValueOnce({
      outcome: "unauthorized",
      status: 401,
      step: "refresh",
    });
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "failed",
      errorCode: "google_calendar_credential_rejected",
    });
    expect(r.account.finished).toEqual([
      {
        outcome: "failed",
        errorCode: "google_calendar_credential_rejected",
        revoked: true,
      },
    ]);
    expect(r.account.leaseToken).toBeNull();
  });

  it("retries a transient list failure and settles degraded on the last attempt", async () => {
    const failure: Listed = {
      outcome: "failed",
      errorCode: "google_calendar_rate_limited",
      retryable: true,
    };
    const r = rig({ syncToken: "sync-token-1", pages: [failure, failure] });
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "retry",
      done: false,
    });
    expect(r.account.finished).toEqual([]);
    expect(
      await syncGoogleCalendarPage(r.deps, input({ lastAttempt: true })),
    ).toMatchObject({ outcome: "failed", done: true });
    expect(r.account.finished).toEqual([
      {
        outcome: "failed",
        errorCode: "google_calendar_rate_limited",
        revoked: false,
      },
    ]);
  });

  it("stops at once when the claim is no longer held", async () => {
    const r = rig();
    r.account.claimToken = null;
    expect(await syncGoogleCalendarPage(r.deps, input())).toMatchObject({
      outcome: "claim_lost",
      done: true,
    });
    expect(r.provider.listChanges).not.toHaveBeenCalled();
  });

  it("returns no email, event id, token or sync token", async () => {
    const r = rig({
      accessTokenExpiresAt: "2026-12-10T12:00:30.000Z",
      storedUids: ["evt-secret-stored"],
      pages: [
        page(
          [booking("evt-secret-1"), booking("evt-secret-2", [stranger])],
          "page-2",
        ),
        page(
          [{ uid: "evt-secret-stored", status: "cancelled" }],
          null,
          "sync-token-secret",
        ),
      ],
    });
    const serialized = JSON.stringify([
      await syncGoogleCalendarPage(r.deps, input()),
      await syncGoogleCalendarPage(
        r.deps,
        input({ pageToken: "page-2", pageNumber: 2 }),
      ),
    ]);
    for (const secret of [
      "example.test",
      "example.com",
      "evt-secret",
      "access",
      "refresh",
      "sync-token-secret",
    ])
      expect(serialized).not.toContain(secret);
  });
});
