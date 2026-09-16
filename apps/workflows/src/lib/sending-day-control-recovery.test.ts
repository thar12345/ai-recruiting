import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  prepareSendingDayControlInput,
  type SendingCampaignSnapshot,
  type SendingCampaignPort,
  type SendingControlStore,
} from "@provena/application";
import type {
  SendingDayAuthorizationDatabaseStore,
  SendingDayControlRecoveryStore,
} from "@provena/database";
import { createSendingDayControlRecovery } from "./sending-day-control-recovery";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const epoch = Date.parse("2026-09-15T15:00:00Z");
const sanitizer = {
  sanitizeBody: vi.fn((body: string) => ({
    ok: true as const,
    html: body,
    model: [
      {
        kind: "paragraph" as const,
        children: [{ kind: "text" as const, text: "Hello {first_name}." }],
      },
    ],
    links: [],
    variables: ["{first_name}" as const],
  })),
};

async function fixture(
  operation: "pause" | "update" | "configure_day" | "activate" = "pause",
) {
  let time = epoch;
  const prepared = await prepareSendingDayControlInput(
    {
      identity: {
        requestId: id(1),
        providerCampaignId: id(2),
        campaignId: id(3),
        roleId: id(4),
        companyId: id(5),
        sendingInboxId: id(6),
        providerConnectionId: id(7),
        controlOrdinal: 1,
        desiredGeneration: 2,
        subject: {
          kind: "provider_campaign_transition",
          id: id(8),
          transitionKind:
            operation === "pause"
              ? "pause"
              : operation === "update"
                ? "resume"
                : "authorize_day",
        },
        operation,
      },
      source:
        operation === "pause"
          ? { externalId: id(90), mailboxEmail: "original@example.test" }
          : {
              externalId: id(90),
              mailboxEmail: "original@example.test",
              policyRevision: "policy-v1",
              policyDay: "2026-09-14",
              firstPossibleSendDay: "2026-09-14",
              history: [],
              providerReportedCap: null,
              totalAllowance: 10,
              policy: {
                dailyCap: 30,
                rampStart: 10,
                rampIncrement: 4,
                rampRestartDays: 7,
                timeZone: "America/Chicago",
                weekdays: [1, 2, 3, 4, 5],
                windowStartMinute: 480,
                windowEndMinute: 960,
              },
              copy: {
                versionId: id(10),
                roleTitle: "Synthetic Role",
                sender: {
                  inboxId: id(6),
                  firstName: "Synthetic",
                  lastName: "Sender",
                  title: "Recruiter",
                  companyName: "Synthetic Co",
                },
                steps: [
                  {
                    id: id(11),
                    position: 1,
                    dayOffset: 0,
                    subject: "Hello {first_name}",
                    body: "<p>Hello {first_name}.</p>",
                  },
                  {
                    id: id(12),
                    position: 2,
                    dayOffset: 3,
                    subject: null,
                    body: "<p>Hello {first_name}.</p>",
                  },
                ],
              },
            },
    },
    sanitizer,
  );
  if (!prepared) throw new Error("invalid fixture");
  const intent = prepared.intent;
  const fence = {
    ownerToken: id(20),
    ownerGeneration: 2,
    effectToken: id(21),
    effectGeneration: 2,
    acquiredAt: epoch,
    expiresAt: epoch + 120_000,
  };
  const loaded = {
    outcome: "ready",
    intent,
    source: prepared.source,
    payloadSha256: prepared.serialization?.payloadSha256 ?? null,
  };
  const list = vi.fn(async () => [id(1)]);
  const load = vi.fn(async (): Promise<unknown> => loaded);
  const claim = vi.fn<SendingControlStore["claim"]>(async () => ({
    outcome: "claimed",
    intent,
    fence,
    mode: "reconcile",
  }));
  const settle = vi.fn<
    SendingDayAuthorizationDatabaseStore["settleSendingDayControl"]
  >(async ({ intent, fence, observation }) => ({
    outcome: "settled",
    receipt: { intent, fence, observation, projection: "evidence_only" },
  }));
  const recheck = vi.fn();
  const store = {
    listSendingDayControlRecovery: list,
    loadSendingDayControlRecovery: load,
    claimSendingDayControl: claim,
    settleSendingDayControl: settle,
    recheckSendingDayControl: recheck,
    readSendingDayControlSettlement: vi.fn(),
  } as unknown as SendingDayControlRecoveryStore &
    SendingDayAuthorizationDatabaseStore;
  const snapshot = {
    id: id(90),
    name: `provena:${id(3)}:${id(6)}`,
    status: operation === "activate" ? "active" : "paused",
    rawStatus: operation === "activate" ? 1 : 2,
    mailboxEmails: ["original@example.test"],
    dailyLimit: 10,
    dailyMaxLeads: 30,
    day: {
      policyDay: "2026-09-14",
      timezone: "America/Chicago",
      from: "08:00",
      to: "16:00",
      totalDailyLimit: 10,
    },
    stopOnReply: true,
    openTracking: false,
    linkTracking: false,
    unsubscribeHeader: false,
    sequences: prepared.serialization?.sequences ?? null,
  } as SendingCampaignSnapshot;
  const read = vi.fn<SendingCampaignPort["readCampaign"]>(async () => ({
    outcome: "accepted" as const,
    value: snapshot,
  }));
  const recovery = createSendingDayControlRecovery({
    store,
    provider: { readCampaign: read },
    sanitizer,
    now: () => new Date(time),
  });
  return {
    recovery,
    loaded,
    list,
    load,
    claim,
    settle,
    recheck,
    read,
    snapshot,
    store,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe("superseded sending day recovery", () => {
  it.each(["update", "configure_day", "activate"] as const)(
    "recovers historical %s using the original serialized copy and policy day",
    async (operation) => {
      const f = await fixture(operation);
      await expect(f.recovery.recover()).resolves.toMatchObject({
        resolved: 1,
        unavailable: 0,
      });
      expect(f.read).toHaveBeenCalledOnce();
      expect(f.recheck).not.toHaveBeenCalled();
      expect(f.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          readback: null,
          observation: expect.objectContaining({ resolution: "confirmed" }),
        }),
      );
    },
  );
  it.each(["copy", "policy_day", "allowance", "tracking", "reply_stop"])(
    "keeps historical configuration ambiguous on mismatched %s",
    async (field) => {
      const f = await fixture("configure_day");
      if (field === "copy") Object.assign(f.snapshot, { sequences: null });
      if (field === "policy_day")
        Object.assign(f.snapshot, {
          day: { ...f.snapshot.day, policyDay: "2026-09-15" },
        });
      if (field === "allowance") Object.assign(f.snapshot, { dailyLimit: 30 });
      if (field === "tracking")
        Object.assign(f.snapshot, { linkTracking: true });
      if (field === "reply_stop")
        Object.assign(f.snapshot, { stopOnReply: false });
      await expect(f.recovery.recover()).resolves.toMatchObject({
        resolved: 0,
        unavailable: 1,
      });
      expect(f.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          observation: expect.objectContaining({ resolution: "ambiguous" }),
        }),
      );
    },
  );
  it("reads the pinned original campaign and closes historical liability without a current-day recheck", async () => {
    const f = await fixture();
    await expect(f.recovery.recover(id(2))).resolves.toMatchObject({
      visited: 1,
      resolved: 1,
      unavailable: 0,
    });
    expect(f.list).toHaveBeenCalledWith(id(2), 5);
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.read.mock.calls[0]?.[0]).toBe(id(90));
    expect(f.recheck).not.toHaveBeenCalled();
    expect(f.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: f.loaded.intent,
        readback: null,
        observation: {
          resolution: "confirmed",
          externalId: id(90),
          reason: "readback",
        },
      }),
    );
  });
  it("refuses a malicious perform-mode claim without any provider call", async () => {
    const f = await fixture();
    f.claim.mockImplementation(async () => ({
      outcome: "claimed",
      intent: f.loaded.intent,
      mode: "perform",
      fence: {
        ownerToken: id(20),
        ownerGeneration: 2,
        effectToken: id(21),
        effectGeneration: 2,
        acquiredAt: epoch,
        expiresAt: epoch + 120_000,
      },
    }));
    await expect(f.recovery.recover()).resolves.toMatchObject({
      resolved: 0,
      unavailable: 1,
    });
    expect(f.read).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });
  it.each(["mailbox", "status", "campaign", "name"])(
    "leaves %s mismatch ambiguous, never certifying absence",
    async (field) => {
      const f = await fixture();
      if (field === "mailbox")
        Object.assign(f.snapshot, { mailboxEmails: ["edited@example.test"] });
      if (field === "status")
        Object.assign(f.snapshot, { status: "active", rawStatus: 1 });
      if (field === "campaign") Object.assign(f.snapshot, { id: id(91) });
      if (field === "name") Object.assign(f.snapshot, { name: "different" });
      await expect(f.recovery.recover()).resolves.toMatchObject({
        resolved: 0,
        unavailable: 1,
      });
      expect(f.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          observation: expect.objectContaining({ resolution: "ambiguous" }),
        }),
      );
    },
  );
  it("does not reconstruct missing historical Pause input", async () => {
    const f = await fixture();
    f.load.mockResolvedValue({
      outcome: "operator_required",
      reasonCode: "recovery_source_unavailable",
    });
    await expect(f.recovery.recover()).resolves.toMatchObject({
      operatorRequired: 1,
      resolved: 0,
    });
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  });
  it("rejects a substituted source hash before claiming", async () => {
    const f = await fixture();
    f.load.mockResolvedValue({
      ...f.loaded,
      source: { ...f.loaded.source, mailboxEmail: "edited@example.test" },
    });
    await expect(f.recovery.recover()).resolves.toMatchObject({
      unavailable: 1,
    });
    expect(f.claim).not.toHaveBeenCalled();
  });
  it("retires definitely untouched work even while the provider is disabled", async () => {
    const f = await fixture();
    f.load.mockResolvedValue({ outcome: "retired" });
    await expect(
      createSendingDayControlRecovery({
        store: f.store,
        provider: null,
        sanitizer,
      }).recover(),
    ).resolves.toMatchObject({ retired: 1, unavailable: 0 });
  });
  it("bounds the complete recovery invocation and refuses late readback", async () => {
    const f = await fixture();
    f.list.mockResolvedValue([id(1), id(2)]);
    f.read.mockImplementation(async () => {
      f.advance(30_001);
      return { outcome: "accepted", value: f.snapshot };
    });
    await expect(f.recovery.recover()).resolves.toMatchObject({
      visited: 1,
      resolved: 0,
      unavailable: 1,
    });
    expect(f.load).toHaveBeenCalledOnce();
    expect(f.read).toHaveBeenCalledOnce();
  });
});
