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
  publicId,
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
    listChanges: vi.fn((_token, query) =>
      listCalendlyChanges(client, query, {
        now: () => now,
        sleep: async () => undefined,
      }),
    ),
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
    loadBookingSyncClaim: vi.fn().mockResolvedValue(work),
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
    replaceBookingSubscription: vi.fn().mockResolvedValue("replaced"),
    bookingSyncClaimIsLive: vi.fn().mockResolvedValue(true),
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
      newWebhookSecret: () => "new-secret",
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
      subscriptionRepaired: false,
      subscriptionCleanupFailed: false,
      skippedCandidates: 0,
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
    ["reaches the reserve", 11, true, 3, 6, 5, "calendly.v1.3.0"],
    ["runs out with a 429", 4, false, 2, 5, 0, "calendly.v1.2.0"],
  ] as const)(
    "stops and reconciles what it read, keeping its position, when Calendly's allowance %s",
    async (
      _case,
      allowance,
      reportsAllowance,
      kept,
      requests,
      left,
      position,
    ) => {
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
        subscriptionRepaired: false,
        subscriptionCleanupFailed: false,
        skippedCandidates: 0,
      });
      expect(calendly.port.listChanges).toHaveBeenCalledTimes(1);
      expect(calendly.allowance).toEqual({ remaining: left, requests });
      expect(store.finishBookingSync).toHaveBeenCalledWith(
        connectionId,
        claimToken,
        {
          outcome: "reconciled",
          cursor: "2026-11-22T00:00:00Z",
          syncToken: position,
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

  it("fails a claim of a provider this worker cannot reach", async () => {
    const store = leaseStore();
    const syncStore = {
      ...store,
      claimBookingSync: vi.fn(),
      loadBookingSyncClaim: vi.fn(),
      applyMeetingBooking: vi.fn(),
      finishBookingSync: vi.fn().mockResolvedValue("settled"),
      replaceBookingSubscription: vi.fn(),
      bookingSyncClaimIsLive: vi.fn(),
    };
    const result = syncBookingConnection(
      {
        store: syncStore,
        providers: { calcom: runtime(adapter()) },
        context: null,
        newCorrelationId: () => "corr",
        newLeaseToken: () => leaseToken,
        newWebhookSecret: () => "new-secret",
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

describe("booking sync subscription repair", () => {
  const subscriptionId = "https://api.calendly.com/webhook_subscriptions/SUBA";
  const creator = "https://api.calendly.com/users/U1";
  const context = () => ({
    loadBookingSyncContext: vi.fn().mockResolvedValue({
      providerUserId: creator,
      connectionPublicId: publicId,
      subscriptionId,
      subscriptionCreator: creator,
      candidateEmails: ["ada@example.test"],
    }),
  });
  const calendly = { needsCandidateEmails: true, repairsSubscription: true };
  const missing = (overrides: Partial<BookingProviderAdapter> = {}) =>
    adapter({
      checkSubscription: vi
        .fn()
        .mockResolvedValue({ outcome: "ok", value: "missing" }),
      readProfile: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          id: creator,
          email: null,
          organizationId: "https://api.calendly.com/organizations/O1",
        },
      }),
      createSubscription: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          id: "https://api.calendly.com/webhook_subscriptions/SUBB",
          creator,
          resourceId: null,
          expiresAt: null,
        },
      }),
      listChanges: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          changes: [],
          nextPageToken: null,
          nextCursor: "calendly.v1.2.0",
          rateLimit: null,
        },
      }),
      ...overrides,
    });
  const calendlyRun = (port: BookingProviderAdapter) =>
    run(claim({ provider: "calendly" }), port, leaseStore(), {
      context: context(),
      provider: calendly,
    });

  it("re-creates a missing subscription with a new secret before the catch-up", async () => {
    const port = missing();
    const { result, store } = calendlyRun(port);
    await expect(result).resolves.toMatchObject({
      outcome: "reconciled",
      subscriptionRepaired: true,
    });
    const stored = {
      authKind: "oauth",
      callbackUrl: `https://w.example/api/webhooks/calcom/${publicId}`,
      id: subscriptionId,
      creator,
      resourceId: null,
    };
    expect(port.checkSubscription).toHaveBeenCalledWith("at", stored);
    // The repair reads only the connected account: setup's probe would list
    // one of the hiring manager's meetings.
    expect(port.readProfile).toHaveBeenCalledWith("at", {
      verifyAccess: false,
    });
    // The catch-up counts the check, the profile read and the create.
    expect(port.listChanges).toHaveBeenCalledWith(
      "at",
      expect.objectContaining({ requestsSpent: 8 }),
    );
    expect(port.createSubscription).toHaveBeenCalledWith("at", {
      authKind: "oauth",
      callbackUrl: stored.callbackUrl,
      secret: "new-secret",
      profile: expect.objectContaining({ id: creator }),
    });
    expect(store.replaceBookingSubscription).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        subscriptionId: "https://api.calendly.com/webhook_subscriptions/SUBB",
        subscriptionCreator: creator,
        webhookSecretEnvelope: "enc:webhook_secret:new-secret",
      },
    );
    expect(
      vi.mocked(port.createSubscription).mock.invocationCallOrder[0]!,
    ).toBeLessThan(vi.mocked(port.listChanges).mock.invocationCallOrder[0]!);
    expect(store.finishBookingSync).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "reconciled",
        cursor: "2026-11-20T00:00:00.000Z",
        syncToken: "calendly.v1.2.0",
      },
    );
  });

  it.each(["active", "unknown"] as const)(
    "leaves an %s subscription alone",
    async (state) => {
      const port = missing({
        checkSubscription: vi
          .fn()
          .mockResolvedValue({ outcome: "ok", value: state }),
      });
      const { result, store } = calendlyRun(port);
      await expect(result).resolves.toMatchObject({
        outcome: "reconciled",
        subscriptionRepaired: false,
      });
      expect(port.createSubscription).not.toHaveBeenCalled();
      expect(store.replaceBookingSubscription).not.toHaveBeenCalled();
      // Only a subscription read active confirms it, clearing a mark that a
      // failed reconnect may have removed it.
      expect(store.finishBookingSync).toHaveBeenCalledWith(
        connectionId,
        claimToken,
        {
          outcome: "reconciled",
          cursor: "2026-11-20T00:00:00.000Z",
          syncToken: "calendly.v1.2.0",
          ...(state === "active" ? { subscriptionConfirmed: true } : {}),
        },
      );
    },
  );

  it("never checks a provider whose runtime does not repair subscriptions", async () => {
    const port = missing();
    await expect(run(claim(), port).result).resolves.toMatchObject({
      outcome: "reconciled",
      subscriptionRepaired: false,
    });
    expect(port.checkSubscription).not.toHaveBeenCalled();
  });

  it.each([
    ["checkSubscription", "read_subscription"],
    ["readProfile", "profile"],
    ["createSubscription", "create_subscription"],
  ] as const)(
    "revokes the connection when %s is refused",
    async (operation, step) => {
      const port = missing({
        [operation]: vi
          .fn()
          .mockResolvedValue({ outcome: "unauthorized", status: 401, step }),
      });
      const { result, store } = calendlyRun(port);
      await expect(result).resolves.toMatchObject({
        outcome: "failed",
        errorCode: "calendly_credential_rejected",
      });
      expect(store.finishBookingSync).toHaveBeenCalledWith(
        connectionId,
        claimToken,
        {
          outcome: "failed",
          errorCode: "calendly_credential_rejected",
          revoked: true,
          syncToken: "calendly.v1.2.0",
        },
      );
      expect(store.replaceBookingSubscription).not.toHaveBeenCalled();
    },
  );

  it("degrades the connection when the re-create fails but keeps the catch-up's position", async () => {
    const port = missing({
      createSubscription: vi.fn().mockResolvedValue({
        outcome: "failed",
        errorCode: "calendly_subscription_conflict",
        retryable: true,
      }),
    });
    const { result, store } = calendlyRun(port);
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calendly_subscription_conflict",
    });
    expect(port.listChanges).toHaveBeenCalledTimes(1);
    expect(store.finishBookingSync).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        outcome: "failed",
        errorCode: "calendly_subscription_conflict",
        revoked: false,
        syncToken: "calendly.v1.2.0",
      },
    );
  });

  const rateRefusal = (extra: object = {}) =>
    vi.fn().mockResolvedValue({
      outcome: "failed",
      errorCode: "calendly_rate_limited",
      retryable: true,
      ...extra,
    });

  it.each([
    [
      "the profile read, with an allowance",
      "readProfile",
      { rateLimit: { remaining: 0, resetAt: null } },
    ],
    ["the profile read, without an allowance", "readProfile", {}],
    ["the create", "createSubscription", {}],
  ] as const)(
    "degrades a connection whose subscription is known missing when Calendly refuses %s for rate",
    async (_case, operation, extra) => {
      const port = missing({ [operation]: rateRefusal(extra) });
      const { result, store } = calendlyRun(port);
      await expect(result).resolves.toMatchObject({
        outcome: "failed",
        errorCode: "calendly_subscription_missing",
        subscriptionRepaired: false,
      });
      const reached = "calendly.v1.2.0";
      expect(store.finishBookingSync.mock.calls[0]?.[2]).toEqual({
        outcome: "failed",
        errorCode: "calendly_subscription_missing",
        revoked: false,
        syncToken: reached,
      });
      expect(port.listChanges).toHaveBeenCalledTimes(1);
      expect(store.replaceBookingSubscription).not.toHaveBeenCalled();
    },
  );

  it("leaves the repair and the connection's health to the next run when Calendly refuses the check itself for rate", async () => {
    const port = missing({ checkSubscription: rateRefusal() });
    const { result, store } = calendlyRun(port);
    await expect(result).resolves.toMatchObject({
      outcome: "deferred",
      subscriptionRepaired: false,
    });
    expect(store.finishBookingSync.mock.calls[0]?.[2]).toMatchObject({
      outcome: "deferred",
    });
    expect(port.readProfile).not.toHaveBeenCalled();
  });

  it("ends the run as claim_lost before creating when its claim is gone, so a settled reconnect keeps its subscription", async () => {
    const port = missing();
    const { result, store } = calendlyRun(port);
    store.bookingSyncClaimIsLive.mockResolvedValue(false);
    await expect(result).resolves.toMatchObject({
      outcome: "claim_lost",
      subscriptionRepaired: false,
      subscriptionCleanupFailed: false,
      skippedCandidates: 0,
    });
    expect(port.readProfile).toHaveBeenCalled();
    expect(port.createSubscription).not.toHaveBeenCalled();
    expect(store.replaceBookingSubscription).not.toHaveBeenCalled();
    expect(port.listChanges).not.toHaveBeenCalled();
    expect(store.finishBookingSync).not.toHaveBeenCalled();
  });

  it("repairs first, so a catch-up that then spends Calendly's whole allowance cannot hold it back", async () => {
    const port = missing({
      listChanges: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          changes: [],
          nextPageToken: null,
          nextCursor: "calendly.v1.0.4",
          rateLimit: { remaining: 0, resetAt: null },
        },
      }),
    });
    const { result, store } = calendlyRun(port);
    await expect(result).resolves.toMatchObject({
      outcome: "reconciled",
      subscriptionRepaired: true,
    });
    expect(store.replaceBookingSubscription).toHaveBeenCalledTimes(1);
    expect(store.finishBookingSync.mock.calls[0]?.[2]).toMatchObject({
      outcome: "reconciled",
      syncToken: "calendly.v1.0.4",
    });
  });

  it("deletes the new subscription again when the claim was lost before it was stored", async () => {
    const port = missing();
    const { result, store } = calendlyRun(port);
    store.replaceBookingSubscription.mockResolvedValue("claim_lost");
    await expect(result).resolves.toMatchObject({
      outcome: "claim_lost",
      subscriptionRepaired: false,
    });
    expect(port.listChanges).not.toHaveBeenCalled();
    await expect(result).resolves.toMatchObject({
      subscriptionCleanupFailed: false,
      skippedCandidates: 0,
    });
    expect(port.deleteSubscription).toHaveBeenCalledWith(
      "at",
      expect.objectContaining({
        id: "https://api.calendly.com/webhook_subscriptions/SUBB",
        creator,
      }),
    );
    expect(store.finishBookingSync).not.toHaveBeenCalled();
  });

  it.each([
    [
      "is refused",
      vi.fn().mockResolvedValue({
        outcome: "failed",
        errorCode: "calendly_unavailable",
        retryable: true,
      }),
    ],
    ["throws", vi.fn().mockRejectedValue(new Error("network"))],
  ])(
    "reports a cleanup that %s after the claim was lost",
    async (_case, deleteSubscription) => {
      const port = missing({ deleteSubscription });
      const { result, store } = calendlyRun(port);
      store.replaceBookingSubscription.mockResolvedValue("claim_lost");
      await expect(result).resolves.toMatchObject({
        outcome: "claim_lost",
        subscriptionCleanupFailed: true,
      });
      expect(store.finishBookingSync).not.toHaveBeenCalled();
    },
  );

  it("asks whether the claim is still live right before creating, so a hiring manager who disconnected mid-run gets no new subscription", async () => {
    const port = missing();
    const { result, store } = calendlyRun(port);
    await expect(result).resolves.toMatchObject({ outcome: "reconciled" });
    expect(store.bookingSyncClaimIsLive).toHaveBeenCalledWith(
      connectionId,
      claimToken,
    );
    expect(
      store.bookingSyncClaimIsLive.mock.invocationCallOrder[0]!,
    ).toBeLessThan(
      vi.mocked(port.createSubscription).mock.invocationCallOrder[0]!,
    );
  });

  it("replays what a catch-up read before it failed and degrades the connection, keeping its position", async () => {
    const resumeFrom = "calendly.v1.3.1";
    const port = missing({
      checkSubscription: vi
        .fn()
        .mockResolvedValue({ outcome: "ok", value: "active" }),
      listChanges: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          changes: [booking("a", "2026-11-22T00:00:00Z")],
          nextPageToken: null,
          nextCursor: resumeFrom,
          rateLimit: null,
          skippedCandidates: 2,
          failure: { errorCode: "calendly_unavailable" },
        },
      }),
    });
    const { result, store } = calendlyRun(port);
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calendly_unavailable",
      kept: 1,
      skippedCandidates: 2,
    });
    expect(store.applyMeetingBooking).toHaveBeenCalledTimes(1);
    expect(store.finishBookingSync.mock.calls[0]?.[2]).toEqual({
      outcome: "failed",
      errorCode: "calendly_unavailable",
      revoked: false,
      syncToken: resumeFrom,
    });
  });

  it("revokes for a credential the repair saw refused even when the catch-up also failed", async () => {
    const port = missing({
      checkSubscription: vi
        .fn()
        .mockResolvedValue({ outcome: "unauthorized", status: 401 }),
      listChanges: vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          changes: [],
          nextPageToken: null,
          nextCursor: "calendly.v1.0.0",
          failure: { errorCode: "calendly_unavailable" },
        },
      }),
    });
    const { result } = calendlyRun(port);
    await expect(result).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calendly_credential_rejected",
    });
  });

  describe("a run whose subscription check went unanswered", () => {
    const catchUp = (extra: Readonly<Record<string, unknown>> = {}) =>
      vi.fn().mockResolvedValue({
        outcome: "ok",
        value: {
          changes: [],
          nextPageToken: null,
          nextCursor: "calendly.v1.4.0",
          rateLimit: null,
          skippedCandidates: 0,
          failure: null,
          ...extra,
        },
      });

    it.each([
      [
        "the catch-up stopped on a 429",
        catchUp({ rateLimit: { remaining: 0, resetAt: null } }),
      ],
      ["the Company has no candidate to ask about", catchUp()],
      [
        "every candidate failed with codes that form no streak",
        catchUp({ skippedCandidates: 2 }),
      ],
      [
        "the catch-up waited out a short reset and read bookings",
        catchUp({ rateLimit: { remaining: 40, resetAt: null } }),
      ],
    ] as const)(
      "defers when the check was refused for rate and %s, leaving the connection's health as it was",
      async (_case, listChanges) => {
        const port = missing({
          checkSubscription: rateRefusal(),
          listChanges,
        });
        const { result, store } = calendlyRun(port);
        await expect(result).resolves.toMatchObject({
          outcome: "deferred",
          errorCode: null,
        });
        const kept = "calendly.v1.4.0";
        expect(store.finishBookingSync.mock.calls[0]?.[2]).toEqual({
          outcome: "deferred",
          cursor: "2026-11-20T00:00:00.000Z",
          syncToken: kept,
        });
      },
    );

    it("judges health when the subscription check answered, even with no candidate", async () => {
      const port = missing({
        checkSubscription: vi
          .fn()
          .mockResolvedValue({ outcome: "ok", value: "active" }),
        listChanges: catchUp(),
      });
      const { result } = calendlyRun(port);
      await expect(result).resolves.toMatchObject({ outcome: "reconciled" });
    });

    it("keeps a degrade ahead of the deferral", async () => {
      const port = missing({
        checkSubscription: rateRefusal(),
        listChanges: catchUp({
          failure: { errorCode: "calendly_response_invalid" },
        }),
      });
      const { result } = calendlyRun(port);
      await expect(result).resolves.toMatchObject({
        outcome: "failed",
        errorCode: "calendly_response_invalid",
      });
    });

    it("never defers a provider without a subscription check", async () => {
      const port = missing({ listChanges: catchUp() });
      await expect(run(claim(), port).result).resolves.toMatchObject({
        outcome: "reconciled",
      });
    });
  });

  it("fails without a sync context", async () => {
    const port = missing();
    await expect(
      run(claim({ provider: "calendly" }), port, leaseStore(), {
        provider: { repairsSubscription: true },
      }).result,
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calendly_sync_context_unavailable",
    });
    expect(port.listChanges).not.toHaveBeenCalled();
  });
});
