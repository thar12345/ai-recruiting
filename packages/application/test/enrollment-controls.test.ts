import { describe, expect, it, vi } from "vitest";

import type {
  EnrollmentControlStore,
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
const effectToken = id("6");
const now = new Date("2026-09-08T14:00:00.000Z");

function claimed(
  kind: "resume" | "stop" = "stop",
): Extract<
  Awaited<ReturnType<EnrollmentControlStore["claimEnrollmentControl"]>>,
  { outcome: "claimed" }
> {
  return {
    cause: "suppression",
    claimMode: "perform",
    controlGeneration: 1,
    controlRequestId: id("7"),
    correlationId,
    effectClaimToken: effectToken,
    effectGeneration: 1,
    kind,
    leadEmail: "person@example.test",
    outcome: "claimed",
    ownerGeneration: 1,
    providerCampaignExternalId: "provider-campaign-1",
    providerCampaignId,
    providerConnectionId,
    transitionId,
  };
}

function store(): EnrollmentControlStore {
  return {
    admit: vi.fn().mockResolvedValue({
      outcome: "admitted",
      admissionId: id("8"),
    }),
    claimEnrollmentControl: vi.fn().mockResolvedValue(claimed()),
    listEnrollmentControlOperatorAttention: vi.fn().mockResolvedValue([]),
    listEnrollmentControlRecovery: vi.fn().mockResolvedValue([]),
    markEnrollmentControlDispatched: vi.fn().mockResolvedValue("dispatched"),
    recordEnrollmentControlFailure: vi.fn().mockResolvedValue("retry"),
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
    resumeLead: vi.fn().mockResolvedValue({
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
  it.each(["authorization_expired", "authorization_revoked"] as const)(
    "does not resume a lead when release authority is %s",
    async (reason) => {
      const targetStore = store();
      vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue(
        claimed("resume"),
      );
      vi.mocked(targetStore.admit).mockResolvedValue({
        outcome: "denied",
        reason,
      });
      const targetProvider = provider();

      await expect(
        processEnrollmentControl(
          {
            clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
            provider: targetProvider,
            store: targetStore,
          },
          { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
        ),
      ).resolves.toEqual({
        outcome: "blocked",
        reasonCode: `release_authority_${reason}`,
      });

      expect(
        targetStore.markEnrollmentControlDispatched,
      ).not.toHaveBeenCalled();
      expect(targetProvider.resumeLead).not.toHaveBeenCalled();
      expect(targetProvider.listLeads).not.toHaveBeenCalled();
      expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
        claimToken,
        transitionId,
      });
    },
  );

  it("keeps Stop operable after release authority is revoked", async () => {
    const targetStore = store();
    vi.mocked(targetStore.admit).mockResolvedValue({
      outcome: "denied",
      reason: "authorization_revoked",
    });
    const targetProvider = provider();

    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({ outcome: "settled", reasonCode: "stopped" });

    expect(targetStore.admit).not.toHaveBeenCalled();
    expect(targetProvider.stopLead).toHaveBeenCalledTimes(1);
  });

  it("admits Resume before marking it dispatched and calling the provider", async () => {
    const targetStore = store();
    const order: string[] = [];
    vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue(
      claimed("resume"),
    );
    vi.mocked(targetStore.admit).mockImplementation(async () => {
      order.push("admit");
      return { outcome: "admitted" };
    });
    vi.mocked(targetStore.markEnrollmentControlDispatched).mockImplementation(
      async () => {
        order.push("mark");
        return "dispatched";
      },
    );
    vi.mocked(targetStore.settleEnrollmentControl).mockResolvedValue({
      outcome: "resumed",
      unconfirmedAttempts: 0,
    });
    const targetProvider = provider();
    vi.mocked(targetProvider.resumeLead).mockImplementation(async () => {
      order.push("resume");
      return { outcome: "accepted", value: { acknowledged: true } };
    });

    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({ outcome: "settled", reasonCode: "resumed" });

    expect(order).toEqual(["admit", "mark", "resume"]);
  });

  it("stops, reads back, and settles under the exact claim", async () => {
    const targetStore = store();
    const targetProvider = provider();

    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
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
          provider: provider(),
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({ outcome: "retry", reasonCode: "unconfirmed" });
    expect(targetStore.releaseEnrollmentControlClaim).not.toHaveBeenCalled();
  });

  it("fails closed without configuration before taking a database claim", async () => {
    const targetStore = store();
    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          provider: null,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({
      outcome: "unavailable",
      reasonCode: "provider_not_configured",
    });
    expect(targetStore.claimEnrollmentControl).not.toHaveBeenCalled();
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
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-2" },
      ),
    ).resolves.toEqual({ outcome: "in_flight", reasonCode: null });
    expect(targetProvider.stopLead).not.toHaveBeenCalled();
  });

  it("does not touch the provider while an ordinal predecessor is unresolved", async () => {
    const targetStore = store();
    vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue({
      outcome: "predecessor_unresolved",
    });
    const targetProvider = provider();

    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-2" },
      ),
    ).resolves.toEqual({
      outcome: "retry",
      reasonCode: "predecessor_unresolved",
    });
    expect(targetProvider.stopLead).not.toHaveBeenCalled();
  });

  it("performs readback only when an expired or terminal effect is reconciled", async () => {
    const targetStore = store();
    vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue({
      cause: "suppression",
      claimMode: "reconcile",
      controlGeneration: 1,
      controlRequestId: id("7"),
      correlationId,
      effectClaimToken: effectToken,
      effectGeneration: 2,
      kind: "stop",
      leadEmail: "person@example.test",
      outcome: "claimed",
      ownerGeneration: 2,
      providerCampaignExternalId: "provider-campaign-1",
      providerCampaignId,
      providerConnectionId,
      transitionId,
    });
    const targetProvider = provider();

    await processEnrollmentControl(
      {
        clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
        provider: targetProvider,
        store: targetStore,
      },
      { claimToken, effectToken, now, transitionId, workerId: "worker-2" },
    );

    expect(targetStore.markEnrollmentControlDispatched).not.toHaveBeenCalled();
    expect(targetProvider.stopLead).not.toHaveBeenCalled();
    expect(targetProvider.listLeads).toHaveBeenCalledTimes(1);
  });

  it("does not record a second failure when dispatch atomically defers Resume", async () => {
    const targetStore = store();
    vi.mocked(targetStore.markEnrollmentControlDispatched).mockResolvedValue(
      "ineligible",
    );
    const targetProvider = provider();

    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-2" },
      ),
    ).resolves.toEqual({ outcome: "blocked", reasonCode: "ineligible" });
    expect(targetStore.recordEnrollmentControlFailure).not.toHaveBeenCalled();
    expect(targetProvider.stopLead).not.toHaveBeenCalled();
  });

  it("releases an exact queue/effect claim after a retryable rejection", async () => {
    const targetStore = store();
    const targetProvider = provider();
    vi.mocked(targetProvider.stopLead).mockResolvedValue({
      errorCode: "temporary",
      kind: "transient",
      outcome: "rejected",
      retryable: true,
    });

    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-2" },
      ),
    ).resolves.toEqual({
      outcome: "retry",
      reasonCode: "provider_rejected_retryable",
    });
    expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
      claimToken,
      transitionId,
    });
  });

  it("records a permanent Stop rejection for operator handling", async () => {
    const targetStore = store();
    vi.mocked(targetStore.recordEnrollmentControlFailure).mockResolvedValue(
      "operator_required",
    );
    const targetProvider = provider();
    vi.mocked(targetProvider.stopLead).mockResolvedValue({
      errorCode: "permanent",
      kind: "permanent",
      outcome: "rejected",
      retryable: false,
    });

    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date("2026-09-08T14:00:01.000Z") },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-2" },
      ),
    ).resolves.toEqual({
      outcome: "blocked",
      reasonCode: "operator_required",
    });
    expect(targetStore.recordEnrollmentControlFailure).toHaveBeenCalledWith({
      claimToken,
      errorCode: "provider_rejected_permanently",
      permanent: true,
      transitionId,
    });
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
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-2" },
      ),
    ).resolves.toEqual({ outcome: "blocked", reasonCode: "ineligible" });
    expect(targetProvider.stopLead).not.toHaveBeenCalled();
  });
});
