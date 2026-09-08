import { describe, expect, it, vi } from "vitest";

import type {
  EnrollmentControlStore,
  ProviderIdempotencyPort,
  SendingCampaignPort,
} from "../src/index.ts";
import { processEnrollmentControl } from "../src/enrollment-controls.ts";

const id = (suffix: string) =>
  `47000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const transitionId = id("1");
const providerCampaignId = id("2");
const providerConnectionId = id("3");
const correlationId = id("4");
const claimToken = id("5");
const now = new Date("2026-09-08T14:00:00.000Z");

function idempotency(): ProviderIdempotencyPort {
  return {
    claim: vi.fn().mockResolvedValue({ outcome: "claimed" }),
    complete: vi.fn().mockResolvedValue(undefined),
    fail: vi.fn().mockResolvedValue(undefined),
    markAmbiguous: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined),
  };
}

function store(): EnrollmentControlStore {
  return {
    claimEnrollmentControl: vi.fn().mockResolvedValue({
      cause: "suppression",
      controlGeneration: 1,
      correlationId,
      kind: "stop",
      leadEmail: "person@example.test",
      outcome: "claimed",
      providerCampaignExternalId: "provider-campaign-1",
      providerCampaignId,
      providerConnectionId,
      transitionId,
    }),
    markEnrollmentControlDispatched: vi.fn().mockResolvedValue("dispatched"),
    releaseEnrollmentControlClaim: vi.fn().mockResolvedValue("released"),
    settleEnrollmentControl: vi
      .fn()
      .mockResolvedValue({ outcome: "stopped", unconfirmedAttempts: 0 }),
  };
}

function provider(): SendingCampaignPort {
  return {
    provider: "instantly",
    stopLead: vi.fn().mockResolvedValue({
      outcome: "accepted",
      value: { acknowledged: true },
    }),
    listLeads: vi.fn().mockResolvedValue({
      outcome: "accepted",
      value: {
        items: [
          {
            campaignId: "provider-campaign-1",
            email: "person@example.test",
            enrollmentId: transitionId,
            id: "provider-lead-1",
            interestStatus: -1,
            lastStep: null,
            rawStatus: 1,
            replyCount: 0,
            status: "active",
          },
        ],
        nextCursor: null,
        pagination: "exhausted",
      },
    }),
  } as unknown as SendingCampaignPort;
}

describe("processEnrollmentControl", () => {
  it("stops, reads back, and settles under the exact claim", async () => {
    const targetStore = store();
    const targetProvider = provider();

    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          idempotency: idempotency(),
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({ outcome: "settled", reasonCode: "stopped" });
    expect(targetStore.markEnrollmentControlDispatched).toHaveBeenCalledWith({
      claimToken,
      transitionId,
    });
    expect(targetProvider.stopLead).toHaveBeenCalledTimes(1);
    expect(targetStore.settleEnrollmentControl).toHaveBeenCalledWith(
      expect.objectContaining({
        claimToken,
        controlGeneration: 1,
        readback: expect.objectContaining({
          observedAt: new Date("2026-09-08T14:00:01.000Z"),
        }),
        transitionId,
      }),
    );
  });

  it("releases an inconclusive settlement for immediate readback retry", async () => {
    const targetStore = store();
    vi.mocked(targetStore.settleEnrollmentControl).mockResolvedValue({
      outcome: "unconfirmed",
      unconfirmedAttempts: 1,
    });
    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          idempotency: idempotency(),
          provider: provider(),
          store: targetStore,
        },
        { claimToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({ outcome: "retry", reasonCode: "unconfirmed" });
    expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
      claimToken,
      transitionId,
    });
  });

  it("fails closed without configuration and releases only its own claim", async () => {
    const targetStore = store();
    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          idempotency: idempotency(),
          provider: null,
          store: targetStore,
        },
        { claimToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({
      outcome: "unavailable",
      reasonCode: "provider_not_configured",
    });
    expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
      claimToken,
      transitionId,
    });
    expect(targetStore.markEnrollmentControlDispatched).not.toHaveBeenCalled();
  });

  it("does not touch the provider when another worker owns the transition", async () => {
    const targetStore = store();
    vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue({
      outcome: "in_flight",
    });
    const targetProvider = provider();
    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          idempotency: idempotency(),
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, now, transitionId, workerId: "worker-2" },
      ),
    ).resolves.toEqual({ outcome: "in_flight", reasonCode: null });
    expect(targetProvider.stopLead).not.toHaveBeenCalled();
  });

  it("does not touch the provider when Resume eligibility changed before claim", async () => {
    const targetStore = store();
    vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue({
      outcome: "ineligible",
    });
    const targetProvider = provider();
    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          idempotency: idempotency(),
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, now, transitionId, workerId: "worker-2" },
      ),
    ).resolves.toEqual({ outcome: "blocked", reasonCode: "ineligible" });
    expect(targetProvider.stopLead).not.toHaveBeenCalled();
  });
});
