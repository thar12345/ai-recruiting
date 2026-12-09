import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as application from "@provena/application";
import type { SendingReleaseEffectAdmissionPort } from "@provena/application";
import type { SendingLaunchDatabaseStore } from "@provena/database";

import {
  createLaunchCampaign,
  createReadyMailboxJoinSweep,
  deadLetterSendingLaunch,
} from "./launch-campaign";

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (load) => ({
  ...(await load<typeof import("@provena/application")>()),
  runSendingLaunch: vi.fn(),
}));

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const envelope = {
  schemaVersion: 1 as const,
  outboxEventId: id(1),
  recordId: id(2),
  companyId: id(3),
  roleId: id(4),
  candidacyId: null,
  causationId: null,
  correlationId: id(5),
};
const intent = {
  requestId: id(1),
  providerCampaignId: id(6),
  campaignId: id(7),
  roleId: id(4),
  companyId: id(3),
  sendingInboxId: id(8),
  providerConnectionId: id(9),
  controlOrdinal: 1,
  desiredGeneration: 1,
  subject: {
    kind: "provider_campaign_transition" as const,
    id: id(2),
    transitionKind: "launch" as const,
  },
  operation: "create" as const,
  requestHash: "a".repeat(64),
};

function database(): SendingLaunchDatabaseStore {
  return {
    bindsPreparedRequestHash: true,
    loadSendingLaunchEvent: vi
      .fn()
      .mockResolvedValue({ outcome: "loaded", intent }),
    loadSendingLaunch: vi.fn(),
    recordSendingLaunchSerialization: vi.fn(),
    claimSendingLaunchControl: vi.fn(),
    recheckSendingLaunchControl: vi.fn(),
    settleSendingLaunchControl: vi.fn(),
    readSendingLaunchSettlement: vi.fn(),
    finalizeSendingLaunch: vi.fn().mockResolvedValue({ outcome: "prepared" }),
    queueReadySendingMailboxJoins: vi
      .fn()
      .mockResolvedValue({ created: 1, waiting: 0 }),
    failSendingLaunch: vi.fn().mockResolvedValue({ outcome: "failed" }),
  };
}
const provider = {
  createCampaign: vi.fn(),
  updateCampaignSequence: vi.fn(),
  readCampaign: vi.fn(),
  listCampaigns: vi.fn(),
};
const sanitizer = { sanitize: vi.fn() };
const releaseAdmission: SendingReleaseEffectAdmissionPort = {
  admit: vi.fn(async () => ({ outcome: "unavailable" as const })),
};
const events = [
  {
    name: "provena/provider-campaign.launch.requested.v1",
    data: envelope,
  },
] as const;

async function execute(
  fn: ReturnType<typeof createLaunchCampaign>,
  stepErrors: unknown[] = [],
) {
  return new InngestTestEngine({ function: fn }).execute({
    events: [...events],
    transformCtx: (ctx) => {
      const mocked = mockCtx(ctx);
      const original = mocked.step.run;
      const capturing: typeof original = Object.assign(
        (
          stepId: Parameters<typeof original>[0],
          handler: Parameters<typeof original>[1],
        ) =>
          original(stepId, async () => {
            try {
              return await handler();
            } catch (error) {
              stepErrors.push(error);
              throw error;
            }
          }),
        original,
      );
      return { ...mocked, step: { ...mocked.step, run: capturing } };
    },
  });
}

describe("launch-campaign-v1", () => {
  beforeEach(() => vi.mocked(application.runSendingLaunch).mockReset());

  it("registers the IDs-only event and persists confirmed inactive preparation", async () => {
    const db = database();
    const readbackTelemetry = { recordMismatch: vi.fn() };
    vi.mocked(application.runSendingLaunch).mockResolvedValue({
      outcome: "settled",
      requestId: id(1),
      resolution: "confirmed",
      projection: "current",
      replayed: false,
    });
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      provider,
      sanitizer as never,
      undefined,
      releaseAdmission,
      readbackTelemetry,
    );
    const result = await execute(fn);
    expect(result.error).toBeUndefined();
    expect(db.finalizeSendingLaunch).toHaveBeenCalledWith({
      transitionId: id(2),
      requestId: id(1),
      desiredGeneration: 1,
    });
    expect(application.runSendingLaunch).toHaveBeenCalledWith(
      expect.objectContaining({ provider }),
      expect.objectContaining({ correlationId: id(5) }),
      expect.anything(),
    );
    const launchPorts = vi.mocked(application.runSendingLaunch).mock
      .calls[0]?.[0];
    expect(launchPorts?.controls.admit).toBe(releaseAdmission.admit);
    expect(launchPorts?.readbackTelemetry).toBe(readbackTelemetry);
    expect(launchPorts?.provider.updateCampaignSequence).toBe(
      provider.updateCampaignSequence,
    );
    expect(provider).not.toHaveProperty("addLeads");
    expect(provider).not.toHaveProperty("activateCampaign");
  });

  it("holds without a configured provider and leaves the transition replayable", async () => {
    const db = database();
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      null,
      sanitizer as never,
    );
    const held = await execute(fn);
    expect(held.result).toEqual({
      outcome: "held",
      reason: "provider_not_configured",
    });
    expect(db.failSendingLaunch).not.toHaveBeenCalled();
    expect(application.runSendingLaunch).not.toHaveBeenCalled();

    vi.mocked(application.runSendingLaunch).mockResolvedValue({
      outcome: "settled",
      requestId: id(1),
      resolution: "confirmed",
      projection: "current",
      replayed: false,
    });
    const enabled = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      provider,
      sanitizer as never,
    );
    const replayed = await execute(enabled);
    expect(replayed.error).toBeUndefined();
    expect(db.finalizeSendingLaunch).toHaveBeenCalledOnce();
    expect(application.runSendingLaunch).toHaveBeenCalledOnce();
  });

  it("resumes when the protected loader exposes an existing create for reconciliation", async () => {
    const db = database();
    vi.mocked(db.loadSendingLaunchEvent)
      .mockResolvedValueOnce({ outcome: "blocked", reason: "held" })
      .mockResolvedValueOnce({ outcome: "loaded", intent });
    vi.mocked(application.runSendingLaunch).mockResolvedValue({
      outcome: "settled",
      requestId: id(1),
      resolution: "confirmed",
      projection: "current",
      replayed: false,
    });
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      provider,
      sanitizer as never,
    );

    const held = await execute(fn);
    expect(held.error).toMatchObject({
      message: "sending_launch_load_retry",
      name: "RetryAfterError",
    });
    expect(application.runSendingLaunch).not.toHaveBeenCalled();

    const recovered = await execute(fn);
    expect(recovered.error).toBeUndefined();
    expect(recovered.result).toEqual({ outcome: "prepared" });
    expect(application.runSendingLaunch).toHaveBeenCalledOnce();
    expect(db.finalizeSendingLaunch).toHaveBeenCalledOnce();
    expect(provider.createCampaign).not.toHaveBeenCalled();
  });

  it("persists a copy-policy refusal without finalizing or retrying", async () => {
    const db = database();
    vi.mocked(application.runSendingLaunch).mockResolvedValue({
      outcome: "copy_refused",
      code: "body_not_canonical",
      stepNumber: 1,
    });
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      provider,
      sanitizer as never,
    );
    const result = await execute(fn);
    expect(result.error).toBeUndefined();
    expect(db.failSendingLaunch).toHaveBeenCalledWith(
      id(2),
      "copy_body_not_canonical",
    );
    expect(db.finalizeSendingLaunch).not.toHaveBeenCalled();
  });

  it("retries an ambiguous create without finalizing an unconfirmed mapping", async () => {
    const db = database();
    vi.mocked(application.runSendingLaunch).mockResolvedValue({
      outcome: "settlement_unknown",
      requestId: id(1),
      settlementFence: {
        ownerToken: id(12),
        ownerGeneration: 1,
        effectToken: id(13),
        effectGeneration: 1,
        acquiredAt: 1,
        expiresAt: 2,
      },
    });
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      provider,
      sanitizer as never,
    );
    const stepErrors: unknown[] = [];
    const result = await execute(fn, stepErrors);
    expect(result.error).toEqual(
      expect.objectContaining({
        message: "sending_launch_retry",
        name: "RetryAfterError",
      }),
    );
    expect(db.finalizeSendingLaunch).not.toHaveBeenCalled();
    expect(db.failSendingLaunch).not.toHaveBeenCalled();
    expect(application.runSendingLaunch).toHaveBeenCalledTimes(2);
    expect(stepErrors).toEqual([
      expect.objectContaining({ name: "RetryAfterError", retryAfter: "60" }),
    ]);
  });

  it("caches an unknown settlement fence and recovers it before changed admission", async () => {
    const db = database();
    const settlementFence = {
      ownerToken: id(12),
      ownerGeneration: 1,
      effectToken: id(13),
      effectGeneration: 1,
      acquiredAt: 1,
      expiresAt: 2,
    };
    vi.mocked(application.runSendingLaunch)
      .mockResolvedValueOnce({
        outcome: "settlement_unknown",
        requestId: id(1),
        settlementFence,
      })
      .mockResolvedValueOnce({
        outcome: "settlement_unknown",
        requestId: id(1),
        settlementFence,
      })
      .mockResolvedValueOnce({
        outcome: "settled",
        requestId: id(1),
        resolution: "confirmed",
        projection: "current",
        replayed: true,
      });
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      provider,
      sanitizer as never,
    );
    const first = await new InngestTestEngine({ function: fn }).execute({
      events: [...events],
    });
    expect(first.error).toMatchObject({
      message: "sending_launch_retry",
      name: "RetryAfterError",
    });
    const durable = await Promise.all(Object.values(first.state));
    expect(durable).toHaveLength(2);
    const cachedLoad = durable.find(
      (value) => (value as { outcome?: unknown }).outcome === "loaded",
    );
    const cachedUnknown = durable.find(
      (value) =>
        (value as { outcome?: unknown }).outcome === "settlement_unknown",
    );
    expect(cachedLoad).toBeDefined();
    expect(cachedUnknown).toEqual({
      outcome: "settlement_unknown",
      requestId: id(1),
      settlementFence,
    });

    vi.mocked(db.loadSendingLaunchEvent).mockResolvedValue({
      outcome: "blocked",
      reason: "lifecycle_unavailable",
    });
    const replay = await new InngestTestEngine({ function: fn }).execute({
      events: [...events],
      steps: [
        { id: "load-pinned-launch-input", handler: () => cachedLoad },
        {
          id: "execute-inactive-campaign-control",
          handler: () => cachedUnknown,
        },
      ],
    });
    expect(replay.error).toBeUndefined();
    expect(replay.result).toEqual({ outcome: "prepared" });
    expect(db.loadSendingLaunchEvent).toHaveBeenCalledOnce();
    expect(application.runSendingLaunch).toHaveBeenCalledTimes(3);
    expect(application.runSendingLaunch).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      expect.objectContaining({ priorUnknownSettlement: settlementFence }),
      expect.anything(),
    );
    expect(db.failSendingLaunch).not.toHaveBeenCalled();
  });

  it("reruns reconciliation when finalization retries despite cached prior steps", async () => {
    const db = database();
    vi.mocked(application.runSendingLaunch)
      .mockResolvedValueOnce({
        outcome: "settled",
        requestId: id(1),
        resolution: "rejected_retryable",
        projection: "evidence_only",
        replayed: false,
      })
      .mockResolvedValueOnce({
        outcome: "settled",
        requestId: id(1),
        resolution: "confirmed",
        projection: "current",
        replayed: false,
      });
    vi.mocked(db.finalizeSendingLaunch)
      .mockResolvedValueOnce({ outcome: "retry" })
      .mockResolvedValueOnce({ outcome: "prepared" });
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      provider,
      sanitizer as never,
    );
    const engine = new InngestTestEngine({ function: fn });
    const first = await engine.execute({ events: [...events] });

    expect(first.error).toMatchObject({
      message: "sending_launch_finalize_retry",
      name: "RetryAfterError",
    });
    const durableState = Object.values(first.state);
    expect(durableState).toHaveLength(1);
    const [cachedLoadState] = durableState;
    expect(cachedLoadState).toBeDefined();
    const cachedLoad = await cachedLoadState;
    const replay = await new InngestTestEngine({ function: fn }).execute({
      events: [...events],
      steps: [
        {
          id: "load-pinned-launch-input",
          handler: () => cachedLoad,
        },
      ],
    });
    expect(replay.error).toBeUndefined();
    expect(replay.result).toEqual({ outcome: "prepared" });
    expect(db.loadSendingLaunchEvent).toHaveBeenCalledOnce();
    expect(application.runSendingLaunch).toHaveBeenCalledTimes(2);
    expect(db.finalizeSendingLaunch).toHaveBeenCalledTimes(2);
  });

  it("does not execute a provider path for a terminal transition replay", async () => {
    const db = database();
    vi.mocked(db.loadSendingLaunchEvent).mockResolvedValue({
      outcome: "blocked",
      reason: "lifecycle_unavailable",
    });
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      provider,
      sanitizer as never,
    );
    const result = await execute(fn);
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "blocked",
      reason: "lifecycle_unavailable",
    });
    expect(application.runSendingLaunch).not.toHaveBeenCalled();
    expect(db.finalizeSendingLaunch).not.toHaveBeenCalled();
  });

  it("dead-letters the exact transition after bounded retries", async () => {
    const db = database();
    await expect(deadLetterSendingLaunch(db, envelope)).resolves.toEqual({
      outcome: "failed",
    });
    expect(db.failSendingLaunch).toHaveBeenCalledWith(
      id(2),
      "retries_exhausted",
    );
  });

  it("queues later-ready mailbox joins without relaunch or provider access", async () => {
    const db = database();
    const fn = createReadyMailboxJoinSweep(new Inngest({ id: "test" }), db);
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [{ name: "inngest/scheduled.timer", data: {} }],
    });
    expect(result.error).toBeUndefined();
    expect(db.queueReadySendingMailboxJoins).toHaveBeenCalledWith(50);
    expect(application.runSendingLaunch).not.toHaveBeenCalled();
  });
});
