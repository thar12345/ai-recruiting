// @vitest-environment node

import { inngestCheckpoints } from "../test/inngest-checkpoints";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { testUuid } from "@provena/testkit";

import {
  createProviderCampaignControl,
  createRenewSendingDays,
  providerCampaignCommands,
  providerCampaignControlRetries,
  sendingDayRenewalBatchSize,
  sendingDayRenewalCron,
  unavailableProviderCampaignControlRunner,
  type ProviderCampaignCommand,
  type ProviderCampaignControlRunner,
} from "./provider-campaign-control";

const companyId = testUuid(0x5701);
const roleId = testUuid(0x5702);
const transitionId = testUuid(0x5703);
const outboxEventId = testUuid(0x5704);
const correlationId = testUuid(0x5705);
const now = new Date("2026-09-14T15:00:00.000Z");

const event = {
  data: {
    candidacyId: null,
    causationId: null,
    companyId,
    correlationId,
    outboxEventId,
    recordId: transitionId,
    roleId,
    schemaVersion: 1,
  },
  name: "provena/provider-command.execute.requested.v1",
} as const;

function summary(command: ProviderCampaignCommand) {
  return { command, controlsVisited: 2, outcome: "complete" as const };
}

function runner(
  command: ProviderCampaignCommand,
): ProviderCampaignControlRunner {
  return {
    execute: vi.fn().mockResolvedValue(summary(command)),
    renew: vi.fn().mockResolvedValue(summary("daily_opening")),
  };
}

describe("provider campaign controls", () => {
  it("registers one ordered event consumer and one independent renewal sweep", () => {
    const client = new Inngest({ id: "sending-day-worker-test", isDev: true });
    const controls = createProviderCampaignControl(client, runner("launch"));
    const renewals = createRenewSendingDays(client, runner("daily_opening"));

    expect(controls.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "execute-provider-command-v1",
      retries: providerCampaignControlRetries,
      triggers: [{ event: "provena/provider-command.execute.requested.v1" }],
    });
    expect(renewals.opts).toMatchObject({
      concurrency: 1,
      id: "renew-sending-days-v1",
      retries: providerCampaignControlRetries,
      triggers: [{ cron: sendingDayRenewalCron }],
    });
  });

  it.each(providerCampaignCommands)(
    "routes the IDs-only %s command without adding another mutation path",
    async (command) => {
      const target = runner(command);
      const fn = createProviderCampaignControl(
        new Inngest({ id: `sending-${command}-test`, isDev: true }),
        target,
      );
      const result = await inngestCheckpoints({
        function: fn,
        events: [event],
      }).run();

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual(summary(command));
      expect(target.execute).toHaveBeenCalledWith(event.data);
      expect(target.renew).not.toHaveBeenCalled();
    },
  );

  it("renews follow-up-only campaigns before any release queue or capacity input", async () => {
    const target = runner("daily_opening");
    const fn = createRenewSendingDays(
      new Inngest({ id: "sending-renewal-test", isDev: true }),
      target,
      { correlationId: () => correlationId, now: () => now },
    );
    const result = await inngestCheckpoints({
      function: fn,
      events: [
        {
          data: { cron: sendingDayRenewalCron },
          name: "inngest/scheduled.timer",
        },
      ],
    }).run();

    expect(result.error).toBeUndefined();
    expect(target.renew).toHaveBeenCalledWith({
      batchSize: sendingDayRenewalBatchSize,
      correlationId,
      now,
    });
    expect(JSON.stringify(vi.mocked(target.renew).mock.calls)).not.toMatch(
      /eligible|queue|capacity|lead/i,
    );
  });

  it("keeps checked composition unavailable without SND-06 and contacts nothing", async () => {
    await expect(
      unavailableProviderCampaignControlRunner.execute(event.data),
    ).resolves.toEqual({
      command: null,
      controlsVisited: 0,
      outcome: "unavailable",
    });
    await expect(
      unavailableProviderCampaignControlRunner.renew({
        batchSize: 100,
        correlationId,
        now,
      }),
    ).resolves.toEqual({
      command: "daily_opening",
      controlsVisited: 0,
      outcome: "unavailable",
    });
  });

  it.each([
    { ...event.data, outboxEventId: null },
    { ...event.data, companyId: null },
    { ...event.data, roleId: null },
    { ...event.data, candidacyId: testUuid(0x5799) },
  ])("rejects malformed campaign scope before the runner: %j", async (data) => {
    const target = runner("launch");
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-invalid-event-test", isDev: true }),
      target,
    );
    const result = await inngestCheckpoints({
      function: fn,
      events: [{ ...event, data }],
    }).run();

    expect(result.error).toBeDefined();
    expect(target.execute).not.toHaveBeenCalled();
  });
});
