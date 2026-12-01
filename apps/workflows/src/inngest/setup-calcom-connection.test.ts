// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  CalcomConnectionSettlement,
  CalcomConnectionWorkClaim,
  CalcomConnectionWorkerPort,
} from "@provena/application";
import { FakeCalcomApi, fakeCalcomSecretCipher } from "@provena/testkit";

import { createCalcomRuntime, type CalcomRuntime } from "../lib/calcom";
import {
  createSetupCalcomConnection,
  setupCalcomConnectionSchedule,
} from "./setup-calcom-connection";

const ids = {
  company: "00000000-0000-4000-8000-000000000a01",
  connection: "00000000-0000-4000-8000-000000000a02",
  publicId: "00000000-0000-4000-8000-000000000a03",
  outbox: "00000000-0000-4000-8000-000000000a04",
  correlation: "00000000-0000-4000-8000-000000000a05",
  claim: "00000000-0000-4000-8000-000000000a06",
} as const;
const apiKey = "cal_live_syntheticfixture0001";

class MemoryStore implements CalcomConnectionWorkerPort {
  claimCalcomReconcile = async () => [];
  loadCalcomReconcileClaim = async () => null;
  applyCalcomBooking = async () => ({
    outcome: "dropped" as const,
    bookingId: null,
    candidacyId: null,
  });
  finishCalcomReconcile = async () => "settled" as const;
  readonly settlements: CalcomConnectionSettlement[] = [];
  constructor(private pending: CalcomConnectionWorkClaim[]) {}
  async claimCalcomConnectionWork(connectionId: string | null) {
    const index = this.pending.findIndex(
      (claim) => connectionId === null || claim.connectionId === connectionId,
    );
    if (index < 0) return null;
    return this.pending.splice(index, 1)[0] ?? null;
  }
  async settleCalcomConnectionWork(
    _connectionId: string,
    _claimToken: string,
    settlement: CalcomConnectionSettlement,
  ) {
    this.settlements.push(settlement);
    return "settled" as const;
  }
}

function claim(): CalcomConnectionWorkClaim {
  return {
    connectionId: ids.connection,
    publicId: ids.publicId,
    operation: "setup",
    authKind: "api_key",
    attempt: 1,
    credentialEnvelope: fakeCalcomSecretCipher.encrypt("api_key", apiKey),
    verifierEnvelope: null,
    accessTokenEnvelope: null,
    refreshTokenEnvelope: null,
    accessTokenExpiresAt: null,
    webhookId: null,
  };
}

function rig(
  pending: CalcomConnectionWorkClaim[] = [claim()],
  available = true,
) {
  const store = new MemoryStore(pending);
  const api = new FakeCalcomApi();
  api.addAccount(apiKey, { id: 7, email: "manager@example.test" });
  const runtime: CalcomRuntime = available
    ? {
        available: true,
        dependencies: {
          store,
          api,
          cipher: fakeCalcomSecretCipher,
          webhookUrl: (id) =>
            `https://workflows.example.test/api/webhooks/calcom/${id}`,
          newClaimToken: () => ids.claim,
          newWebhookSecret: () => "synthetic-webhook-secret",
          now: () => new Date("2026-11-25T00:00:00Z"),
        },
        reconcile: null,
      }
    : { available: false, dependencies: null, reconcile: null };
  const fn = createSetupCalcomConnection(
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
      { cron: setupCalcomConnectionSchedule },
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
      connectionId: ids.connection,
      errorCode: null,
    });
    const serialised = JSON.stringify(run.result);
    for (const secret of [apiKey, "synthetic-webhook-secret", "manager@"])
      expect(serialised).not.toContain(secret);
    expect(r.api.webhooksFor(apiKey)).toEqual([
      {
        id: "1",
        subscriberUrl: `https://workflows.example.test/api/webhooks/calcom/${ids.publicId}`,
        secret: "synthetic-webhook-secret",
      },
    ]);
    expect(r.store.settlements[0]).toMatchObject({
      outcome: "connected",
      calcomUserId: 7,
      webhookId: "1",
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
          data: { cron: setupCalcomConnectionSchedule },
        },
      ],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ available: true, outcomes: { connected: 2 } });
  });

  it("claims nothing when cal.com is unavailable in this runtime", async () => {
    const r = rig([claim()], false);
    const run = await r
      .engine()
      .execute({ events: [event()], transformCtx: mockCtx });
    expect(run.result).toEqual({ available: false });
    expect(r.store.settlements).toHaveLength(0);
  });
});

describe("cal.com runtime", () => {
  const store = new MemoryStore([]);
  const key = Buffer.alloc(32, 3).toString("base64");
  it("never builds the real adapter outside a hosted environment", () => {
    for (const appEnv of ["local", "test"] as const)
      expect(
        createCalcomRuntime(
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
    expect(createCalcomRuntime(base, store).available).toBe(false);
    const runtime = createCalcomRuntime(
      { ...base, calcomTokenEncryptionKey: key },
      store,
      vi.fn(),
    );
    expect(runtime.available).toBe(true);
    expect(runtime.dependencies?.webhookUrl(ids.publicId)).toBe(
      `https://workflows.example.test/api/webhooks/calcom/${ids.publicId}`,
    );
  });
});
