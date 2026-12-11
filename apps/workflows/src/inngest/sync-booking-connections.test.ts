// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  BookingSubscriptionReplacement,
  BookingSyncClaim,
  BookingSyncResult,
} from "@provena/application";
import { createCalendlyBookingAdapter } from "@provena/integrations/calendly/execution";
import {
  FakeBookingProviderAdapter,
  FakeCalendlyApi,
  createFakeBookingSecretCipher,
} from "@provena/testkit";

import type { BookingSyncRuntime } from "../lib/booking-sync";
import {
  createSyncBookingConnections,
  syncBookingConnectionsPerProvider,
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
    replaceBookingSubscription: vi.fn(),
    bookingSyncClaimIsLive: vi.fn(),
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
          repairsSubscription: false,
        },
      },
      context: null,
      newCorrelationId: () => "00000000-0000-4000-8000-000000000d02",
      newLeaseToken: () => "00000000-0000-4000-8000-000000000d03",
      newWebhookSecret: () => "synthetic-webhook-secret",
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
      subscriptionsRepaired: 0,
      subscriptionCleanupsFailed: 0,
      skippedCandidates: 0,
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

  it("claims each provider with its own limit, so cal.com cannot starve Calendly", async () => {
    const claimFor = (index: number, provider: "calcom" | "calendly") => ({
      connectionId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      provider,
      authKind: "api_key" as const,
      accessTokenEnvelope: cipher.encrypt("access_token", apiKey),
      refreshTokenEnvelope: null,
      accessTokenExpiresAt: null,
      cursor: "2026-11-24T00:00:00.000Z",
      syncToken: null,
    });
    const r = rig();
    r.store.claimBookingSync.mockImplementation(
      async (provider: string, _token: string, limit: number) =>
        provider === "calcom"
          ? Array.from({ length: limit }, (_, index) =>
              claimFor(index + 1, "calcom"),
            )
          : [claimFor(99, "calendly")],
    );
    r.store.loadBookingSyncClaim.mockResolvedValue(null);
    const runtime: BookingSyncRuntime = {
      available: true,
      connectionWork: null,
      sync: {
        ...r.runtime.sync!,
        providers: {
          calcom: r.runtime.sync!.providers.calcom!,
          calendly: {
            ...r.runtime.sync!.providers.calcom!,
            adapter: new FakeBookingProviderAdapter("calendly"),
          },
        },
      },
    };
    const fn = createSyncBookingConnections(
      new Inngest({ id: "t", isDev: true }),
      runtime,
      { redactDismissedMeetingBookings: vi.fn().mockResolvedValue(0) },
    );
    const run = await new InngestTestEngine({ function: fn }).execute({
      events: [timer],
      transformCtx: mockCtx,
    });
    expect(r.store.claimBookingSync.mock.calls.map((call) => call[0])).toEqual([
      "calcom",
      "calendly",
    ]);
    for (const call of r.store.claimBookingSync.mock.calls)
      expect(call[2]).toBe(syncBookingConnectionsPerProvider);
    expect(run.result).toMatchObject({
      connections: syncBookingConnectionsPerProvider + 1,
      outcomes: { claim_lost: syncBookingConnectionsPerProvider + 1 },
    });
    expect(r.store.loadBookingSyncClaim).toHaveBeenCalledWith(
      claimFor(99, "calendly").connectionId,
      expect.any(String),
    );
  });
});

const calendlyConnection = "00000000-0000-4000-8000-000000000e01";
const calendlyPublicId = "00000000-0000-4000-8000-000000000e02";
const calendlyCallback = `https://workflows.example.test/api/webhooks/calendly/${calendlyPublicId}`;
const calendlyCipher = createFakeBookingSecretCipher("calendly");

/**
 * One live Calendly connection driven hour by hour through the real adapter
 * and client against FakeCalendlyApi. The store keeps the connection's state
 * the way the database doors do: the sync token is replaced only by a non-null
 * position, and a failure marks the connection degraded or revoked.
 */
async function calendlyRig(
  candidates: number,
  options: Readonly<{
    /** Calendly answers every events query for this address with `status`. */
    failing?: Readonly<{ email: string; status: number }>;
  }> = {},
) {
  let now = new Date("2026-12-10T12:00:00.000Z");
  const fake = new FakeCalendlyApi({
    clientId: "synthetic-client-id",
    clientSecret: "synthetic-client-secret",
    now: () => now,
  });
  const sleeps: number[] = [];
  // Calendly failing every events query for one address: a 400 as for an
  // address it will not filter on, or a 5xx as for one that keeps timing out.
  let catchUpEvents: typeof fetch | null = null;
  const fetchApi: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (
      url.pathname === "/scheduled_events" &&
      url.searchParams.has("invitee_email") &&
      catchUpEvents !== null
    )
      return catchUpEvents(input, init);
    if (
      url.pathname === "/scheduled_events" &&
      options.failing !== undefined &&
      url.searchParams.get("invitee_email") === options.failing.email
    )
      return new Response(JSON.stringify({ title: "Failed" }), {
        status: options.failing.status,
        headers: { "content-type": "application/json" },
      });
    return fake.fetch(input, init);
  };
  const adapter = createCalendlyBookingAdapter({
    fetchApi,
    oauth: {
      clientId: "synthetic-client-id",
      clientSecret: "synthetic-client-secret",
      redirectUri: "https://app.example.test/connect/calendly/callback",
    },
    now: () => now,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      now = new Date(now.getTime() + milliseconds);
    },
  });
  const user = fake.addUser({ email: "host@example.test" });
  const { accessToken } = fake.issueTokens(user);
  const emails = Array.from(
    { length: candidates },
    (_, index) => `candidate-${String(index).padStart(2, "0")}@example.test`,
  );
  const invitees = emails.map((email, index) => {
    const start = new Date(
      Date.parse("2026-12-11T09:00:00.000Z") + index * 3_600_000,
    );
    const event = fake.addEvent(user, {
      startTime: start.toISOString(),
      endTime: new Date(start.getTime() + 1_800_000).toISOString(),
    });
    return fake.addInvitee(event, { email });
  });
  const profile = await adapter.readProfile(accessToken);
  if (profile.outcome !== "ok") throw new Error("profile");
  const created = await adapter.createSubscription(accessToken, {
    authKind: "oauth",
    callbackUrl: calendlyCallback,
    secret: "first-secret",
    profile: profile.value,
  });
  if (created.outcome !== "ok") throw new Error("subscription");
  fake.requests.length = 0;
  const state = {
    status: "connected" as "connected" | "degraded" | "revoked",
    errorCode: null as string | null,
    syncToken: null as string | null,
    subscriptionId: created.value.id,
    subscriptionCreator: created.value.creator,
    secretEnvelope: calendlyCipher.encrypt("webhook_secret", "first-secret"),
  };
  const applied: string[] = [];
  const claim = (): BookingSyncClaim => ({
    connectionId: calendlyConnection,
    provider: "calendly",
    authKind: "oauth",
    accessTokenEnvelope: calendlyCipher.encrypt("access_token", accessToken),
    refreshTokenEnvelope: calendlyCipher.encrypt("refresh_token", "unused"),
    accessTokenExpiresAt: "2027-01-01T00:00:00.000Z",
    cursor: "2026-12-03T12:00:00.000Z",
    syncToken: state.syncToken,
  });
  const store = {
    claimBookingSync: vi.fn(async (provider: string) =>
      provider === "calendly" && state.status !== "revoked" ? [claim()] : [],
    ),
    loadBookingSyncClaim: vi.fn(async () => claim()),
    applyMeetingBooking: vi.fn(async (_id: string, change: { uid: string }) => {
      applied.push(change.uid);
      return {
        outcome: "matched" as const,
        bookingId: null,
        candidacyId: null,
      };
    }),
    finishBookingSync: vi.fn(
      async (_id: string, _token: string, result: BookingSyncResult) => {
        if (result.outcome === "reconciled") {
          state.syncToken = result.syncToken ?? state.syncToken;
          state.status = "connected";
          state.errorCode = null;
        } else if (result.outcome === "deferred") {
          state.syncToken = result.syncToken ?? state.syncToken;
        } else {
          state.syncToken = result.syncToken ?? state.syncToken;
          state.status = result.revoked ? "revoked" : "degraded";
          state.errorCode = result.errorCode;
        }
        return "settled" as const;
      },
    ),
    replaceBookingSubscription: vi.fn(
      async (
        _id: string,
        _token: string,
        replacement: BookingSubscriptionReplacement,
      ) => {
        state.subscriptionId = replacement.subscriptionId;
        state.subscriptionCreator = replacement.subscriptionCreator;
        state.secretEnvelope = replacement.webhookSecretEnvelope;
        return "replaced" as const;
      },
    ),
    bookingSyncClaimIsLive: vi.fn(async () => state.status !== "revoked"),
    loadBookingSyncContext: vi.fn(async () => ({
      providerUserId: user,
      connectionPublicId: calendlyPublicId,
      subscriptionId: state.subscriptionId,
      subscriptionCreator: state.subscriptionCreator,
      candidateEmails: emails,
    })),
    takeBookingTokenLease: vi.fn(),
    storeBookingTokens: vi.fn(),
    releaseBookingTokenLease: vi.fn(),
  };
  let secrets = 0;
  const runtime: BookingSyncRuntime = {
    available: true,
    connectionWork: null,
    sync: {
      store,
      providers: {
        calendly: {
          adapter,
          cipher: calendlyCipher,
          webhookUrl: (id) =>
            `https://workflows.example.test/api/webhooks/calendly/${id}`,
          needsCandidateEmails: true,
          catchUp: true,
          repairsSubscription: true,
        },
      },
      context: store,
      newCorrelationId: () => "00000000-0000-4000-8000-000000000e03",
      newLeaseToken: () => "00000000-0000-4000-8000-000000000e04",
      newWebhookSecret: () => `repaired-secret-${(secrets += 1)}`,
      now: () => now,
    },
  };
  const fn = createSyncBookingConnections(
    new Inngest({ id: "t", isDev: true }),
    runtime,
    { redactDismissedMeetingBookings: vi.fn().mockResolvedValue(0) },
  );
  /** One hourly run, an hour after the last. */
  const hour = async () => {
    now = new Date(now.getTime() + 3_600_000);
    const run = await new InngestTestEngine({ function: fn }).execute({
      events: [timer],
      transformCtx: mockCtx,
    });
    return run.result as Record<string, unknown>;
  };
  const requests = (endpoint: string) =>
    fake.requests.filter((request) => request.endpoint === endpoint);
  return {
    /** Answers every catch-up events query with `broken` from now on. */
    breakEventsWith: (broken: typeof fetch) => {
      catchUpEvents = broken;
    },
    fake,
    user,
    state,
    applied,
    /** The distinct bookings replayed so far: a run that wraps past the end
     * of the list can replay a booking an earlier run already did. */
    appliedSet: () => new Set(applied),
    invitees,
    sleeps,
    store,
    hour,
    requests,
  };
}

describe("reconcile-calcom-bookings-v1 with Calendly", () => {
  it("never stalls a cycle on a candidate Calendly will not list, and keeps the connection healthy", async () => {
    const unlistable = "candidate-03@example.test";
    const r = await calendlyRig(30, {
      failing: { email: unlistable, status: 400 },
    });
    const resumeAt = "calendly.v1.20.0";
    const wrappedTo = "calendly.v1.10.0";

    const first = await r.hour();
    expect(first).toMatchObject({ outcomes: { reconciled: 1 } });
    expect(r.state.status).toBe("connected");
    expect(r.state.syncToken).toBe(resumeAt);
    expect(r.applied).toEqual([
      ...r.invitees.slice(0, 3),
      ...r.invitees.slice(4, 20),
    ]);

    // The next run reads to the end, wraps and skips the bad candidate again,
    // still healthy.
    const second = await r.hour();
    expect(second).toMatchObject({
      outcomes: { reconciled: 1 },
      skippedCandidates: 1,
    });
    expect(r.state).toMatchObject({ status: "connected", errorCode: null });
    expect(r.appliedSet()).toEqual(
      new Set([...r.invitees.slice(0, 3), ...r.invitees.slice(4)]),
    );
    expect(r.state.syncToken).toBe(wrappedTo);
  });

  it("keeps the connection healthy every hour when one candidate keeps answering 503", async () => {
    const r = await calendlyRig(30, {
      failing: { email: "candidate-05@example.test", status: 503 },
    });

    const first = await r.hour();
    expect(first).toMatchObject({
      outcomes: { reconciled: 1 },
      skippedCandidates: 1,
    });
    expect(r.state).toMatchObject({ status: "connected", errorCode: null });
    expect(r.applied).toEqual([
      ...r.invitees.slice(0, 5),
      ...r.invitees.slice(6, 20),
    ]);
    const stoppedAt = "calendly.v1.20.0";
    expect(r.state.syncToken).toBe(stoppedAt);

    const second = await r.hour();
    expect(second).toMatchObject({
      outcomes: { reconciled: 1 },
      skippedCandidates: 1,
    });
    expect(r.state.status).toBe("connected");
    expect(r.appliedSet()).toEqual(
      new Set([...r.invitees.slice(0, 5), ...r.invitees.slice(6)]),
    );
  });

  it("keeps the connection healthy when the first candidate times out every hour, reading the others", async () => {
    const r = await calendlyRig(3, {
      failing: { email: "candidate-00@example.test", status: 503 },
    });

    for (let hour = 0; hour < 2; hour += 1) {
      const result = await r.hour();
      expect(result).toMatchObject({
        outcomes: { reconciled: 1 },
        skippedCandidates: 1,
      });
      expect(r.state.status).toBe("connected");
      expect(r.state.syncToken).toBe("calendly.v1.0.0");
    }
    expect(r.appliedSet()).toEqual(new Set(r.invitees.slice(1)));
  });

  it("degrades the connection through the streak in an outage where every request answers 503", async () => {
    const r = await calendlyRig(5);
    r.breakEventsWith(
      async () =>
        new Response(JSON.stringify({ title: "Unavailable" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
    );

    const result = await r.hour();
    expect(result).toMatchObject({
      outcomes: { failed: 1 },
      skippedCandidates: 3,
    });
    expect(r.state).toMatchObject({
      status: "degraded",
      errorCode: "calendly_unavailable",
    });
    expect(r.applied).toEqual([]);
  });

  it("marks the connection degraded, not healthy, when every candidate fails alike", async () => {
    const r = await calendlyRig(5);
    const broken: typeof r.fake.fetch = async () =>
      new Response("not json", { status: 200 });
    r.breakEventsWith(broken);

    const result = await r.hour();
    expect(result).toMatchObject({
      outcomes: { failed: 1 },
      skippedCandidates: 3,
    });
    const pastStreak = "calendly.v1.3.0";
    expect(r.state).toMatchObject({
      status: "degraded",
      errorCode: "calendly_response_invalid",
    });
    expect(r.state.syncToken).toBe(pastStreak);

    // The next run wraps past the end of the list, so its streak still sees
    // three candidates: the connection stays degraded rather than turning
    // healthy for an hour.
    const second = await r.hour();
    expect(second).toMatchObject({
      outcomes: { failed: 1 },
      skippedCandidates: 3,
    });
    expect(r.state.status).toBe("degraded");
    expect(r.state.syncToken).toBe("calendly.v1.1.0");
    expect(r.applied).toEqual([]);
  });

  it("completes a Company with many candidates over several runs, resuming from the stored position", async () => {
    const r = await calendlyRig(30);

    const first = await r.hour();
    expect(first).toEqual({
      available: true,
      connections: 1,
      outcomes: { reconciled: 1 },
      subscriptionsRepaired: 0,
      subscriptionCleanupsFailed: 0,
      skippedCandidates: 0,
      redacted: 0,
    });
    // The subscription check counts toward the run's 40 requests.
    expect(r.state.syncToken).toBe("calendly.v1.19.0");
    expect(r.applied).toEqual(r.invitees.slice(0, 19));
    expect(
      r.requests("scheduled_events").length +
        r.requests("event_invitees").length,
    ).toBe(39);

    await r.hour();
    expect(r.state.syncToken).toBe("calendly.v1.8.0");
    expect(r.appliedSet()).toEqual(new Set(r.invitees));

    await r.hour();
    expect(r.state.syncToken).toBe("calendly.v1.27.0");
    expect(r.state.status).toBe("connected");
    expect(JSON.stringify(first)).not.toContain("example.test");
    for (const request of r.requests("scheduled_events"))
      expect(request.query.user).toBe(r.user);
  });

  it("stops at Calendly's reported reserve and resumes there next hour", async () => {
    const r = await calendlyRig(12);
    r.fake.setRateLimit({ limit: 20, windowSeconds: 60 });

    await r.hour();
    expect(r.state.status).toBe("connected");
    expect(r.applied).toHaveLength(7);
    expect(r.state.syncToken).toBe("calendly.v1.7.0");
    expect(r.sleeps).toEqual([]);

    await r.hour();
    expect(r.appliedSet()).toEqual(new Set(r.invitees));
    expect(r.state.syncToken).toBe("calendly.v1.2.0");
  });

  it("keeps the position and the connection healthy on a 429 with a distant reset", async () => {
    const r = await calendlyRig(3);
    await r.hour();
    expect(r.state.syncToken).toBe("calendly.v1.0.0");
    r.fake.requests.length = 0;
    r.applied.length = 0;
    r.fake.rateLimitNext("scheduled_events", 120);

    const result = await r.hour();
    expect(result).toMatchObject({ outcomes: { reconciled: 1 } });
    expect(r.state).toMatchObject({
      status: "connected",
      syncToken: "calendly.v1.0.0",
    });
    expect(r.applied).toEqual([]);
    expect(r.sleeps).toEqual([]);
    expect(r.requests("webhook_subscription_get")).toHaveLength(1);
  });

  it("leaves a connection degraded for a dead subscription degraded through an hour Calendly refuses for rate", async () => {
    const r = await calendlyRig(3);
    const stored = "calendly.v1.1.0";
    r.state.status = "degraded";
    r.state.errorCode = "calendly_subscription_missing";
    r.state.syncToken = stored;
    r.fake.rateLimitNext("webhook_subscription_get", 120);
    r.fake.rateLimitNext("scheduled_events", 120);

    const result = await r.hour();
    expect(result).toMatchObject({ outcomes: { deferred: 1 } });
    expect(r.state).toMatchObject({
      status: "degraded",
      errorCode: "calendly_subscription_missing",
    });
    expect(r.state.syncToken).toBe(stored);
    expect(r.applied).toEqual([]);
    expect(r.sleeps).toEqual([]);

    // The next hour Calendly answers, and the run judges health again.
    await r.hour();
    expect(r.state.status).toBe("connected");
  });

  it("keeps a degraded connection degraded when its check is refused for rate, even though the catch-up reads bookings", async () => {
    const r = await calendlyRig(3);
    r.state.status = "degraded";
    r.state.errorCode = "calendly_subscription_missing";
    r.fake.rateLimitNext("webhook_subscription_get", 120);
    r.fake.rateLimitNext("scheduled_events", 10);

    const result = await r.hour();
    expect(result).toMatchObject({ outcomes: { deferred: 1 } });
    expect(r.sleeps).toEqual([10_000]);
    expect(r.applied).toEqual(r.invitees);
    expect(r.state).toMatchObject({
      status: "degraded",
      errorCode: "calendly_subscription_missing",
      // A full cycle was read, so the position is stored at the start.
      syncToken: "calendly.v1.0.0",
    });
  });

  it.each([
    ["refused for rate", "deferred", "degraded"],
    ["answered", "reconciled", "connected"],
  ] as const)(
    "with no candidate to ask about and the subscription check %s, settles %s",
    async (check, outcome, status) => {
      const r = await calendlyRig(0);
      r.state.status = "degraded";
      r.state.errorCode = "calendly_subscription_missing";
      if (check === "refused for rate")
        r.fake.rateLimitNext("webhook_subscription_get", 120);

      const result = await r.hour();
      expect(result).toMatchObject({ outcomes: { [outcome]: 1 } });
      expect(r.state.status).toBe(status);
      expect(r.requests("scheduled_events")).toEqual([]);
    },
  );

  it("waits once for a short reset and carries on", async () => {
    const r = await calendlyRig(3);
    r.fake.rateLimitNext("scheduled_events", 10);

    await r.hour();
    expect(r.sleeps).toEqual([10_000]);
    expect(r.applied).toEqual(r.invitees);
    expect(r.state).toMatchObject({
      status: "connected",
      syncToken: "calendly.v1.0.0",
    });
  });

  it("re-creates a subscription Calendly disabled, with a new secret it stores", async () => {
    const r = await calendlyRig(1);
    const old = r.state.subscriptionId;
    r.fake.setSubscriptionState(old, "disabled");

    const result = await r.hour();
    expect(result).toMatchObject({
      outcomes: { reconciled: 1 },
      subscriptionsRepaired: 1,
    });
    expect(r.state.subscriptionId).not.toBe(old);
    const live = r.fake.subscriptions();
    expect(
      live.map((item) => [item.uri, item.state, item.callbackUrl]),
    ).toEqual([[r.state.subscriptionId, "active", calendlyCallback]]);
    expect(r.fake.signingKeyFor(r.state.subscriptionId)).toBe(
      calendlyCipher.decrypt("webhook_secret", r.state.secretEnvelope),
    );
    expect(r.state.subscriptionCreator).toBe(r.user);
    expect(r.applied).toHaveLength(1);

    r.fake.requests.length = 0;
    await r.hour();
    expect(r.requests("webhook_subscription_create")).toEqual([]);
  });

  it("re-creates a subscription Calendly no longer has", async () => {
    const r = await calendlyRig(1);
    const old = r.state.subscriptionId;
    r.fake.failNext("webhook_subscription_get", 404);

    await r.hour();
    expect(r.state.subscriptionId).not.toBe(old);
    expect(r.fake.subscriptions().map((item) => item.uri)).toEqual([
      r.state.subscriptionId,
    ]);
    expect(r.state.status).toBe("connected");
  });

  it("clears and retries once when the re-create answers 409", async () => {
    const r = await calendlyRig(1);
    r.fake.setSubscriptionState(r.state.subscriptionId, "disabled");
    r.fake.failNext("webhook_subscription_create", 409);

    await r.hour();
    expect(
      r.requests("webhook_subscription_create").map((item) => item.status),
    ).toEqual([409, 201]);
    expect(r.fake.subscriptions().map((item) => item.uri)).toEqual([
      r.state.subscriptionId,
    ]);
    expect(r.state.status).toBe("connected");
  });

  it("revokes the connection when Calendly refuses its token", async () => {
    const r = await calendlyRig(2);
    r.fake.revokeUser(r.user);

    const result = await r.hour();
    expect(result).toMatchObject({ outcomes: { failed: 1 } });
    expect(r.state).toMatchObject({
      status: "revoked",
      errorCode: "calendly_credential_rejected",
    });
  });

  it("degrades the connection when the re-create fails, and the catch-up still moves on", async () => {
    const r = await calendlyRig(30);
    r.fake.setSubscriptionState(r.state.subscriptionId, "disabled");
    r.fake.failNext("webhook_subscription_create", 500);

    await r.hour();
    expect(r.state.status).toBe("degraded");
    expect(r.state.errorCode).not.toBeNull();
    // The check, the profile read and the create count toward the cap.
    expect(r.state.syncToken).toBe("calendly.v1.16.0");
    expect(r.store.replaceBookingSubscription).not.toHaveBeenCalled();

    await r.hour();
    expect(r.appliedSet()).toEqual(new Set(r.invitees));
    expect(r.state.status).toBe("connected");
    expect(r.state.syncToken).toBe("calendly.v1.2.0");
  });

  it("re-creates a disabled subscription in the first run of a Free-plan cycle whose catch-up then spends the rest of the minute", async () => {
    const r = await calendlyRig(30);
    const disabled = r.state.subscriptionId;
    r.fake.setSubscriptionState(disabled, "disabled");
    r.fake.setRateLimit({ limit: 50, windowSeconds: 60 });

    const first = await r.hour();
    expect(first).toMatchObject({
      outcomes: { reconciled: 1 },
      subscriptionsRepaired: 1,
    });
    expect(r.state.subscriptionId).not.toBe(disabled);
    expect(r.fake.subscriptions().map((item) => item.state)).toEqual([
      "active",
    ]);
    // The repair's five requests come first, then the catch-up, whose cap
    // counts the repair as eight, partway through the candidates.
    const createdAt = r.fake.requests.findIndex(
      (request) => request.endpoint === "webhook_subscription_create",
    );
    const firstEvents = r.fake.requests.findIndex(
      (request) =>
        request.endpoint === "scheduled_events" &&
        request.query.invitee_email !== undefined,
    );
    expect(createdAt).toBeLessThan(firstEvents);
    expect(r.fake.requests).toHaveLength(37);
    const resumeFrom = "calendly.v1.16.0";
    expect(r.state.syncToken).toBe(resumeFrom);
    expect(r.applied).toHaveLength(16);

    const second = await r.hour();
    expect(second).toMatchObject({ subscriptionsRepaired: 0 });
    expect(r.appliedSet()).toEqual(new Set(r.invitees));
    expect(r.state.status).toBe("connected");
  });
});
