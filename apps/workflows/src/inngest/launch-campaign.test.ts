import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as application from "@provena/application";
import type { SendingLaunchDatabaseStore } from "@provena/database";

import {
  createLaunchCampaign,
  createReadyMailboxJoinSweep,
  deadLetterSendingLaunch,
} from "./launch-campaign";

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

function database(): SendingLaunchDatabaseStore {
  return {
    bindsPreparedRequestHash: true,
    loadSendingLaunchEvent: vi
      .fn()
      .mockResolvedValue({ outcome: "loaded", intent: {} }),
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
  readCampaign: vi.fn(),
  listCampaigns: vi.fn(),
};
const sanitizer = { sanitize: vi.fn() };

describe("launch-campaign-v1", () => {
  beforeEach(() => vi.mocked(application.runSendingLaunch).mockReset());

  it("registers the IDs-only event and persists confirmed inactive preparation", async () => {
    const db = database();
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
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: "provena/provider-campaign.launch.requested.v1",
          data: envelope,
        },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(db.finalizeSendingLaunch).toHaveBeenCalledWith(id(2));
    expect(application.runSendingLaunch).toHaveBeenCalledWith(
      expect.objectContaining({ provider }),
      expect.objectContaining({ correlationId: id(5) }),
      expect.anything(),
    );
    expect(provider).not.toHaveProperty("addLeads");
    expect(provider).not.toHaveProperty("activateCampaign");
  });

  it("fails closed without a configured provider and performs no provider operation", async () => {
    const db = database();
    const fn = createLaunchCampaign(
      new Inngest({ id: "test" }),
      db,
      null,
      sanitizer as never,
    );
    await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: "provena/provider-campaign.launch.requested.v1",
          data: envelope,
        },
      ],
    });
    expect(db.failSendingLaunch).toHaveBeenCalledWith(
      id(2),
      "provider_not_configured",
    );
    expect(application.runSendingLaunch).not.toHaveBeenCalled();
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
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: "provena/provider-campaign.launch.requested.v1",
          data: envelope,
        },
      ],
    });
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
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: "provena/provider-campaign.launch.requested.v1",
          data: envelope,
        },
      ],
    });
    expect(result.error).toEqual(
      expect.objectContaining({ message: "sending_launch_retry" }),
    );
    expect(db.finalizeSendingLaunch).not.toHaveBeenCalled();
    expect(db.failSendingLaunch).not.toHaveBeenCalled();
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
