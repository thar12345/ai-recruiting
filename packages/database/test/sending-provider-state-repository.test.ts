import { describe, expect, it, vi } from "vitest";

import { createSendingProviderStateRepository } from "../src/sending-provider-state-repository.ts";

const campaignId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";
const correlationId = "33333333-3333-4333-8333-333333333333";

describe("sending provider state repository", () => {
  it("runs bounded completion recovery and validates the returned count", async () => {
    const execute = vi.fn(async () => [{ completedCount: 2 }]);
    const repository = createSendingProviderStateRepository(execute);
    await expect(repository.reconcileSequenceCompletions(100)).resolves.toBe(2);
    await expect(repository.reconcileSequenceCompletions(101)).rejects.toThrow(
      "sending_provider_state_invalid_input",
    );
    expect(execute).toHaveBeenCalledTimes(1);
    execute.mockResolvedValueOnce([{ completedCount: 101 }]);
    await expect(repository.reconcileSequenceCompletions(100)).rejects.toThrow(
      "sending_provider_state_invalid_result",
    );
  });
  it("maps bounded campaign candidates without exposing provider state tables", async () => {
    const execute = vi.fn(async () => [
      {
        providerCampaignId: campaignId,
        providerConnectionId: connectionId,
        providerExternalId: "external-1",
      },
    ]);
    await expect(
      createSendingProviderStateRepository(
        execute,
      ).listProviderCampaignRecoveryCandidates(50),
    ).resolves.toEqual([
      {
        providerCampaignId: campaignId,
        providerConnectionId: connectionId,
        providerExternalId: "external-1",
      },
    ]);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("projects an exact provider campaign snapshot into the recovery command", async () => {
    const execute = vi.fn(async () => [
      {
        heldEnrollments: 0,
        outcome: "drift_paused",
        transitionId: correlationId,
      },
    ]);
    const repository = createSendingProviderStateRepository(execute);
    await expect(
      repository.recordProviderCampaignRecovery({
        correlationId,
        now: new Date("2026-09-10T12:00:00.000Z"),
        outcome: "observed",
        providerCampaignId: campaignId,
        providerExternalId: "external-1",
        snapshot: {
          dailyLimit: 9,
          dailyMaxLeads: 30,
          day: {
            from: "09:00",
            policyDay: "2026-09-10",
            timezone: "UTC",
            to: "17:00",
            totalDailyLimit: 9,
          },
          id: "external-1",
          linkTracking: false,
          mailboxEmails: ["sender@example.test"],
          name: "provena:campaign:mailbox",
          openTracking: false,
          rawStatus: 1,
          sequences: null,
          status: "active",
          stopOnReply: true,
          unsubscribeHeader: false,
        },
      }),
    ).resolves.toEqual({
      heldEnrollments: 0,
      outcome: "drift_paused",
      transitionId: correlationId,
    });
    expect(execute.mock.calls[0]).toEqual(
      expect.arrayContaining([
        campaignId,
        "observed",
        "external-1",
        "active",
        9,
        30,
        "2026-09-10",
        "UTC",
        "09:00",
        "17:00",
      ]),
    );
  });

  it("rejects a snapshot whose readback identity differs from the mapped campaign", async () => {
    const execute = vi.fn();
    await expect(
      createSendingProviderStateRepository(
        execute,
      ).recordProviderCampaignRecovery({
        correlationId,
        now: new Date("2026-09-10T12:00:00.000Z"),
        outcome: "observed",
        providerCampaignId: campaignId,
        providerExternalId: "external-1",
        snapshot: {
          dailyLimit: null,
          dailyMaxLeads: null,
          day: null,
          id: "external-2",
          linkTracking: null,
          mailboxEmails: null,
          name: "wrong",
          openTracking: null,
          rawStatus: 0,
          sequences: null,
          status: "draft",
          stopOnReply: null,
          unsubscribeHeader: null,
        },
      }),
    ).rejects.toThrow("sending_provider_state_invalid_input");
    expect(execute).not.toHaveBeenCalled();
  });
});
