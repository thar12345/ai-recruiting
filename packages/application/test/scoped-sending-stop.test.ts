import { it, expect, vi } from "vitest";
import type {
  SendingControlIntent,
  SendingControlFence,
} from "@provena/domain";
import { runScopedSendingStop } from "../src/scoped-sending-stop.ts";
import type { SendingControlStore } from "../src/sending-controls.ts";
import type { SendingCampaignPort } from "../src/sending-campaign-port.ts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = Date.parse("2026-09-21T21:05:00Z");
const intent: SendingControlIntent = {
  requestId: id(1),
  providerCampaignId: id(2),
  campaignId: id(3),
  roleId: id(4),
  companyId: id(5),
  sendingInboxId: id(6),
  providerConnectionId: id(7),
  controlOrdinal: 1,
  desiredGeneration: 1,
  subject: { kind: "scoped_sending_stop", id: id(8) },
  operation: "pause",
  requestHash: "a".repeat(64),
};
const fence: SendingControlFence = {
  ownerToken: id(10),
  ownerGeneration: 1,
  effectToken: id(11),
  effectGeneration: 1,
  acquiredAt: now - 1000,
  expiresAt: now + 60000,
};
function h(mode: "perform" | "reconcile" = "perform") {
  let currentTime = now;
  let nextMode = mode;
  const controls: SendingControlStore = {
    admit: vi.fn<SendingControlStore["admit"]>(async () => ({
      outcome: "denied",
      reason: "authorization_expired",
    })),
    claim: vi.fn<SendingControlStore["claim"]>(async () => ({
      outcome: "claimed",
      intent,
      fence,
      mode: nextMode,
    })),
    recheck: vi.fn<SendingControlStore["recheck"]>(async () => ({
      outcome: "ready",
      intent,
      fence,
      checkedAt: now,
      validUntil: now + 30000,
      headOrdinal: 1,
      desiredGeneration: 1,
      predecessorUnresolved: false,
      dayControl: null,
      configurationWindow: null,
    })),
    settle: vi.fn<SendingControlStore["settle"]>(async (input) => {
      // Match durable settlement: uncertainty retains the effect for readback;
      // proven no-dispatch releases it so a subsequent recovery can perform.
      nextMode =
        input.observation.resolution === "ambiguous" ? "reconcile" : "perform";
      return {
        outcome: "settled",
        receipt: {
          intent: input.intent,
          fence: input.fence,
          observation: input.observation,
          projection:
            input.observation.resolution === "confirmed"
              ? "current"
              : "evidence_only",
        },
      };
    }),
    readSettlement: vi.fn<SendingControlStore["readSettlement"]>(async () => ({
      outcome: "unavailable",
    })),
  };
  const snapshot = {
    id: id(12),
    name: `provena:${id(3)}:${id(6)}`,
    status: "paused",
    rawStatus: 2,
  };
  const provider = {
    pauseCampaign: vi.fn(async () => ({
      outcome: "accepted",
      value: snapshot,
    })),
    readCampaign: vi.fn(async () => ({ outcome: "accepted", value: snapshot })),
  } as unknown as Pick<SendingCampaignPort, "pauseCampaign" | "readCampaign">;
  const store = {
    load: vi.fn(async () => ({
      outcome: "control" as const,
      intent,
      source: { externalId: id(12), mailboxEmail: "sender@example.test" },
    })),
  };
  const run = () =>
    runScopedSendingStop(
      { store, controls, provider },
      { obligationId: id(8), candidateRequestId: id(1), correlationId: id(13) },
      { now: () => new Date(currentTime) },
    );
  return {
    controls,
    provider,
    store,
    run,
    advance: () => {
      currentTime += 30_000;
    },
  };
}
it("uses negative ordered control after positive authority expiry without capability admission", async () => {
  const t = h();
  await expect(t.run()).resolves.toMatchObject({
    outcome: "settled",
    resolution: "confirmed",
    projection: "current",
  });
  expect(t.controls.admit).not.toHaveBeenCalled();
  expect(t.provider.pauseCampaign).toHaveBeenCalledTimes(1);
  expect(t.provider.readCampaign).toHaveBeenCalledTimes(2);
});
it("reconciles an existing ambiguous effect without issuing another pause", async () => {
  const t = h("reconcile");
  await expect(t.run()).resolves.toMatchObject({
    outcome: "settled",
    resolution: "confirmed",
  });
  expect(t.provider.pauseCampaign).not.toHaveBeenCalled();
});
it("refuses wrong obligation before claim", async () => {
  const t = h();
  t.store.load.mockResolvedValue({
    outcome: "control",
    intent: { ...intent, subject: { kind: "scoped_sending_stop", id: id(20) } },
    source: { externalId: id(12), mailboxEmail: "sender@example.test" },
  });
  await expect(t.run()).resolves.toEqual({ outcome: "unavailable" });
  expect(t.controls.claim).not.toHaveBeenCalled();
});
it.each(["unavailable", "throws"])(
  "retries the first pause after pre-dispatch ownership GET %s",
  async (failure) => {
    const t = h();
    if (failure === "throws")
      vi.mocked(t.provider.readCampaign).mockRejectedValueOnce(
        new Error("network"),
      );
    else
      vi.mocked(t.provider.readCampaign).mockResolvedValueOnce({
        outcome: "ambiguous",
        reasonCode: "unavailable",
      });
    await expect(t.run()).resolves.toMatchObject({
      outcome: "settled",
      resolution: "not_dispatched",
    });
    expect(t.provider.pauseCampaign).not.toHaveBeenCalled();
    expect(t.provider.readCampaign).toHaveBeenCalledTimes(1);
    await expect(t.run()).resolves.toMatchObject({
      outcome: "settled",
      resolution: "confirmed",
      projection: "current",
    });
    expect(t.provider.pauseCampaign).toHaveBeenCalledTimes(1);
  },
);

it("does not dispatch a pause after ownership readback consumes the control lease", async () => {
  const t = h();
  const read = t.provider.readCampaign;
  vi.mocked(read).mockImplementationOnce(async () => {
    t.advance();
    return {
      outcome: "accepted",
      value: {
        id: id(12),
        name: `provena:${id(3)}:${id(6)}`,
        status: "paused",
        rawStatus: 2,
        mailboxEmails: null,
        dailyLimit: null,
        dailyMaxLeads: null,
        day: null,
        stopOnReply: null,
        openTracking: null,
        linkTracking: null,
        unsubscribeHeader: null,
        sequences: null,
      },
    };
  });
  await expect(t.run()).resolves.toMatchObject({
    outcome: "settled",
    resolution: "not_dispatched",
  });
  expect(t.provider.pauseCampaign).not.toHaveBeenCalled();
});

it("keeps an accepted pause uncertain until a matching paused readback exists", async () => {
  const t = h();
  vi.mocked(t.provider.readCampaign).mockResolvedValueOnce({
    outcome: "accepted",
    value: {
      id: id(12),
      name: `provena:${id(3)}:${id(6)}`,
      status: "active",
      rawStatus: 1,
      mailboxEmails: null,
      dailyLimit: null,
      dailyMaxLeads: null,
      day: null,
      stopOnReply: null,
      openTracking: null,
      linkTracking: null,
      unsubscribeHeader: null,
      sequences: null,
    },
  });
  vi.mocked(t.provider.readCampaign).mockResolvedValueOnce({
    outcome: "ambiguous",
    reasonCode: "read_timeout",
  });
  await expect(t.run()).resolves.toMatchObject({
    outcome: "settled",
    resolution: "ambiguous",
  });
  expect(t.provider.pauseCampaign).toHaveBeenCalledTimes(1);
  expect(t.controls.admit).not.toHaveBeenCalled();
});

it("does not pause an external campaign whose ownership name changed", async () => {
  const t = h();
  vi.mocked(t.provider.readCampaign).mockResolvedValue({
    outcome: "accepted",
    value: {
      id: id(12),
      name: "unowned",
      status: "paused",
      rawStatus: 2,
      mailboxEmails: null,
      dailyLimit: null,
      dailyMaxLeads: null,
      day: null,
      stopOnReply: null,
      openTracking: null,
      linkTracking: null,
      unsubscribeHeader: null,
      sequences: null,
    },
  });
  await expect(t.run()).resolves.toMatchObject({
    outcome: "settled",
    resolution: "not_dispatched",
  });
  expect(t.provider.pauseCampaign).not.toHaveBeenCalled();
});
