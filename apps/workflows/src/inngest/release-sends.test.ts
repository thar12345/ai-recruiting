// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import type {
  SendingCampaignPort,
  SendingReleaseEffectAdmissionPort,
  SendingReleaseStore,
} from "@provena/application";

import { createReleaseSends } from "./release-sends";

vi.mock("server-only", () => ({}));

function inngest() {
  const created: {
    config: Record<string, unknown>;
    handler: unknown;
  }[] = [];
  return {
    created,
    client: {
      createFunction: (config: Record<string, unknown>, handler: unknown) => {
        created.push({ config, handler });
        return { config, handler };
      },
    } as never,
  };
}

const store = {} as SendingReleaseStore;
const admittedRelease: SendingReleaseEffectAdmissionPort = {
  admit: vi.fn(async () => ({
    outcome: "admitted" as const,
    admissionId: "admission-one",
  })),
};

type Handler = (input: Readonly<{ step: Step }>) => Promise<unknown>;
type Step = Readonly<{
  run: <T>(name: string, operation: () => Promise<T> | T) => Promise<T>;
}>;

function handler(created: readonly { handler: unknown }[]): Handler {
  return created[0]?.handler as Handler;
}

function checkpointingStep(): Step {
  const completed = new Map<string, unknown>();
  return {
    run: async <T>(name: string, operation: () => Promise<T> | T) => {
      if (completed.has(name)) return completed.get(name) as T;
      const value = await operation();
      completed.set(name, value);
      return value;
    },
  };
}

describe("createReleaseSends", () => {
  it("registers one cron trigger inside the weekday sending window", () => {
    const { client, created } = inngest();

    createReleaseSends(client, store, null);

    const config = created[0]?.config ?? {};
    expect(config.id).toBe("release-sends-v1");
    // The stored window is the authority; this only decides when it wakes.
    expect(config.triggers).toEqual([
      { cron: "TZ=America/Chicago */30 8-15 * * 1-5" },
    ]);
  });

  it("takes one concurrent run per environment and three retries", () => {
    const { client, created } = inngest();

    createReleaseSends(client, store, null);

    // Neither is what makes the push safe — the ordered lane and the fenced
    // effect are — but a second concurrent run would double the load on both.
    expect(created[0]?.config.concurrency).toBe(1);
    expect(created[0]?.config.retries).toBe(3);
  });

  it("registers with no provider at all rather than refusing to register", () => {
    const { client, created } = inngest();

    // Without a key the worker still registers and still recovers; it just
    // adds nothing. A worker that failed to register would also stop
    // recovering, which is the opposite of what an outage needs.
    expect(() => createReleaseSends(client, store, null)).not.toThrow();
    expect(created).toHaveLength(1);
  });

  it("reruns an interrupted release step without reminting its checkpoint", async () => {
    const { client, created } = inngest();
    let scans = 0;
    const correlationId = vi.fn(() => "correlation-stable");
    const restartableStore = {
      listOpenReleaseBatches: vi.fn(async () => {
        scans += 1;
        if (scans === 1) throw new Error("synthetic_database_interruption");
        return [];
      }),
    } as unknown as SendingReleaseStore;
    createReleaseSends(client, restartableStore, null, {
      correlationId,
      now: () => new Date("2026-09-14T15:00:00Z"),
    });
    const step = checkpointingStep();

    await expect(handler(created)({ step })).rejects.toThrow(
      "release_sends_failed",
    );
    await expect(handler(created)({ step })).resolves.toMatchObject({
      batchesRecovered: 0,
      batchesReleased: 0,
      cancellationsOwed: 0,
    });

    expect(restartableStore.listOpenReleaseBatches).toHaveBeenCalledTimes(2);
    expect(correlationId).toHaveBeenCalledTimes(1);
  });

  it("asks Inngest to retry a rate-limited provider refusal after the lease", async () => {
    const { client, created } = inngest();
    const releaseStore = {
      listOpenReleaseBatches: vi.fn(async () => [
        {
          batchId: "batch-one",
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          state: "prepared",
          unsettledCount: 1,
        },
      ]),
      loadReleaseBatch: vi.fn(async () => ({
        batchId: "batch-one",
        providerCampaignId: "provider-campaign-one",
        providerCampaignExternalId: "external-campaign-one",
        providerConnectionId: "connection-one",
        sendingInboxId: "mailbox-one",
        ledgerDay: "2026-09-14",
        state: "prepared",
        desiredGeneration: 1,
        requestHash: "frozen-request-hash",
        members: [
          {
            sequenceEnrollmentId: "enrollment-one",
            campaignMembershipId: "membership-one",
            normalizedEmail: "sample@example.test",
            frozenFirstName: "Sample",
            frozenLastName: null,
            outcome: "not_observed",
          },
        ],
      })),
      enqueueLeadsAddControl: vi.fn(async () => ({
        outcome: "enqueued",
        controlOrdinal: 1,
      })),
      recoverPreDispatchLeadsAddControl: vi.fn(async () => ({
        outcome: "not_recoverable",
      })),
      claimLeadsAddControl: vi.fn(async () => ({
        outcome: "claimed",
        mode: "perform",
        ownerToken: "owner-one",
        ownerGeneration: 1,
        effectToken: "effect-one",
        effectGeneration: 1,
        expiresAt: "2026-09-14T15:02:00Z",
      })),
      checkReleaseSafety: vi.fn(async () => ({ reason: "clear" })),
      markLeadsAddDispatched: vi.fn(async () => ({ outcome: "marked" })),
      retryLeadsAddControl: vi.fn(async () => ({ outcome: "released" })),
    } as unknown as SendingReleaseStore;
    const provider = {
      provider: "instantly",
      addLeads: vi.fn(async () => ({
        outcome: "rejected",
        errorCode: "provider_rate_limited",
        kind: "rate_limited",
        retryable: true,
      })),
    } as unknown as SendingCampaignPort;
    createReleaseSends(
      client,
      releaseStore,
      provider,
      {
        correlationId: () => "correlation-one",
        now: () => new Date("2026-09-14T15:00:00Z"),
      },
      admittedRelease,
    );

    await expect(
      handler(created)({ step: checkpointingStep() }),
    ).rejects.toMatchObject({ name: "RetryAfterError", retryAfter: "120" });
    expect(provider.addLeads).toHaveBeenCalledTimes(1);
    expect(admittedRelease.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "leads_add",
        controlRequestId: "batch-one",
      }),
    );
    expect(releaseStore.retryLeadsAddControl).toHaveBeenCalledTimes(1);
    expect(releaseStore.listReleaseCampaigns).toBeUndefined();
  });
});
