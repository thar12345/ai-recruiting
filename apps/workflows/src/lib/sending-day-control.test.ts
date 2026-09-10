import { describe, expect, it, vi } from "vitest";
import type { SendingDayAuthorizationDatabaseStore } from "@provena/database";

vi.mock("server-only", () => ({}));

import {
  createProviderCampaignControlRunner,
  createSendingDayProvider,
  createSendingDayControlRunner,
} from "./sending-day-control";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sanitizer = {
  sanitizeBody: vi.fn(() => ({ ok: false as const, refusals: [] })),
};

describe("SND-07 provider composition", () => {
  it("fails closed without provider configuration", () => {
    expect(createSendingDayProvider({}, vi.fn())).toBeNull();
  });

  it("constructs only the reviewed day-control capabilities without I/O", () => {
    const fetchApi = vi.fn();
    const provider = createSendingDayProvider(
      { instantlyApiKey: "synthetic-key" },
      fetchApi,
    );
    expect(Object.keys(provider ?? {}).sort()).toEqual([
      "activateCampaign",
      "configureCampaignDay",
      "pauseCampaign",
      "readCampaign",
      "updateCampaignSequence",
    ]);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("composes the unavailable runner when provider configuration is absent", async () => {
    const fetchApi = vi.fn();
    const runner = createSendingDayControlRunner({
      config: {},
      fetchApi,
      store: {} as SendingDayAuthorizationDatabaseStore,
      sanitizer,
    });

    await expect(
      runner.loadTransition({
        candidacyId: null,
        causationId: null,
        companyId: id(1),
        correlationId: id(2),
        outboxEventId: id(3),
        recordId: id(4),
        roleId: id(5),
        schemaVersion: 1,
      }),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("recovers an exact pause settlement without a second provider call", async () => {
    const now = new Date("2026-09-09T16:00:00.000Z");
    const intent = {
      requestId: id(4),
      providerCampaignId: id(1),
      campaignId: id(5),
      roleId: id(6),
      companyId: id(7),
      sendingInboxId: id(8),
      providerConnectionId: id(9),
      controlOrdinal: 1,
      desiredGeneration: 2,
      subject: {
        kind: "provider_campaign_transition" as const,
        id: id(2),
        transitionKind: "pause" as const,
      },
      operation: "pause" as const,
      requestHash: "a".repeat(64),
    };
    const fence = {
      ownerToken: id(10),
      ownerGeneration: 1,
      effectToken: id(11),
      effectGeneration: 1,
      acquiredAt: now.valueOf() - 1_000,
      expiresAt: now.valueOf() + 60_000,
    };
    const readSettlement = vi.fn(async () => ({
      outcome: "settled" as const,
      receipt: {
        intent,
        fence,
        observation: {
          resolution: "confirmed" as const,
          externalId: id(12),
          reason: "readback" as const,
        },
        projection: "current" as const,
      },
    }));
    const store = {
      loadSendingDayCommand: vi.fn(async () => ({
        outcome: "ready" as const,
        providerCampaignId: id(1),
        transitionId: id(2),
        transitionKind: "pause" as const,
      })),
      readSendingDayControlSettlement: readSettlement,
    } as unknown as SendingDayAuthorizationDatabaseStore;
    const pauseCampaign = vi.fn();
    const runner = createProviderCampaignControlRunner({
      store,
      provider: {
        pauseCampaign,
        updateCampaignSequence: vi.fn(),
        configureCampaignDay: vi.fn(),
        activateCampaign: vi.fn(),
        readCampaign: vi.fn(),
      } as never,
      sanitizer,
      now: () => now,
    });

    await expect(
      runner.execute({
        attempt: 1,
        command: "pause",
        envelope: {
          candidacyId: null,
          causationId: null,
          companyId: id(7),
          correlationId: id(3),
          outboxEventId: id(13),
          recordId: id(2),
          roleId: id(6),
          schemaVersion: 1,
        },
        priorUnknownSettlement: { intent, fence },
        transitionKind: "pause",
      }),
    ).resolves.toMatchObject({ command: "pause", outcome: "complete" });
    expect(readSettlement).toHaveBeenCalledOnce();
    expect(pauseCampaign).not.toHaveBeenCalled();
  });
});
