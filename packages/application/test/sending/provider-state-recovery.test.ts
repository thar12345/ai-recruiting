import { describe, expect, it, vi } from "vitest";

import type {
  SendingCampaignPort,
  SendingProviderStateRecoveryStore,
} from "../../src/index.ts";
import { recoverSendingProviderState } from "../../src/index.ts";

const campaignId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";
const enrollmentId = "33333333-3333-4333-8333-333333333333";
const externalId = "44444444-4444-4444-8444-444444444444";

function store(
  overrides: Partial<SendingProviderStateRecoveryStore> = {},
): SendingProviderStateRecoveryStore {
  return {
    reconcileSequenceCompletions: vi.fn(async () => 0),
    listProviderCampaignRecoveryCandidates: vi.fn(async () => []),
    listSuppressedLeadRecoveryCandidates: vi.fn(async () => []),
    recordProviderCampaignRecovery: vi.fn(async () => ({
      heldEnrollments: 0,
      outcome: "observed" as const,
      transitionId: null,
    })),
    recordSuppressedLeadRecovery: vi.fn(async () => ({
      outcome: "observed_safe" as const,
      transitionId: null,
    })),
    ...overrides,
  };
}

function provider(
  overrides: Partial<
    Pick<SendingCampaignPort, "listLeads" | "readCampaign">
  > = {},
): Pick<SendingCampaignPort, "listLeads" | "readCampaign"> {
  return {
    listLeads: vi.fn(async () => ({
      outcome: "accepted" as const,
      value: { items: [], nextCursor: null, pagination: "exhausted" as const },
    })),
    readCampaign: vi.fn(async () => ({
      outcome: "rejected" as const,
      errorCode: "provider_http_503",
      kind: "transient" as const,
      retryable: true,
    })),
    ...overrides,
  };
}

const runInput = {
  deadline: new Date("2026-09-10T12:03:00.000Z"),
  now: () => new Date("2026-09-10T12:00:00.000Z"),
  token: () => "55555555-5555-4555-8555-555555555555",
};

describe("SND-15 provider state recovery", () => {
  it("recovers a bounded completion batch even without a provider connection", async () => {
    const recoveryStore = store({
      reconcileSequenceCompletions: vi.fn(async () => 7),
    });
    await expect(
      recoverSendingProviderState(
        { provider: null, store: recoveryStore },
        runInput,
      ),
    ).resolves.toMatchObject({ sequencesCompleted: 7 });
    expect(recoveryStore.reconcileSequenceCompletions).toHaveBeenCalledWith(
      100,
    );
    expect(
      recoveryStore.listProviderCampaignRecoveryCandidates,
    ).not.toHaveBeenCalled();
  });

  it("does not start completion recovery after the run budget expires", async () => {
    const recoveryStore = store();
    await expect(
      recoverSendingProviderState(
        { provider: null, store: recoveryStore },
        { ...runInput, deadline: runInput.now() },
      ),
    ).resolves.toMatchObject({ sequencesCompleted: 0 });
    expect(recoveryStore.reconcileSequenceCompletions).not.toHaveBeenCalled();
  });
  it("treats only definite 404 as missing and preserves outages as retries", async () => {
    const record = vi.fn(async () => ({
      heldEnrollments: 2,
      outcome: "missing_held" as const,
      transitionId: null,
    }));
    const recoveryStore = store({
      listProviderCampaignRecoveryCandidates: vi.fn(async () => [
        {
          providerCampaignId: campaignId,
          providerConnectionId: connectionId,
          providerExternalId: externalId,
        },
      ]),
      recordProviderCampaignRecovery: record,
    });
    const missing = provider({
      readCampaign: vi.fn(async () => ({
        errorCode: "provider_http_404",
        kind: "invalid_request" as const,
        outcome: "rejected" as const,
        retryable: false,
      })),
    });
    await expect(
      recoverSendingProviderState(
        { provider: missing, store: recoveryStore },
        runInput,
      ),
    ).resolves.toMatchObject({ campaignsMissing: 1, retries: 0 });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "missing", snapshot: null }),
    );

    vi.mocked(record).mockClear();
    const deferredRecord = vi.fn(async () => ({
      heldEnrollments: 0,
      outcome: "deferred" as const,
      transitionId: null,
    }));
    await expect(
      recoverSendingProviderState(
        {
          provider: provider(),
          store: {
            ...recoveryStore,
            recordProviderCampaignRecovery: deferredRecord,
          },
        },
        runInput,
      ),
    ).resolves.toMatchObject({ campaignsMissing: 0, retries: 1 });
    expect(deferredRecord).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "unavailable", snapshot: null }),
    );
  });

  it("discovers active suppressed and late-accepted leads outside open controls", async () => {
    const recover = vi.fn(async () => ({
      outcome: "stop_queued" as const,
      transitionId: "66666666-6666-4666-8666-666666666666",
    }));
    const recoveryStore = store({
      listSuppressedLeadRecoveryCandidates: vi.fn(async () => [
        {
          leadEmail: "candidate@example.invalid",
          providerCampaignId: campaignId,
          providerConnectionId: connectionId,
          providerExternalId: externalId,
          sequenceEnrollmentId: enrollmentId,
        },
      ]),
      recordSuppressedLeadRecovery: recover,
    });
    const recoveryProvider = provider({
      listLeads: vi.fn(async () => ({
        outcome: "accepted" as const,
        value: {
          items: [
            {
              campaignId: externalId,
              email: "candidate@example.invalid",
              enrollmentId,
              id: "lead-1",
              interestStatus: null,
              lastStep: null,
              rawStatus: 1,
              replyCount: 0,
              status: "active" as const,
            },
          ],
          nextCursor: null,
          pagination: "exhausted" as const,
        },
      })),
    });
    await expect(
      recoverSendingProviderState(
        { provider: recoveryProvider, store: recoveryStore },
        runInput,
      ),
    ).resolves.toMatchObject({ leadsExamined: 1, stopsQueued: 1 });
    expect(recover).toHaveBeenCalledWith(
      expect.objectContaining({
        observedState: "active",
        providerLeadId: "lead-1",
        sequenceEnrollmentId: enrollmentId,
      }),
    );
  });

  it("does not advance suppressed candidates when provider pagination is incomplete", async () => {
    const recover = vi.fn();
    const recoveryStore = store({
      listSuppressedLeadRecoveryCandidates: vi.fn(async () => [
        {
          leadEmail: "candidate@example.invalid",
          providerCampaignId: campaignId,
          providerConnectionId: connectionId,
          providerExternalId: externalId,
          sequenceEnrollmentId: enrollmentId,
        },
      ]),
      recordSuppressedLeadRecovery: recover,
    });
    const recoveryProvider = provider({
      listLeads: vi.fn(async () => ({
        errorCode: "provider_http_429",
        kind: "rate_limited" as const,
        outcome: "rejected" as const,
        retryable: true,
      })),
    });
    await expect(
      recoverSendingProviderState(
        { provider: recoveryProvider, store: recoveryStore },
        runInput,
      ),
    ).resolves.toMatchObject({ leadsExamined: 0, retries: 1 });
    expect(recover).toHaveBeenCalledWith(
      expect.objectContaining({ observedState: "unavailable" }),
    );
  });

  it("exhausts provider-sized pages before recovering a 200-lead suppression group", async () => {
    const candidates = Array.from({ length: 200 }, (_, index) => ({
      leadEmail: `candidate-${String(index)}@example.invalid`,
      providerCampaignId: campaignId,
      providerConnectionId: connectionId,
      providerExternalId: externalId,
      sequenceEnrollmentId: `enrollment-${String(index)}`,
    }));
    const recoveryStore = store({
      listSuppressedLeadRecoveryCandidates: vi.fn(async () => candidates),
    });
    const listLeads = vi.fn<SendingCampaignPort["listLeads"]>(
      async (request) => {
        if (request.limit > 100)
          return {
            outcome: "rejected",
            errorCode: "provider_request_invalid",
            kind: "invalid_request",
            retryable: false,
          };
        expect(
          recoveryStore.recordSuppressedLeadRecovery,
        ).not.toHaveBeenCalled();
        const start = request.cursor === null ? 0 : 100;
        return {
          outcome: "accepted",
          value: {
            items: candidates
              .slice(start, start + request.limit)
              .map((candidate) => ({
                campaignId: externalId,
                email: candidate.leadEmail,
                enrollmentId: candidate.sequenceEnrollmentId,
                id: `lead-${candidate.sequenceEnrollmentId}`,
                interestStatus: null,
                lastStep: null,
                rawStatus: 1,
                replyCount: 0,
                status: "active",
              })),
            nextCursor: start === 0 ? "second-page" : null,
            pagination: start === 0 ? "more" : "exhausted",
          },
        };
      },
    );

    await expect(
      recoverSendingProviderState(
        { provider: provider({ listLeads }), store: recoveryStore },
        runInput,
      ),
    ).resolves.toMatchObject({ leadsExamined: 200, retries: 0 });
    expect(listLeads).toHaveBeenCalledTimes(2);
    expect(listLeads).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "second-page", limit: 100 }),
      expect.anything(),
    );
    expect(recoveryStore.recordSuppressedLeadRecovery).toHaveBeenCalledTimes(
      200,
    );
    expect(recoveryStore.recordSuppressedLeadRecovery).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sequenceEnrollmentId: "enrollment-199",
        observedState: "active",
        providerLeadId: "lead-enrollment-199",
      }),
    );
  });

  it("does not accept a lead readback scoped to another campaign", async () => {
    const recover = vi.fn(async () => ({
      outcome: "observed_safe" as const,
      transitionId: null,
    }));
    const recoveryStore = store({
      listSuppressedLeadRecoveryCandidates: vi.fn(async () => [
        {
          leadEmail: "candidate@example.invalid",
          providerCampaignId: campaignId,
          providerConnectionId: connectionId,
          providerExternalId: externalId,
          sequenceEnrollmentId: enrollmentId,
        },
      ]),
      recordSuppressedLeadRecovery: recover,
    });
    const recoveryProvider = provider({
      listLeads: vi.fn(async () => ({
        outcome: "accepted" as const,
        value: {
          items: [
            {
              campaignId: "another-campaign",
              email: "candidate@example.invalid",
              enrollmentId,
              id: "wrong-lead",
              interestStatus: null,
              lastStep: null,
              rawStatus: 1,
              replyCount: 0,
              status: "active" as const,
            },
          ],
          nextCursor: null,
          pagination: "exhausted" as const,
        },
      })),
    });

    await recoverSendingProviderState(
      { provider: recoveryProvider, store: recoveryStore },
      runInput,
    );

    expect(recover).toHaveBeenCalledWith(
      expect.objectContaining({
        observedState: "unavailable",
        providerLeadId: null,
      }),
    );
  });
});
