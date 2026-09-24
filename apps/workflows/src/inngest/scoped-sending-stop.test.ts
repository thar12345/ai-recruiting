// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { expect, it, vi } from "vitest";
import type {
  SendingCampaignPort,
  SendingCampaignSnapshot,
} from "@provena/application";
import type { SendingControlIntent } from "@provena/domain";
import { testUuid } from "@provena/testkit";
import {
  createScopedSendingStopRecovery,
  type ScopedStopDatabase,
} from "../lib/scoped-sending-stop";
import { createScopedSendingStopSweep } from "./scoped-sending-stop";

const id = testUuid;
const now = Date.parse("2026-09-21T21:05:00.000Z");
const event = {
  name: "inngest/scheduled.timer",
  data: { cron: "*/5 * * * *" },
};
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
const fence = {
  ownerToken: id(10),
  ownerGeneration: 1,
  effectToken: id(11),
  effectGeneration: 1,
  acquiredAt: now - 1000,
  expiresAt: now + 60_000,
};
const snapshot: SendingCampaignSnapshot = {
  id: id(12),
  name: `provena:${id(3)}:${id(6)}`,
  status: "paused",
  rawStatus: 2,
  mailboxEmails: ["sender@example.test"],
  dailyLimit: null,
  dailyMaxLeads: null,
  day: null,
  stopOnReply: null,
  openTracking: null,
  linkTracking: null,
  unsubscribeHeader: null,
  sequences: null,
};
function harness() {
  let complete = false;
  const database: ScopedStopDatabase = {
    restoreExpiredScopedSendingCalendar: vi.fn(async () => "not_due" as const),
    listScopedSendingStops: vi.fn(async () => [
      { obligationId: id(20) },
      { obligationId: id(8) },
    ]),
    loadScopedSendingStopControl: vi.fn<
      ScopedStopDatabase["loadScopedSendingStopControl"]
    >(async ({ obligationId }) => {
      if (obligationId === id(20))
        throw new Error("one obligation is unavailable");
      return complete
        ? { outcome: "complete" }
        : {
            outcome: "control",
            intent,
            source: { externalId: id(12), mailboxEmail: "sender@example.test" },
          };
    }),
    claimScopedSendingStopControl: vi.fn<
      ScopedStopDatabase["claimScopedSendingStopControl"]
    >(async () => ({
      outcome: "claimed",
      intent,
      fence,
      mode: "perform",
    })),
    recheckScopedSendingStopControl: vi.fn<
      ScopedStopDatabase["recheckScopedSendingStopControl"]
    >(async () => ({
      outcome: "ready",
      intent,
      fence,
      checkedAt: now,
      validUntil: now + 30_000,
      headOrdinal: 1,
      desiredGeneration: 1,
      predecessorUnresolved: false,
      dayControl: null,
      configurationWindow: null,
    })),
    settleScopedSendingStopControl: vi.fn<
      ScopedStopDatabase["settleScopedSendingStopControl"]
    >(async (input) => {
      complete = input.observation.resolution === "confirmed";
      return {
        outcome: "settled",
        receipt: {
          intent: input.intent,
          fence: input.fence,
          observation: input.observation,
          projection: complete ? "current" : "evidence_only",
        },
      };
    }),
    readScopedSendingStopSettlement: vi.fn<
      ScopedStopDatabase["readScopedSendingStopSettlement"]
    >(async () => ({
      outcome: "unavailable",
    })),
  };
  const provider: Pick<SendingCampaignPort, "pauseCampaign" | "readCampaign"> =
    {
      pauseCampaign: vi.fn<SendingCampaignPort["pauseCampaign"]>(async () => ({
        outcome: "accepted",
        value: snapshot,
      })),
      readCampaign: vi.fn<SendingCampaignPort["readCampaign"]>(async () => ({
        outcome: "accepted",
        value: snapshot,
      })),
    };
  const recovery = createScopedSendingStopRecovery({
    grantId: id(9),
    database,
    provider,
    now: () => new Date(now),
    newId: () => id(21),
  });
  const fn = createScopedSendingStopSweep(
    new Inngest({ id: "scoped-stop-test", isDev: true }),
    recovery,
  );
  const run = () =>
    new InngestTestEngine({ function: fn }).execute({ events: [event] });
  return { database, provider, run };
}

it("keeps the registered sweep inert when scoped recovery is not configured", async () => {
  const fn = createScopedSendingStopSweep(
    new Inngest({ id: "scoped-stop-test", isDev: true }),
    null,
  );
  const result = await new InngestTestEngine({ function: fn }).execute({
    events: [event],
  });
  expect(result.error).toBeUndefined();
  expect(result.result).toEqual({ outcome: "unavailable" });
});

it("recovers a due stop despite another failed obligation and does not repeat a confirmed pause on the next sweep", async () => {
  const t = harness();
  const result = await t.run();
  expect(result.error).toBeUndefined();
  expect(result.result).toEqual({
    listed: 2,
    confirmed: 1,
    pending: 0,
    unavailable: 1,
  });
  expect(t.database.listScopedSendingStops).toHaveBeenCalledWith({
    grantId: id(9),
    limit: 10,
  });
  expect(t.database.restoreExpiredScopedSendingCalendar).toHaveBeenCalledWith(
    id(9),
  );
  expect(t.provider.pauseCampaign).toHaveBeenCalledTimes(1);
  const next = await t.run();
  expect(next.error).toBeUndefined();
  expect(next.result).toEqual(result.result);
  expect(t.provider.pauseCampaign).toHaveBeenCalledTimes(1);
  expect(t.database.claimScopedSendingStopControl).toHaveBeenCalledTimes(1);
});

it("reports unresolved provider evidence as pending instead of successful shutdown", async () => {
  const t = harness();
  vi.mocked(t.provider.readCampaign).mockResolvedValue({
    outcome: "ambiguous",
    reasonCode: "provider_unavailable",
  });
  const result = await t.run();
  expect(result.error).toBeUndefined();
  expect(result.result).toEqual({
    listed: 2,
    confirmed: 0,
    pending: 1,
    unavailable: 1,
  });
  expect(t.provider.pauseCampaign).not.toHaveBeenCalled();
});

it.each(["conflict", "error"])(
  "continues remote shutdown when calendar restoration returns %s",
  async (failure) => {
    const t = harness();
    if (failure === "error")
      vi.mocked(
        t.database.restoreExpiredScopedSendingCalendar,
      ).mockRejectedValue(new Error("restoration unavailable"));
    else
      vi.mocked(
        t.database.restoreExpiredScopedSendingCalendar,
      ).mockResolvedValue("conflict");
    const result = await t.run();
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      listed: 2,
      confirmed: 1,
      pending: 0,
      unavailable: 2,
    });
    expect(t.provider.pauseCampaign).toHaveBeenCalledTimes(1);
  },
);

it("restores expired local policy even when no provider is configured", async () => {
  const t = harness();
  vi.mocked(t.database.restoreExpiredScopedSendingCalendar).mockResolvedValue(
    "restored",
  );
  const recovery = createScopedSendingStopRecovery({
    grantId: id(9),
    database: t.database,
    provider: null,
  });
  expect(await recovery.recover()).toEqual({
    listed: 0,
    confirmed: 0,
    pending: 0,
    unavailable: 1,
  });
  expect(t.database.restoreExpiredScopedSendingCalendar).toHaveBeenCalledWith(
    id(9),
  );
  expect(t.database.listScopedSendingStops).not.toHaveBeenCalled();
});
