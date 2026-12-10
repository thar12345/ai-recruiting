import { describe, expect, it, vi } from "vitest";
import type { SendingDayAuthorizationDatabaseStore } from "@provena/database";
import * as application from "@provena/application";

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
  it.each([
    "held",
    "review_required",
    "day_authorization_required",
    "lifecycle_unavailable",
  ] as const)(
    "keeps a protected %s refusal out of provider-failure exhaustion",
    async (reason) => {
      const ensure = vi
        .spyOn(application, "ensureProviderCampaignDayAuthorization")
        .mockResolvedValue({
          outcome: "control_result",
          result: { outcome: "blocked", reason },
          intent: {
            requestId: id(10),
            providerCampaignId: id(1),
            campaignId: id(11),
            roleId: id(12),
            companyId: id(13),
            sendingInboxId: id(14),
            providerConnectionId: id(15),
            controlOrdinal: 1,
            desiredGeneration: 1,
            operation: "activate",
            requestHash: "a".repeat(64),
            subject: {
              kind: "provider_campaign_transition",
              id: id(2),
              transitionKind: "authorize_day",
            },
          },
        });
      try {
        const store: SendingDayAuthorizationDatabaseStore = {
          loadNextSendingDayControl: vi.fn(),
          listSendingDayRenewals: vi.fn(async () => [
            { providerCampaignId: id(1), transitionId: id(2) },
          ]),
          failSendingDayCommand: vi.fn(async () => "failed" as const),
          settleSendingDayControl: vi.fn(),
          claimSendingDayControl: vi.fn(),
          recheckSendingDayControl: vi.fn(),
          readSendingDayControlSettlement: vi.fn(),
          loadPauseSendingDayControl: vi.fn(),
          loadSendingDayCommand: vi.fn(),
        };
        const runner = createProviderCampaignControlRunner({
          store,
          sanitizer,
          provider: {
            pauseCampaign: vi.fn(),
            updateCampaignSequence: vi.fn(),
            configureCampaignDay: vi.fn(),
            activateCampaign: vi.fn(),
            readCampaign: vi.fn(),
          },
        });
        await expect(
          runner.renew({
            attempt: 8,
            batchSize: 100,
            correlationId: id(5),
            now: new Date("2026-10-22T15:00:00Z"),
            priorUnknownSettlement: null,
          }),
        ).resolves.toMatchObject({ outcome: "complete", failureCode: null });
        expect(ensure).toHaveBeenCalledOnce();
        expect(store.failSendingDayCommand).not.toHaveBeenCalled();
      } finally {
        ensure.mockRestore();
      }
    },
  );

  it.each([
    [7, "release_authority_timeout", "retry", null],
    [8, "release_authority_timeout", "failed", "release_authority_timeout"],
    [8, "release_authority_unavailable", "failed", "provider_unavailable"],
  ] as const)(
    "on attempt %i a %s admission ends as %s with failure %s",
    async (attempt, reason, outcome, failureCode) => {
      const ensure = vi
        .spyOn(application, "ensureProviderCampaignDayAuthorization")
        .mockResolvedValue({
          outcome: "control_result",
          result: { outcome: "blocked", reason },
          intent: {
            requestId: id(10),
            providerCampaignId: id(1),
            campaignId: id(11),
            roleId: id(12),
            companyId: id(13),
            sendingInboxId: id(14),
            providerConnectionId: id(15),
            controlOrdinal: 1,
            desiredGeneration: 1,
            operation: "activate",
            requestHash: "a".repeat(64),
            subject: {
              kind: "provider_campaign_transition",
              id: id(2),
              transitionKind: "authorize_day",
            },
          },
        });
      try {
        const store: SendingDayAuthorizationDatabaseStore = {
          loadNextSendingDayControl: vi.fn(),
          listSendingDayRenewals: vi.fn(async () => [
            { providerCampaignId: id(1), transitionId: id(2) },
          ]),
          failSendingDayCommand: vi.fn(async () => "failed" as const),
          settleSendingDayControl: vi.fn(),
          claimSendingDayControl: vi.fn(),
          recheckSendingDayControl: vi.fn(),
          readSendingDayControlSettlement: vi.fn(),
          loadPauseSendingDayControl: vi.fn(),
          loadSendingDayCommand: vi.fn(),
        };
        const runner = createProviderCampaignControlRunner({
          store,
          sanitizer,
          provider: {
            pauseCampaign: vi.fn(),
            updateCampaignSequence: vi.fn(),
            configureCampaignDay: vi.fn(),
            activateCampaign: vi.fn(),
            readCampaign: vi.fn(),
          },
        });
        await expect(
          runner.renew({
            attempt,
            batchSize: 100,
            correlationId: id(5),
            now: new Date("2026-10-22T15:00:00Z"),
            priorUnknownSettlement: null,
          }),
        ).resolves.toEqual({
          command: "daily_opening",
          controlsVisited: 1,
          failureCode,
          outcome,
        });
        if (failureCode === null)
          expect(store.failSendingDayCommand).not.toHaveBeenCalled();
        else
          expect(store.failSendingDayCommand).toHaveBeenCalledExactlyOnceWith(
            id(2),
            failureCode,
          );
      } finally {
        ensure.mockRestore();
      }
    },
  );

  it("revisits both waiting mailboxes at opening without exhausting either day", async () => {
    const opening = Date.parse("2026-10-22T13:00:00Z");
    let now = opening - 8 * 60 * 60 * 1000;
    const store: SendingDayAuthorizationDatabaseStore = {
      loadNextSendingDayControl: vi.fn(async (request) => ({
        request,
        outcome:
          now < opening ? ("waiting_window" as const) : ("complete" as const),
      })),
      listSendingDayRenewals: vi.fn(async () => [
        { providerCampaignId: id(1), transitionId: id(2) },
        { providerCampaignId: id(3), transitionId: id(4) },
      ]),
      failSendingDayCommand: vi.fn(async () => "failed" as const),
      settleSendingDayControl: vi.fn(),
      claimSendingDayControl: vi.fn(),
      recheckSendingDayControl: vi.fn(),
      readSendingDayControlSettlement: vi.fn(),
      loadPauseSendingDayControl: vi.fn(),
      loadSendingDayCommand: vi.fn(),
    };
    const provider = {
      pauseCampaign: vi.fn(),
      updateCampaignSequence: vi.fn(),
      configureCampaignDay: vi.fn(),
      activateCampaign: vi.fn(),
      readCampaign: vi.fn(),
    };
    const runner = createProviderCampaignControlRunner({
      store,
      provider,
      sanitizer,
      now: () => new Date(now),
    });
    for (let attempt = 0; attempt <= 8; attempt++) {
      await expect(
        runner.renew({
          attempt,
          batchSize: 100,
          correlationId: id(5),
          now: new Date(now),
          priorUnknownSettlement: null,
        }),
      ).resolves.toMatchObject({ outcome: "complete", failureCode: null });
    }
    expect(store.loadNextSendingDayControl).toHaveBeenCalledTimes(18);
    expect(store.failSendingDayCommand).not.toHaveBeenCalled();
    now = opening;
    await expect(
      runner.renew({
        attempt: 0,
        batchSize: 100,
        correlationId: id(5),
        now: new Date(now),
        priorUnknownSettlement: null,
      }),
    ).resolves.toMatchObject({ outcome: "complete" });
    expect(store.loadNextSendingDayControl).toHaveBeenCalledTimes(20);
    expect(store.failSendingDayCommand).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "resolves old liabilities before the current Resume loader (blocked=%s)",
    async (blocked) => {
      const order: string[] = [];
      const loadNextSendingDayControl = vi.fn(async (request) => {
        order.push("load");
        return { outcome: "blocked" as const, request };
      });
      const recover = vi.fn(async () => {
        order.push("recover");
        return {
          visited: 1,
          resolved: blocked ? 0 : 1,
          retired: 0,
          operatorRequired: 0,
          unavailable: blocked ? 1 : 0,
        };
      });
      const provider = {
        pauseCampaign: vi.fn(),
        updateCampaignSequence: vi.fn(),
        configureCampaignDay: vi.fn(),
        activateCampaign: vi.fn(),
        readCampaign: vi.fn(),
      };
      const runner = createProviderCampaignControlRunner({
        store: {
          loadSendingDayCommand: vi.fn(async () => ({
            outcome: "ready",
            providerCampaignId: id(1),
            transitionId: id(2),
            transitionKind: "resume",
          })),
          loadNextSendingDayControl,
        } as unknown as SendingDayAuthorizationDatabaseStore,
        provider,
        sanitizer,
        recovery: { recover },
      });
      await expect(
        runner.execute({
          attempt: 1,
          command: "resume",
          transitionKind: "resume",
          priorUnknownSettlement: null,
          envelope: {
            candidacyId: null,
            causationId: null,
            companyId: id(3),
            roleId: id(4),
            correlationId: id(5),
            outboxEventId: id(6),
            recordId: id(2),
            schemaVersion: 1,
          },
        }),
      ).resolves.toMatchObject({ outcome: blocked ? "retry" : "blocked" });
      expect(recover).toHaveBeenCalledExactlyOnceWith(id(1), 5);
      expect(order).toEqual(blocked ? ["recover"] : ["recover", "load"]);
      for (const method of Object.values(provider))
        expect(method).not.toHaveBeenCalled();
    },
  );

  it("fails closed without provider configuration", () => {
    expect(
      createSendingDayProvider(
        { instantlyProviderExecutionEnabled: false },
        vi.fn(),
      ),
    ).toBeNull();
    expect(
      createSendingDayProvider(
        {
          instantlyApiKey: "synthetic-key",
          instantlyProviderExecutionEnabled: false,
        },
        vi.fn(),
      ),
    ).toBeNull();
  });

  it("constructs only the reviewed day-control capabilities without I/O", () => {
    const fetchApi = vi.fn();
    const provider = createSendingDayProvider(
      {
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
      },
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
      config: {
        instantlyProviderExecutionEnabled: false,
        sendingReleaseEnabled: false,
      },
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

  it.each(["pause", "halt"] as const)(
    "recovers an exact %s settlement without a second provider call",
    async (transitionKind) => {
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
          transitionKind,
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
          transitionKind,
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
          transitionKind,
        }),
      ).resolves.toMatchObject({ command: "pause", outcome: "complete" });
      expect(readSettlement).toHaveBeenCalledOnce();
      expect(pauseCampaign).not.toHaveBeenCalled();
    },
  );

  it.each(["pause", "halt"] as const)(
    "does not confirm %s from a different paused provider campaign",
    async (transitionKind) => {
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
          transitionKind,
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
      const request = {
        providerCampaignId: id(1),
        requestOutboxId: id(13),
        caller: transitionKind,
        correlationId: id(3),
      };
      const settleSendingDayControl = vi.fn(async (input) => ({
        outcome: "settled" as const,
        receipt: {
          intent: input.intent,
          fence: input.fence,
          observation: input.observation,
          projection: "evidence_only" as const,
        },
      }));
      const deniedRelease = {
        admit: vi.fn(async () => ({
          outcome: "denied" as const,
          reason: "authorization_revoked" as const,
        })),
      };
      const store = {
        loadSendingDayCommand: vi.fn(async () => ({
          outcome: "ready" as const,
          providerCampaignId: id(1),
          transitionId: id(2),
          transitionKind,
        })),
        loadPauseSendingDayControl: vi.fn(async () => ({
          outcome: "control" as const,
          request,
          intent,
          source: {
            externalId: id(20),
            mailboxEmail: "sender@example.com",
          },
          safety: null,
        })),
        claimSendingDayControl: vi.fn(async () => ({
          outcome: "claimed" as const,
          intent,
          fence,
          mode: "perform" as const,
        })),
        recheckSendingDayControl: vi.fn(async () => ({
          outcome: "ready" as const,
          intent,
          fence,
          checkedAt: now.valueOf(),
          validUntil: now.valueOf() + 30_000,
          headOrdinal: 1,
          desiredGeneration: 2,
          predecessorUnresolved: false,
          dayControl: null,
          configurationWindow: null,
        })),
        settleSendingDayControl,
        readSendingDayControlSettlement: vi.fn(async () => ({
          outcome: "unavailable" as const,
        })),
      } as unknown as SendingDayAuthorizationDatabaseStore;
      const runner = createProviderCampaignControlRunner({
        store,
        releaseAdmission: deniedRelease,
        provider: {
          pauseCampaign: vi.fn(async () => {
            throw new Error("provider response lost");
          }),
          updateCampaignSequence: vi.fn(),
          configureCampaignDay: vi.fn(),
          activateCampaign: vi.fn(),
          readCampaign: vi.fn(async () => ({
            outcome: "accepted" as const,
            value: {
              id: id(21),
              name: `provena:${intent.campaignId}:${intent.sendingInboxId}`,
              status: "paused" as const,
              rawStatus: 2,
              mailboxEmails: ["sender@example.com"],
              dailyLimit: null,
              dailyMaxLeads: null,
              day: null,
              stopOnReply: null,
              openTracking: null,
              linkTracking: null,
              unsubscribeHeader: null,
              sequences: null,
            },
          })),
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
          priorUnknownSettlement: null,
          transitionKind,
        }),
      ).resolves.toMatchObject({ command: "pause", outcome: "retry" });
      expect(settleSendingDayControl).toHaveBeenCalledWith(
        expect.objectContaining({
          observation: expect.objectContaining({
            resolution: "ambiguous",
            reason: "readback_unknown",
          }),
        }),
      );
      expect(deniedRelease.admit).not.toHaveBeenCalled();
    },
  );
});
