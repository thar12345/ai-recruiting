import { beforeEach, describe, expect, it, vi } from "vitest";
import { ensureProviderCampaignDayAuthorization } from "@provena/application";
import type { SendingDayAuthorizationDatabaseStore } from "@provena/database";

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  ensureProviderCampaignDayAuthorization: vi.fn(),
}));

import { providerCampaignControlRetries } from "../inngest/provider-campaign-control";
import { createProviderCampaignControlRunner } from "./sending-day-control";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const intent: Extract<
  Awaited<ReturnType<typeof ensureProviderCampaignDayAuthorization>>,
  { outcome: "control_result" }
>["intent"] = {
  requestId: id(1),
  providerCampaignId: id(2),
  campaignId: id(3),
  roleId: id(4),
  companyId: id(5),
  sendingInboxId: id(6),
  providerConnectionId: id(7),
  controlOrdinal: 1,
  desiredGeneration: 3,
  subject: {
    kind: "provider_campaign_transition",
    id: id(8),
    transitionKind: "resume",
  },
  operation: "activate",
  requestHash: "a".repeat(64),
};

function fixture() {
  const store = {
    loadNextSendingDayControl:
      vi.fn<
        SendingDayAuthorizationDatabaseStore["loadNextSendingDayControl"]
      >(),
    settleSendingDayControl:
      vi.fn<SendingDayAuthorizationDatabaseStore["settleSendingDayControl"]>(),
    claimSendingDayControl:
      vi.fn<SendingDayAuthorizationDatabaseStore["claimSendingDayControl"]>(),
    recheckSendingDayControl:
      vi.fn<SendingDayAuthorizationDatabaseStore["recheckSendingDayControl"]>(),
    readSendingDayControlSettlement:
      vi.fn<
        SendingDayAuthorizationDatabaseStore["readSendingDayControlSettlement"]
      >(),
    loadPauseSendingDayControl:
      vi.fn<
        SendingDayAuthorizationDatabaseStore["loadPauseSendingDayControl"]
      >(),
    loadSendingDayCommand: vi
      .fn<SendingDayAuthorizationDatabaseStore["loadSendingDayCommand"]>()
      .mockResolvedValue({
        outcome: "ready",
        providerCampaignId: id(2),
        transitionId: id(8),
        transitionKind: "resume",
      }),
    listSendingDayRenewals: vi
      .fn<SendingDayAuthorizationDatabaseStore["listSendingDayRenewals"]>()
      .mockResolvedValue([{ providerCampaignId: id(2), transitionId: id(8) }]),
    failSendingDayCommand: vi
      .fn<SendingDayAuthorizationDatabaseStore["failSendingDayCommand"]>()
      .mockResolvedValue("failed"),
  } satisfies SendingDayAuthorizationDatabaseStore;
  const runner = createProviderCampaignControlRunner({
    store,
    provider: {
      pauseCampaign: vi.fn(),
      updateCampaignSequence: vi.fn(),
      configureCampaignDay: vi.fn(),
      activateCampaign: vi.fn(),
      readCampaign: vi.fn(),
    },
    sanitizer: { sanitizeBody: () => ({ ok: false, refusals: [] }) },
  });
  const execute = (attempt: number) =>
    runner.execute({
      attempt,
      command: "resume",
      transitionKind: "resume",
      priorUnknownSettlement: null,
      envelope: {
        candidacyId: null,
        causationId: null,
        companyId: id(5),
        roleId: id(4),
        correlationId: id(9),
        outboxEventId: id(10),
        recordId: id(8),
        schemaVersion: 1,
      },
    });
  return { runner, store, execute };
}

describe("sending-day authorization holds", () => {
  beforeEach(() =>
    vi.mocked(ensureProviderCampaignDayAuthorization).mockReset(),
  );

  it.each([0, providerCampaignControlRetries])(
    "leaves a pre-window activation pending without failing it at attempt %s",
    async (attempt) => {
      vi.mocked(ensureProviderCampaignDayAuthorization).mockResolvedValue({
        outcome: "control_result",
        intent,
        result: { outcome: "blocked", reason: "day_authorization_required" },
      });
      const f = fixture();
      await expect(f.execute(attempt)).resolves.toMatchObject({
        command: "resume",
        outcome: "blocked",
        failureCode: null,
      });
      expect(f.store.failSendingDayCommand).not.toHaveBeenCalled();
    },
  );

  it("revisits a held authorization in later renewal runs", async () => {
    vi.mocked(ensureProviderCampaignDayAuthorization)
      .mockResolvedValueOnce({
        outcome: "control_result",
        intent,
        result: { outcome: "blocked", reason: "day_authorization_required" },
      })
      .mockResolvedValueOnce({ outcome: "complete" });
    const f = fixture();
    for (const now of ["2026-10-21T12:00:00Z", "2026-10-21T13:00:00Z"]) {
      await expect(
        f.runner.renew({
          attempt: providerCampaignControlRetries,
          batchSize: 100,
          correlationId: id(9),
          now: new Date(now),
          priorUnknownSettlement: null,
        }),
      ).resolves.toMatchObject({ outcome: "complete", failureCode: null });
    }
    expect(ensureProviderCampaignDayAuthorization).toHaveBeenCalledTimes(2);
    expect(f.store.failSendingDayCommand).not.toHaveBeenCalled();
  });

  it.each([
    { operation: "activate", reason: "in_flight" },
    { operation: "configure_day", reason: "day_authorization_required" },
  ] as const)(
    "preserves retries for $operation / $reason",
    async ({ operation, reason }) => {
      vi.mocked(ensureProviderCampaignDayAuthorization).mockResolvedValue({
        outcome: "control_result",
        intent: {
          ...intent,
          operation,
          subject: {
            kind: "provider_campaign_transition",
            id: id(8),
            transitionKind:
              operation === "activate" ? "resume" : "authorize_day",
          },
        },
        result: { outcome: "blocked", reason },
      });
      const f = fixture();
      await expect(f.execute(0)).resolves.toMatchObject({ outcome: "retry" });
      expect(f.store.failSendingDayCommand).not.toHaveBeenCalled();
      await expect(
        f.execute(providerCampaignControlRetries),
      ).resolves.toMatchObject({
        outcome: "failed",
        failureCode: "provider_unavailable",
      });
      expect(f.store.failSendingDayCommand).toHaveBeenCalledExactlyOnceWith(
        id(8),
        "provider_unavailable",
      );
    },
  );
});
