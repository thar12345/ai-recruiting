import { describe, expect, it, vi } from "vitest";

import {
  listCalendlyChanges,
  type CalendlyCallResult,
  type CalendlyCatchUpClient,
  type CalendlyPage,
} from "../src/booking-sync/calendly-catch-up.ts";
import type {
  BookingProviderAdapter,
  BookingProviderRuntime,
  BookingSyncClaim,
  BookingSyncContextStore,
} from "../src/booking-sync/ports.ts";
import { syncBookingConnection } from "../src/booking-sync/sync.ts";
import {
  adapter,
  claimToken,
  connectionId,
  leaseStore,
  leaseToken,
  now,
  runtime,
} from "./booking-sync-fixtures.ts";

const booking = (uid: string, updatedAt: string | null) => ({
  uid,
  previousUid: null,
  status: "accepted" as const,
  startAt: "2026-11-26T10:00:00Z",
  endAt: "2026-11-26T10:30:00Z",
  eventTypeRef: "42",
  attendeeEmails: ["ada@example.test"],
  declinedAttendeeEmails: [],
  provenaRef: null,
  providerUpdatedAt: updatedAt,
});

function claim(overrides: Partial<BookingSyncClaim> = {}): BookingSyncClaim {
  return {
    connectionId,
    provider: "calcom",
    authKind: "oauth",
    accessTokenEnvelope: "enc:access_token:at",
    refreshTokenEnvelope: "enc:refresh_token:rt",
    accessTokenExpiresAt: "2026-11-25T01:00:00Z",
    cursor: "2026-11-20T00:00:00.000Z",
    syncToken: null,
    ...overrides,
  };
}

const calendlyResetAt = "2026-11-25T00:00:30.000Z";

/**
 * A Calendly-like adapter running the real catch-up over an account where
 * every candidate has one event, and the minute's allowance is `remaining`
 * requests: past it Calendly answers 429. With `reportsAllowance` off, the
 * answers omit the allowance, so only the 429 can stop the catch-up.
 */
function calendlyAdapter(remaining: number, reportsAllowance: boolean) {
  const allowance = { remaining, requests: 0 };
  const answer = <T>(
    items: readonly T[],
  ): CalendlyCallResult<CalendlyPage<T>> => {
    allowance.requests += 1;
    if (allowance.remaining === 0)
      return {
        outcome: "rate_limited",
        rateLimit: { remaining: 0, resetAt: calendlyResetAt },
      };
    allowance.remaining -= 1;
    return {
      outcome: "ok",
      value: { items, nextPageToken: null },
      rateLimit: reportsAllowance
        ? { remaining: allowance.remaining, resetAt: calendlyResetAt }
        : null,
    };
  };
  const client: CalendlyCatchUpClient<
    Readonly<{ uri: string }>,
    Readonly<{ email: string }>
  > = {
    listScheduledEvents: async ({ inviteeEmail }) =>
      answer([
        { uri: `https://api.calendly.com/scheduled_events/${inviteeEmail}` },
      ]),
    listEventInvitees: async ({ inviteeEmail }) =>
      answer([{ email: inviteeEmail }]),
    project: (event, invitee) => ({
      ...booking(`${event.uri}/invitees/1`, "2026-11-22T00:00:00Z"),
      attendeeEmails: [invitee.email],
    }),
  };
  const port = adapter({
    provider: "calendly",
    listChanges: vi.fn((_token, query) => listCalendlyChanges(client, query)),
  });
  const context = {
    loadBookingSyncContext: vi.fn().mockResolvedValue({
      providerUserId: "https://api.calendly.com/users/U1",
      candidateEmails: Array.from(
        { length: 30 },
        (_, index) => `candidate${index}@example.test`,
      ),
    }),
  };
  return { port, context, allowance };
}

function run(
  work: BookingSyncClaim,
  port: BookingProviderAdapter = adapter(),
  lease = leaseStore(),
  options: Readonly<{
    provider?: Partial<BookingProviderRuntime>;
    context?: BookingSyncContextStore | null;
  }> = {},
) {
  const store = {
    ...lease,
    claimBookingSync: vi.fn(),
    loadBookingSyncClaim: vi.fn(),
    applyMeetingBooking: vi
      .fn()
      .mockImplementation((_id: string, change: { uid: string }) =>
        Promise.resolve({
          outcome: change.uid === "stranger" ? "dropped" : "matched",
          bookingId: null,
          candidacyId: null,
        }),
      ),
    finishBookingSync: vi.fn().mockResolvedValue("settled"),
  };
  const result = syncBookingConnection(
    {
      store,
      providers: {
        [work.provider]: { ...runtime(port), ...options.provider },
      },
      context: options.context ?? null,
      newCorrelationId: () => "corr",
      newLeaseToken: () => leaseToken,
      now: () => now,
    },
    work,
    claimToken,
  );
  return { result, store };
}

describe("booking sync", () => {
  it("replays every page through the booking door and advances the cursor", async () => {
    const tombstone = { uid: "gone", status: "cancelled" as const };
    const port = adapter({
      listChanges: vi
        .fn()
        .mockResolvedValueOnce({
          outcome: "ok",
          value: {
            changes: [booking("a", "2026-11-22T00:00:00Z"), tombstone],
            nextPageToken: "1",
            nextCursor: null,
          },
        })
        .mockResolvedValueOnce({
          outcome: "ok",
          value: {
            changes: [booking("stranger", "2026-11-21T00:00:00Z")],
            nextPageToken: null,
            nextCursor: null,
          },
        }),
    });
    const { result, store } = run(claim(), port);
    await expect(result).resolves.toEqual({
      outcome: "reconciled",
      connectionId,
      kept: 2,
      dropped: 1,
      errorCode: null,
    });
    const query = {
      cursor: null,
      windowStart: "2026-11-20T00:00:00.000Z",
      providerUserId: null,
      candidateEmails: [],
    };
    expect(port.listChanges).toHaveBeenNthCalledWith(1, "at", {
      ...query,
      pageToken: null,
    });
    expect(port.listChanges).toHaveBeenNthCalledWith(2, "at", {
      ...query,
      pageToken: "1",
    });
    expect(store.applyMeetingBooking).toHaveBeenCalledWith(
      connectionId,
      tombstone,
      "corr",
    );
    expect(store.finishBookingSync).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "reconciled",
        cursor: "2026-11-22T00:00:00Z",
        syncToken: null,
      },
    );
    expect(store.takeBookingTokenLease).not.toHaveBeenCalled();
  });

  it("stops after the page limit", async () => {
    const port = adapter({
      listChanges: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: { changes: [], nextPageToken: "more", nextCursor: null },
      }),
    });
    await run(claim(), port).result;
    expect(port.listChanges).toHaveBeenCalledTimes(5);
  });

  it.each([
    ["reaches the reserve", 11, true, 3, 6, 5],
    ["runs out with a 429", 4, false, 2, 5, 0],
  ] as const)(
    "stops paging and reconciles what it read when Calendly's allowance %s",
    async (_case, allowance, reportsAllowance, kept, requests, left) => {
      const calendly = calendlyAdapter(allowance, reportsAllowance);
      const { result, store } = run(
        claim({ provider: "calendly" }),
        calendly.port,
        leaseStore(),
        {
          context: calendly.context,
          provider: { needsCandidateEmails: true },
        },
      );

      await expect(result).resolves.toEqual({
        outcome: "reconciled",
        connectionId,
        kept,
        dropped: 0,
        errorCode: null,
      });
      expect(calendly.port.listChanges).toHaveBeenCalledTimes(1);
      expect(calendly.allowance).toEqual({ remaining: left, requests });
      expect(store.finishBookingSync).toHaveBeenCalledWith(
        connectionId,
        claimToken,
        {
          outcome: "reconciled",
          cursor: "2026-11-22T00:00:00Z",
          syncToken: null,
        },
      );
    },
  );

  it("refreshes an expiring token under the lease before reading", async () => {
    const port = adapter();
    const { result, store } = run(
      claim({ accessTokenExpiresAt: "2026-11-24T23:00:00Z" }),
      port,
    );
    await expect(result).resolves.toMatchObject({ outcome: "reconciled" });
    expect(store.storeBookingTokens).toHaveBeenCalled();
    expect(store.releaseBookingTokenLease).toHaveBeenCalled();
    expect(port.listChanges).toHaveBeenCalledWith("fresh", expect.anything());
    // Tokens are never written through the sync settlement.
    expect(store.finishBookingSync.mock.calls[0]?.[2]).not.toHaveProperty(
      "accessTokenEnvelope",
    );
  });

  it("leaves the claim to lapse while another run holds the lease", async () => {
    const lease = leaseStore({
      takeBookingTokenLease: vi.fn().mockResolvedValue({ outcome: "busy" }),
    });
    const port = adapter();
    const { result, store } = run(
      claim({ accessTokenExpiresAt: "2026-11-24T23:00:00Z" }),
      port,
      lease,
    );
    await expect(result).resolves.toMatchObject({ outcome: "busy" });
    expect(port.refreshTokens).not.toHaveBeenCalled();
    expect(store.finishBookingSync).not.toHaveBeenCalled();
  });

  it("revokes a connection whose credential is refused", async () => {
    const refused = adapter({
      listChanges: vi
        .fn()
        .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
    });
    const { result, store } = run(claim(), refused);
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_credential_rejected",
    });
    expect(store.finishBookingSync).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "failed",
        errorCode: "calcom_credential_rejected",
        revoked: true,
      },
    );
  });

  it("degrades on any other failure", async () => {
    const failing = adapter({
      refreshTokens: vi.fn().mockResolvedValue({
        outcome: "failed",
        errorCode: "calcom_unavailable",
        retryable: true,
      }),
    });
    const { store } = run(
      claim({ accessTokenExpiresAt: "2026-11-24T23:00:00Z" }),
      failing,
    );
    await vi.waitFor(() =>
      expect(store.finishBookingSync).toHaveBeenCalledWith(
        connectionId,
        claimToken,
        { outcome: "failed", errorCode: "calcom_unavailable", revoked: false },
      ),
    );
    await expect(
      run(claim({ accessTokenEnvelope: "plain" })).result,
    ).resolves.toMatchObject({ errorCode: "calcom_token_unreadable" });
  });

  it("stores the provider's cursor from the last page", async () => {
    const port = adapter({
      listChanges: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: { changes: [], nextPageToken: null, nextCursor: "sync-2" },
      }),
    });
    const { result, store } = run(
      claim({ provider: "google_calendar", syncToken: "sync-1" }),
      port,
    );
    await expect(result).resolves.toMatchObject({ outcome: "reconciled" });
    expect(port.listChanges).toHaveBeenCalledWith(
      "at",
      expect.objectContaining({ cursor: "sync-1", pageToken: null }),
    );
    expect(store.finishBookingSync).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "reconciled",
        cursor: "2026-11-20T00:00:00.000Z",
        syncToken: "sync-2",
      },
    );
  });

  it("reads again from the window start when the cursor is refused", async () => {
    const port = adapter({
      listChanges: vi
        .fn()
        .mockResolvedValueOnce({ outcome: "cursor_invalid" })
        .mockResolvedValueOnce({
          outcome: "ok",
          value: { changes: [], nextPageToken: null, nextCursor: "fresh" },
        }),
    });
    const { result, store } = run(
      claim({ provider: "google_calendar", syncToken: "stale" }),
      port,
    );
    await expect(result).resolves.toMatchObject({ outcome: "reconciled" });
    expect(port.listChanges).toHaveBeenLastCalledWith(
      "at",
      expect.objectContaining({ cursor: null, pageToken: null }),
    );
    expect(store.finishBookingSync.mock.calls[0]?.[2]).toMatchObject({
      syncToken: "fresh",
    });

    const again = adapter({
      listChanges: vi.fn().mockResolvedValue({ outcome: "cursor_invalid" }),
    });
    await expect(
      run(claim({ provider: "google_calendar", syncToken: null }), again)
        .result,
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "google_calendar_cursor_invalid",
    });
  });

  it("loads candidate context only for a provider that needs it", async () => {
    const context = {
      loadBookingSyncContext: vi.fn().mockResolvedValue({
        providerUserId: "https://api.calendly.com/users/U1",
        candidateEmails: ["ada@example.test"],
      }),
    };
    const port = adapter();
    await run(claim(), port, leaseStore(), { context }).result;
    expect(context.loadBookingSyncContext).not.toHaveBeenCalled();

    await run(claim({ provider: "calendly" }), port, leaseStore(), {
      context,
      provider: { needsCandidateEmails: true },
    }).result;
    expect(context.loadBookingSyncContext).toHaveBeenCalledWith(connectionId);
    expect(port.listChanges).toHaveBeenLastCalledWith(
      "at",
      expect.objectContaining({
        providerUserId: "https://api.calendly.com/users/U1",
        candidateEmails: ["ada@example.test"],
      }),
    );

    await expect(
      run(claim({ provider: "calendly" }), port, leaseStore(), {
        provider: { needsCandidateEmails: true },
      }).result,
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calendly_sync_context_unavailable",
    });
  });

  describe("a provider whose reconnect can remove its subscription", () => {
    const publicId = "00000000-0000-4000-8000-000000000c01";
    const context = () => ({
      loadBookingSyncContext: vi.fn().mockResolvedValue({
        providerUserId: "https://api.calendly.com/users/U1",
        connectionPublicId: publicId,
        subscriptionId: "https://api.calendly.com/webhook_subscriptions/S1",
        subscriptionCreator: "https://api.calendly.com/users/U1",
        candidateEmails: [],
      }),
    });
    const checking = (
      checked: Awaited<ReturnType<BookingProviderAdapter["checkSubscription"]>>,
    ) =>
      adapter({
        setupRemovesSubscription: true,
        listChanges: vi.fn().mockResolvedValue({
          outcome: "ok",
          value: {
            changes: [booking("a", "2026-11-22T00:00:00Z")],
            nextPageToken: null,
            nextCursor: null,
          },
        }),
        checkSubscription: vi.fn().mockResolvedValue(checked),
      });

    it("replays its bookings, then degrades it when the subscription is gone", async () => {
      const port = checking({ outcome: "ok", value: "missing" });
      const { result, store } = run(
        claim({ provider: "calendly" }),
        port,
        leaseStore(),
        { context: context() },
      );
      await expect(result).resolves.toMatchObject({
        outcome: "failed",
        kept: 1,
        errorCode: "calendly_subscription_missing",
      });
      expect(port.checkSubscription).toHaveBeenCalledWith("at", {
        authKind: "oauth",
        callbackUrl: `https://w.example/api/webhooks/calcom/${publicId}`,
        id: "https://api.calendly.com/webhook_subscriptions/S1",
        creator: "https://api.calendly.com/users/U1",
        resourceId: null,
      });
      expect(store.applyMeetingBooking).toHaveBeenCalledTimes(1);
      expect(store.finishBookingSync).toHaveBeenCalledWith(
        connectionId,
        claimToken,
        {
          outcome: "failed",
          errorCode: "calendly_subscription_missing",
          revoked: false,
        },
      );
    });

    it.each([
      ["active", { outcome: "ok", value: "active" }],
      ["unknown", { outcome: "ok", value: "unknown" }],
      [
        "unreadable",
        { outcome: "failed", errorCode: "calendly_timeout", retryable: true },
      ],
    ] as const)(
      "stays healthy when the check reports it %s",
      async (_, checked) => {
        const { result } = run(
          claim({ provider: "calendly" }),
          checking(checked),
          leaseStore(),
          { context: context() },
        );
        await expect(result).resolves.toMatchObject({
          outcome: "reconciled",
        });
      },
    );

    it("never checks for a provider that adds beside the old subscription", async () => {
      const port = adapter();
      await run(claim(), port, leaseStore(), { context: context() }).result;
      expect(port.checkSubscription).not.toHaveBeenCalled();
    });
  });

  it("fails a claim of a provider this worker cannot reach", async () => {
    const store = leaseStore();
    const syncStore = {
      ...store,
      claimBookingSync: vi.fn(),
      loadBookingSyncClaim: vi.fn(),
      applyMeetingBooking: vi.fn(),
      finishBookingSync: vi.fn().mockResolvedValue("settled"),
    };
    const result = syncBookingConnection(
      {
        store: syncStore,
        providers: { calcom: runtime(adapter()) },
        context: null,
        newCorrelationId: () => "corr",
        newLeaseToken: () => leaseToken,
        now: () => now,
      },
      claim({ provider: "calendly" }),
      claimToken,
    );
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calendly_not_configured",
    });
  });
});
