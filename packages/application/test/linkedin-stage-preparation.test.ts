import { describe, expect, it, vi } from "vitest";
import type { HeyReachCampaignPort } from "../src/heyreach-campaign-port.ts";
import type { ProviderIdempotencyPort } from "../src/provider-effects.ts";
import {
  prepareLinkedInStage,
  type LinkedInStageClaim,
  type LinkedInStagePreparationPort,
} from "../src/linkedin-stage-preparation.ts";
const ids = Array.from(
  { length: 15 },
  (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
);
const stage: LinkedInStageClaim = {
  outcome: "claimed" as const,
  stageId: ids[0]!,
  claimToken: ids[1]!,
  generation: 1,
  companyId: ids[2]!,
  roleId: ids[3]!,
  versionId: ids[4]!,
  senderContextId: ids[5]!,
  reviewId: ids[6]!,
  senderAccountId: ids[7]!,
  physicalSenderId: ids[8]!,
  providerConnectionId: ids[9]!,
  workspaceId: "123",
  providerAccountId: "456",
  renderingFingerprint: "a".repeat(64),
  stage: "invite",
  listName: "list",
  campaignName: "campaign",
  externalReference: ids[0]!,
  providerListId: null,
  providerCampaignId: null,
  connectionNote: "Hi {first_name}, {sender_first_name} from {company_name}.",
  recruitingMessage: "Our {role_title} role. {sender_title}",
  senderFirstName: "Synthetic",
  senderTitle: "Manager",
  roleTitle: "Engineer",
  companyName: "Example",
  effects: {
    list_create: ids[10]!,
    campaign_create: ids[11]!,
    sequence: ids[12]!,
    settings: ids[13]!,
    schedule: ids[14]!,
  },
};
function setup(overrides: Partial<LinkedInStageClaim> = {}) {
  const repository: LinkedInStagePreparationPort = {
    loadLinkedInStagePreparations: vi.fn(),
    listPendingLinkedInStageRequests: vi.fn(async () => []),
    requestLinkedInStagePreparation: vi.fn(),
    requestLinkedInStageForEnrollment: vi.fn(),
    claimLinkedInStagePreparation: vi.fn(async () => ({
      ...stage,
      ...overrides,
    })),
    authorizeLinkedInStageEffect: vi.fn(async () => ({
      outcome: "authorized" as const,
    })),
    recordLinkedInStageEffect: vi.fn(async () => ({
      outcome: "recorded" as const,
    })),
    settleLinkedInStagePreparation: vi.fn(async () => ({
      outcome: "settled" as const,
    })),
    recoverLinkedInStagePreparations: vi.fn(async () => []),
  };
  const idempotency: ProviderIdempotencyPort = {
    claim: vi.fn(async () => ({ outcome: "claimed" as const })),
    complete: vi.fn(),
    fail: vi.fn(),
    markAmbiguous: vi.fn(),
    release: vi.fn(),
  };
  const provider: HeyReachCampaignPort = {
    createEmptyList: vi.fn(async () => ({
      outcome: "accepted" as const,
      externalId: "111",
    })),
    createDraft: vi.fn(async () => ({
      outcome: "accepted" as const,
      externalId: "222",
    })),
    writeSequence: vi.fn(async () => ({
      outcome: "accepted" as const,
      externalId: "222",
    })),
    writeSettings: vi.fn(async () => ({
      outcome: "accepted" as const,
      externalId: "222",
    })),
    writeSchedule: vi.fn(async () => ({
      outcome: "accepted" as const,
      externalId: "222",
    })),
    findCreatedDraft: vi.fn(async () => ({
      state: "indeterminate" as const,
      reasonCode: "unknown",
    })),
    inspectDraft: vi.fn(async () => ({
      outcome: "matched" as const,
      campaignId: "222",
      scheduleVerification: "unavailable" as const,
    })),
  };
  const execute = () =>
    prepareLinkedInStage(
      { repository, idempotency, provider, workspaceId: "123" },
      { stageId: stage.stageId, correlationId: ids[1]! },
    );
  return { repository, idempotency, provider, execute };
}
describe("durable inactive stage preparation", () => {
  it("creates only inactive resources under five claims and prepares on an acknowledged unread schedule", async () => {
    const s = setup();
    expect(await s.execute()).toEqual({
      stageId: stage.stageId,
      outcome: "prepared" as const,
    });
    expect(s.idempotency.claim).toHaveBeenCalledTimes(5);
    expect(s.provider.createDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        providerText: "Hi {FIRST_NAME}, Synthetic from Example.",
        senderAccountId: "456",
        externalReference: stage.stageId,
      }),
      expect.anything(),
    );
    expect(s.provider.writeSequence).not.toHaveBeenCalled();
    expect(s.repository.recordLinkedInStageEffect).toHaveBeenCalledTimes(5);
    expect(
      s.repository.settleLinkedInStagePreparation,
    ).toHaveBeenLastCalledWith(
      expect.objectContaining({
        state: "prepared" as const,
        reasonCode: "configuration_verified_schedule_unread",
      }),
    );
  });
  it("records a read-back schedule as fully verified", async () => {
    const s = setup();
    vi.mocked(s.provider.inspectDraft).mockResolvedValue({
      outcome: "matched" as const,
      campaignId: "222",
      scheduleVerification: "verified" as const,
    });
    expect((await s.execute()).outcome).toBe("prepared");
    expect(
      s.repository.settleLinkedInStagePreparation,
    ).toHaveBeenLastCalledWith(
      expect.objectContaining({ reasonCode: "configuration_verified" }),
    );
  });
  it("holds lost list create without retry or name-only lookup", async () => {
    const s = setup();
    vi.mocked(s.idempotency.claim).mockResolvedValue({
      outcome: "expired_claim" as const,
    });
    expect((await s.execute()).outcome).toBe("unknown");
    expect(s.provider.createEmptyList).not.toHaveBeenCalled();
    expect(s.provider.findCreatedDraft).not.toHaveBeenCalled();
    expect(s.idempotency.markAmbiguous).toHaveBeenCalled();
  });
  it("does not call provider after original-sender authority is lost", async () => {
    const s = setup();
    vi.mocked(s.repository.authorizeLinkedInStageEffect).mockResolvedValue({
      outcome: "held" as const,
    });
    expect((await s.execute()).outcome).toBe("unknown");
    expect(s.idempotency.fail).not.toHaveBeenCalled();
    expect(s.idempotency.release).toHaveBeenCalled();
    expect(s.provider.createEmptyList).not.toHaveBeenCalled();
  });
  it("rejects workspace mismatch and token-smuggling fixed values before claiming effects", async () => {
    for (const overrides of [
      { workspaceId: "999" },
      { companyName: "Example {FIRST_NAME}" },
      { senderFirstName: null },
    ]) {
      const s = setup(overrides);
      expect((await s.execute()).outcome).toBe("blocked");
      expect(s.idempotency.claim).not.toHaveBeenCalled();
    }
  });
  it("keeps retryable provider rejection recoverable", async () => {
    const s = setup();
    vi.mocked(s.provider.createEmptyList).mockResolvedValue({
      outcome: "rejected" as const,
      errorCode: "rate_limited",
      kind: "rate_limited",
      retryable: true,
    });
    expect((await s.execute()).outcome).toBe("unknown");
    expect(s.provider.createDraft).not.toHaveBeenCalled();
  });
  it("does not advance if fenced resource recording loses the lease", async () => {
    const s = setup();
    vi.mocked(s.repository.recordLinkedInStageEffect).mockResolvedValue({
      outcome: "stale" as const,
    });
    expect((await s.execute()).outcome).toBe("stale");
    expect(s.provider.createDraft).not.toHaveBeenCalled();
  });
  it("reconciles expired campaign intent before any new create", async () => {
    const s = setup({ providerListId: "111" });
    vi.mocked(s.idempotency.claim)
      .mockResolvedValueOnce({
        outcome: "completed" as const,
        externalId: "111",
      })
      .mockResolvedValueOnce({ outcome: "expired_claim" as const });
    vi.mocked(s.provider.findCreatedDraft).mockResolvedValue({
      state: "confirmed" as const,
      externalId: "222",
      observedAt: new Date(),
    });
    await s.execute();
    expect(s.provider.findCreatedDraft).toHaveBeenCalledTimes(1);
    expect(s.provider.createDraft).not.toHaveBeenCalled();
  });
});
