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
      expect(targetProvider.listLeads).toHaveBeenCalledTimes(1);
      expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
        claimToken,
        transitionId,
      });
    },
  );

  it.each([
    [{ outcome: "unavailable", cause: "database_timeout" }, "timeout"],
    [{ outcome: "unavailable" }, "unavailable"],
  ] as const)(
    "releases a Resume without dispatch or a recorded failure when admission returns %j",
    async (admission, failure) => {
      const targetStore = store();
      vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue(
        claimed("resume"),
      );
      vi.mocked(targetStore.admit).mockResolvedValue(admission);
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
        reasonCode: `release_authority_${failure}`,
      });

      expect(targetStore.admit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ operation: "lead_resume" }),
      );
      expect(targetProvider.resumeLead).not.toHaveBeenCalled();
      expect(targetProvider.listLeads).toHaveBeenCalledTimes(1);
      expect(
        targetStore.markEnrollmentControlDispatched,
      ).not.toHaveBeenCalled();
      expect(targetStore.recordEnrollmentControlFailure).not.toHaveBeenCalled();
      expect(targetStore.settleEnrollmentControl).not.toHaveBeenCalled();
      expect(
        targetStore.releaseEnrollmentControlClaim,
      ).toHaveBeenCalledExactlyOnceWith({ claimToken, transitionId });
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

  it.each([
    ["unknown", -3],
    ["unknown", 999],
    ["bounced", -1],
  ] as const)(
    "does not certify Resume from a %s lead with provider status %i",
    async (status, rawStatus) => {
      const targetStore = store();
      vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue({
        ...claimed("resume"),
        claimMode: "reconcile",
      });
      vi.mocked(targetStore.settleEnrollmentControl).mockResolvedValue({
        outcome: "resumed",
        unconfirmedAttempts: 0,
      });
      const targetProvider = provider();
      vi.mocked(targetProvider.listLeads).mockResolvedValue({
        outcome: "accepted",
        value: {
          items: [
            {
              campaignId: "provider-campaign-1",
              email: "person@example.test",
              enrollmentId: transitionId,
              id: "provider-lead-1",
              interestStatus: null,
              lastStep: null,
              rawStatus,
              replyCount: 0,
              status,
            },
          ],
          nextCursor: null,
          pagination: "exhausted",
        },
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
      ).resolves.toEqual({
        outcome: "retry",
        reasonCode: "lead_read_unavailable",
      });

      expect(targetStore.settleEnrollmentControl).not.toHaveBeenCalled();
      expect(targetStore.recordEnrollmentControlFailure).toHaveBeenCalledWith({
        claimToken,
        errorCode: "lead_read_unavailable",
        permanent: false,
        transitionId,
      });
    },
  );

  it.each(["before dispatch", "after dispatch", "reconcile"] as const)(
    "does not resume a lead with a provider-observed reply during %s",
    async (stage) => {
      const claimMode = stage === "reconcile" ? "reconcile" : "perform";
      const targetStore = store();
      vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue({
        ...claimed("resume"),
        claimMode,
      });
      vi.mocked(targetStore.settleEnrollmentControl).mockResolvedValue({
        outcome: "resumed",
        unconfirmedAttempts: 0,
      });
      const targetProvider = provider();
      vi.mocked(targetProvider.listLeads).mockResolvedValue({
        outcome: "accepted",
        value: {
          items: [
            {
              campaignId: "provider-campaign-1",
              email: "person@example.test",
              enrollmentId: transitionId,
              id: "provider-lead-1",
              interestStatus: null,
              lastStep: null,
              rawStatus: 1,
              replyCount: 1,
              status: "active",
            },
          ],
          nextCursor: null,
          pagination: "exhausted",
        },
      });
      if (stage === "after dispatch") {
        const noReply = await provider().listLeads(
          {
            campaignId: "provider-campaign-1",
            cursor: null,
            emails: ["person@example.test"],
            limit: 100,
            previousCursors: [],
          },
          {
            correlationId,
            deadline: new Date(now.getTime() + 30_000),
            idempotencyKey: transitionId,
            providerConnectionId,
            reconciliationTag: transitionId,
          },
        );
        vi.mocked(targetProvider.listLeads).mockResolvedValueOnce(noReply);
      }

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
        outcome: stage === "before dispatch" ? "blocked" : "retry",
        reasonCode: "lead_reply_observed",
      });

      expect(targetStore.settleEnrollmentControl).not.toHaveBeenCalled();
      const dispatchedCalls = stage === "after dispatch" ? 1 : 0;
      expect(targetProvider.resumeLead).toHaveBeenCalledTimes(dispatchedCalls);
      expect(targetStore.admit).toHaveBeenCalledTimes(dispatchedCalls);
      expect(targetStore.markEnrollmentControlDispatched).toHaveBeenCalledTimes(
        dispatchedCalls,
      );
      if (stage === "before dispatch")
        expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
          claimToken,
          transitionId,
        });
      else
        expect(targetStore.recordEnrollmentControlFailure).toHaveBeenCalledWith(
          {
            claimToken,
            errorCode: "lead_reply_observed",
            permanent: false,
            transitionId,
          },
        );
    },
  );

  it("releases an undispatched Resume when its provider reply preflight is unavailable", async () => {
    const targetStore = store();
    vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue(
      claimed("resume"),
    );
    const targetProvider = provider();
    vi.mocked(targetProvider.listLeads).mockResolvedValue({
      outcome: "rejected",
      errorCode: "provider_http_503",
      kind: "transient",
      retryable: true,
    });
    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => now },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({
      outcome: "retry",
      reasonCode: "lead_read_unavailable",
    });
    expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
      claimToken,
      transitionId,
    });
    expect(targetStore.markEnrollmentControlDispatched).not.toHaveBeenCalled();
    expect(targetStore.admit).not.toHaveBeenCalled();
    expect(targetProvider.resumeLead).not.toHaveBeenCalled();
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

  it.each([
    "bounced",
    "completed",
    "unsubscribed",
    "unknown",
    "missing",
  ] as const)(
    "does not dispatch Resume when provider preflight reports %s",
    async (status) => {
      const targetStore = store();
      vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue(
        claimed("resume"),
      );
      const targetProvider = provider();
      vi.mocked(targetProvider.listLeads).mockResolvedValue({
        outcome: "accepted",
        value: {
          items:
            status === "missing"
              ? []
              : [
                  {
                    campaignId: "provider-campaign-1",
                    email: "person@example.test",
                    enrollmentId: transitionId,
                    id: "provider-lead-1",
                    interestStatus: null,
                    lastStep: null,
                    rawStatus: status === "completed" ? 3 : -1,
                    replyCount: 0,
                    status,
                  },
                ],
          nextCursor: null,
          pagination: "exhausted",
        },
      });
      await expect(
        processEnrollmentControl(
          {
            clock: { now: () => now },
            provider: targetProvider,
            store: targetStore,
          },
          { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
        ),
      ).resolves.toEqual({
        outcome: "retry",
        reasonCode: "lead_read_unavailable",
      });
      expect(targetProvider.resumeLead).not.toHaveBeenCalled();
      expect(targetStore.admit).not.toHaveBeenCalled();
      expect(
        targetStore.markEnrollmentControlDispatched,
      ).not.toHaveBeenCalled();
      expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
        claimToken,
        transitionId,
      });
    },
  );

  it("preserves legitimate Resume of a completed lead carrying the acknowledged stop interest", async () => {
    const targetStore = store();
    vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue(
      claimed("resume"),
    );
    const targetProvider = provider();
    vi.mocked(targetProvider.listLeads).mockResolvedValue({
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
            rawStatus: 3,
            replyCount: 0,
            status: "completed",
          },
        ],
        nextCursor: null,
        pagination: "exhausted",
      },
    });
    await processEnrollmentControl(
      {
        clock: { now: () => now },
        provider: targetProvider,
        store: targetStore,
      },
      { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
    );
    expect(targetProvider.resumeLead).toHaveBeenCalledTimes(1);
  });

  it("releases Resume if preflight and admission exhaust the provider deadline", async () => {
    const targetStore = store();
    vi.mocked(targetStore.claimEnrollmentControl).mockResolvedValue(
      claimed("resume"),
    );
    const targetProvider = provider();
    await expect(
      processEnrollmentControl(
        {
          clock: { now: () => new Date(now.getTime() + 30_000) },
          provider: targetProvider,
          store: targetStore,
        },
        { claimToken, effectToken, now, transitionId, workerId: "worker-1" },
      ),
    ).resolves.toEqual({
      outcome: "retry",
      reasonCode: "provider_deadline_expired_before_call",
    });
    expect(targetProvider.resumeLead).not.toHaveBeenCalled();
    expect(targetStore.markEnrollmentControlDispatched).not.toHaveBeenCalled();
    expect(targetStore.releaseEnrollmentControlClaim).toHaveBeenCalledWith({
      claimToken,
      transitionId,
    });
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
