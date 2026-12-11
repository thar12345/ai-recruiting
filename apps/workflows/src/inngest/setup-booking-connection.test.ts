// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  BookingConnectionSettlement,
  BookingConnectionWorkClaim,
  BookingConnectionWorkerPort,
  BookingSyncContextStore,
  BookingSyncStore,
  BookingTokenLeaseStore,
} from "@provena/application";
import {
  FakeBookingProviderAdapter,
  createFakeBookingSecretCipher,
} from "@provena/testkit";

import {
  createBookingSyncRuntime,
  type BookingSyncRuntime,
} from "../lib/booking-sync";
import {
  createSetupBookingConnection,
  setupBookingConnectionSchedule,
} from "./setup-booking-connection";

const ids = {
  company: "00000000-0000-4000-8000-000000000a01",
  connection: "00000000-0000-4000-8000-000000000a02",
  publicId: "00000000-0000-4000-8000-000000000a03",
  outbox: "00000000-0000-4000-8000-000000000a04",
  correlation: "00000000-0000-4000-8000-000000000a05",
  claim: "00000000-0000-4000-8000-000000000a06",
} as const;
const apiKey = "cal_live_syntheticfixture0001";

const cipher = createFakeBookingSecretCipher("calcom");

class MemoryStore
  implements
    BookingConnectionWorkerPort,
    BookingSyncStore,
    BookingSyncContextStore,
    BookingTokenLeaseStore
{
  loadBookingSyncContext = async () => null;
  claimBookingSync = async () => [];
  loadBookingSyncClaim = async () => null;
  applyMeetingBooking = async () => ({
    outcome: "dropped" as const,
    bookingId: null,
    candidacyId: null,
  });
  finishBookingSync = async () => "settled" as const;
  replaceBookingSubscription = async () => "claim_lost" as const;
  bookingSyncClaimIsLive = async () => false;
  takeBookingTokenLease = async () => ({ outcome: "unavailable" as const });
  storeBookingTokens = async () => "lease_lost" as const;
  releaseBookingTokenLease = async () => "not_held" as const;
  readonly claimedProviders: string[] = [];
  readonly settlements: BookingConnectionSettlement[] = [];
  constructor(private pending: BookingConnectionWorkClaim[]) {}
  async claimBookingConnectionWork(
    provider: string,
    connectionId: string | null,
  ) {
    this.claimedProviders.push(provider);
    const index = this.pending.findIndex(
      (claim) =>
        claim.provider === provider &&
        (connectionId === null || claim.connectionId === connectionId),
    );
    if (index < 0) return null;
    return this.pending.splice(index, 1)[0] ?? null;
  }
  async settleBookingConnectionWork(
    _connectionId: string,
    _claimToken: string,
    settlement: BookingConnectionSettlement,
  ) {
    this.settlements.push(settlement);
    return "settled" as const;
  }
}

function claim(): BookingConnectionWorkClaim {
  return {
    connectionId: ids.connection,
    publicId: ids.publicId,
    provider: "calcom",
    operation: "setup",
    authKind: "api_key",
    attempt: 1,
    credentialEnvelope: cipher.encrypt("api_key", apiKey),
    verifierEnvelope: null,
    accessTokenEnvelope: null,
    refreshTokenEnvelope: null,
    accessTokenExpiresAt: null,
    subscriptionId: null,
    subscriptionCreator: null,
    subscriptionResourceId: null,
  };
}

function rig(
  pending: BookingConnectionWorkClaim[] = [claim()],
  available = true,
) {
  const store = new MemoryStore(pending);
  const api = new FakeBookingProviderAdapter("calcom");
  api.addAccount(apiKey, { id: "7", email: "manager@example.test" });
  const runtime: BookingSyncRuntime = available
    ? {
        available: true,
        connectionWork: {
          store,
          providers: {
            calcom: {
              adapter: api,
              cipher,
              webhookUrl: (id) =>
                `https://workflows.example.test/api/webhooks/calcom/${id}`,
              needsCandidateEmails: false,
              catchUp: true,
              repairsSubscription: false,
            },
          },
          newClaimToken: () => ids.claim,
          newLeaseToken: () => ids.claim,
          newWebhookSecret: () => "synthetic-webhook-secret",
          now: () => new Date("2026-11-25T00:00:00Z"),
        },
        sync: null,
      }
    : { available: false, connectionWork: null, sync: null };
  const fn = createSetupBookingConnection(
    new Inngest({ id: "setup-calcom-connection-test", isDev: true }),
    runtime,
  );
  return {
    store,
    api,
    fn,
    engine: () => new InngestTestEngine({ function: fn }),
  };
}

function event(data: Record<string, unknown> = {}) {
  return {
    name: "provena/calcom.connection.setup.requested.v1",
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.connection,
      roleId: null,
      schemaVersion: 1,
      ...data,
    },
  } as const;
}

describe("setup-calcom-connection-v1", () => {
  it("declares the id, retries, concurrency and both triggers", () => {
    const options = (
      rig().fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { event?: string; cron?: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("setup-calcom-connection-v1");
    expect(options.retries).toBe(2);
    expect(options.concurrency).toEqual([
      { limit: 4 },
      { key: "event.data.recordId", limit: 1 },
    ]);
    expect(options.triggers).toEqual([
      expect.objectContaining({
        event: "provena/calcom.connection.setup.requested.v1",
      }),
      { cron: setupBookingConnectionSchedule },
    ]);
  });

  it("connects through the fake cal.com and returns no secret", async () => {
    const r = rig();
    const run = await r
      .engine()
      .execute({ events: [event()], transformCtx: mockCtx });
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({
      outcome: "connected",
      provider: "calcom",
      connectionId: ids.connection,
      errorCode: null,
    });
    expect(r.store.claimedProviders).toEqual(["calcom"]);
    const serialised = JSON.stringify(run.result);
    for (const secret of [apiKey, "synthetic-webhook-secret", "manager@"])
      expect(serialised).not.toContain(secret);
    expect(r.api.subscriptionsFor(apiKey)).toEqual([
      {
        id: "1",
        callbackUrl: `https://workflows.example.test/api/webhooks/calcom/${ids.publicId}`,
        secret: "synthetic-webhook-secret",
      },
    ]);
    expect(r.store.settlements[0]).toMatchObject({
      outcome: "connected",
      providerUserId: "7",
      subscriptionId: "1",
    });
  });

  it("refuses a revoked key and records only the code", async () => {
    const r = rig();
    r.api.revoke(apiKey);
    const run = await r
      .engine()
      .execute({ events: [event()], transformCtx: mockCtx });
    expect(run.result).toEqual({
      outcome: "failed",
      provider: "calcom",
      connectionId: ids.connection,
      errorCode: "calcom_credential_rejected_profile_401",
    });
  });

  it("drops an event that does not match its contract", async () => {
    const r = rig();
    const run = await r.engine().execute({
      events: [event({ hiringManagerEmail: "x@example.test" })],
      transformCtx: mockCtx,
    });
    expect(run.error).toBeDefined();
    expect(r.api.calls).toHaveLength(0);
  });

  it("sweeps due work on the cron until nothing is left", async () => {
    const second = { ...claim(), connectionId: ids.publicId };
    const r = rig([claim(), second]);
    const run = await r.engine().execute({
      events: [
        {
          name: "inngest/scheduled.timer",
          data: { cron: setupBookingConnectionSchedule },
        },
      ],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ available: true, outcomes: { connected: 2 } });
  });

  it("claims nothing when no provider is reachable in this runtime", async () => {
    const r = rig([claim()], false);
    const run = await r
      .engine()
      .execute({ events: [event()], transformCtx: mockCtx });
    expect(run.result).toEqual({ available: false });
    expect(r.store.settlements).toHaveLength(0);
  });
});

describe("booking sync runtime", () => {
  const store = new MemoryStore([]);
  const key = Buffer.alloc(32, 3).toString("base64");
  it("never builds the real adapter outside a hosted environment", () => {
    for (const appEnv of ["local", "test"] as const)
      expect(
        createBookingSyncRuntime(
          {
            appEnv,
            appOrigin: "http://127.0.0.1:3000",
            workflowsOrigin: "http://127.0.0.1:3001",
            calcomTokenEncryptionKey: key,
          },
          store,
        ).available,
      ).toBe(false);
  });

  it("needs the key and the workflows origin in a hosted environment", () => {
    const base = {
      appEnv: "staging" as const,
      appOrigin: "https://app.example.test",
      workflowsOrigin: "https://workflows.example.test",
    };
    expect(createBookingSyncRuntime(base, store).available).toBe(false);
    const runtime = createBookingSyncRuntime(
      { ...base, calcomTokenEncryptionKey: key },
      store,
      vi.fn(),
    );
    expect(runtime.available).toBe(true);
    const calcom = runtime.connectionWork?.providers.calcom;
    expect(calcom?.webhookUrl(ids.publicId)).toBe(
      `https://workflows.example.test/api/webhooks/calcom/${ids.publicId}`,
    );
    expect(calcom?.cipher.provider).toBe("calcom");
    expect(Object.keys(runtime.connectionWork?.providers ?? {})).toEqual([
      "calcom",
    ]);
    expect(runtime.sync?.providers).toBe(runtime.connectionWork?.providers);
  });

  it("reaches Calendly only with its key and OAuth client pair", () => {
    const base = {
      appEnv: "production" as const,
      appOrigin: "https://app.example.test",
      workflowsOrigin: "https://workflows.example.test/inngest",
    };
    const calendlyOAuth = {
      clientId: "synthetic-client-id",
      clientSecret: "synthetic-client-secret",
    };
    expect(
      createBookingSyncRuntime(
        { ...base, calendlyTokenEncryptionKey: key },
        store,
        vi.fn(),
      ).available,
    ).toBe(false);
    expect(
      createBookingSyncRuntime({ ...base, calendlyOAuth }, store, vi.fn())
        .available,
    ).toBe(false);
    const runtime = createBookingSyncRuntime(
      {
        ...base,
        calcomTokenEncryptionKey: key,
        calendlyTokenEncryptionKey: Buffer.alloc(32, 4).toString("base64"),
        calendlyOAuth,
      },
      store,
      vi.fn(),
    );
    expect(Object.keys(runtime.connectionWork?.providers ?? {})).toEqual([
      "calcom",
      "calendly",
    ]);
    const calendly = runtime.connectionWork?.providers.calendly;
    expect(calendly?.adapter.provider).toBe("calendly");
    expect(calendly?.cipher.provider).toBe("calendly");
    expect(calendly?.needsCandidateEmails).toBe(true);
    expect(runtime.connectionWork?.providers.calcom?.needsCandidateEmails).toBe(
      false,
    );
    expect(calendly?.repairsSubscription).toBe(true);
    expect(runtime.connectionWork?.providers.calcom?.repairsSubscription).toBe(
      false,
    );
    expect(calendly?.webhookUrl(ids.publicId)).toBe(
      `https://workflows.example.test/api/webhooks/calendly/${ids.publicId}`,
    );
    expect(runtime.sync?.providers).toBe(runtime.connectionWork?.providers);
    expect(runtime.sync?.context).toBe(store);
  });
});
