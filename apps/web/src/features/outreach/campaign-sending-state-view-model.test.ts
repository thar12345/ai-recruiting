import { describe, expect, it } from "vitest";
import type {
  CampaignSendingState,
  ProviderCampaignLaunchProgress,
} from "@provena/application";
import { aggregateCampaignSendingState } from "./campaign-sending-state-view-model";

const known = <T extends string>(value: T) => ({
  kind: "known" as const,
  value,
});
const row = (
  launchState: string,
  observedState: string | null = "inactive",
): ProviderCampaignLaunchProgress => ({
  id: crypto.randomUUID(),
  sendingInboxId: crypto.randomUUID(),
  mailboxEmail: "sender@example.com",
  launchState: known(launchState as "queued"),
  serializedVersion: null,
  desiredGeneration: 1,
  desiredState: known("active"),
  observedGeneration: observedState === null ? null : 1,
  observedState:
    observedState === null ? null : known(observedState as "inactive"),
  lastReconciledAt: null,
  mailboxHealthHalt: null,
  currentEvidence: {
    generation: observedState !== null,
    serializedVersion: true,
    authorizationWindow: false,
  },
  authorization: {
    state: known("unverified"),
    ledgerDay: null,
    transitionId: null,
    confirmedDailyLimit: null,
    windowStartAt: null,
    windowEndAt: null,
    confirmedAt: null,
  },
  latestTransition: null,
});
const state = (
  rows: ProviderCampaignLaunchProgress[],
  campaignId: string | null = crypto.randomUUID(),
): CampaignSendingState => ({
  roleId: crypto.randomUUID(),
  campaignId,
  campaignStatus: known("launched"),
  currentVersionId: crypto.randomUUID(),
  launchedVersionId: crypto.randomUUID(),
  observedAt: new Date().toISOString(),
  sendingApprovalRecorded: true,
  providerCampaigns: rows,
});

describe("campaign Sending aggregate", () => {
  it("explains a queued campaign without recorded approval", () => {
    expect(
      aggregateCampaignSendingState({
        ...state([row("created")]),
        sendingApprovalRecorded: false,
      }),
    ).toBe("approval_required");
  });

  it("does not equate local launch or absent rows with provider success", () => {
    expect(aggregateCampaignSendingState(state([], null))).toBe("not_launched");
    expect(aggregateCampaignSendingState(state([]))).toBe("missing");
  });
  it("requires exact active observation and confirmed authorization for Live", () => {
    const live = {
      ...row("live", "active"),
      authorization: {
        ...row("live").authorization,
        state: known("confirmed"),
      },
      currentEvidence: {
        generation: true,
        serializedVersion: true,
        authorizationWindow: true,
      },
    };
    expect(aggregateCampaignSendingState(state([live]))).toBe("live");
    expect(
      aggregateCampaignSendingState(state([live, row("activating")])),
    ).toBe("partially_live");
  });
  it.each([
    ["pausing", row("pausing")],
    ["resuming", row("resuming")],
    ["failed", row("failed")],
    ["missing", row("missing", "missing")],
    ["stopped", row("stopped", "stopped")],
  ] as const)("derives %s without inventing evidence", (expected, provider) => {
    expect(aggregateCampaignSendingState(state([provider]))).toBe(expected);
  });
  it("preserves ambiguous readback and scheduled window truth", () => {
    const ambiguous = {
      ...row("activating"),
      latestTransition: {
        id: crypto.randomUUID(),
        kind: known("launch"),
        step: known("activate"),
        state: known("ambiguous"),
        failureCode: null,
        desiredGeneration: 1,
        createdAt: new Date().toISOString(),
        settledAt: null,
      },
    };
    expect(aggregateCampaignSendingState(state([ambiguous]))).toBe(
      "waiting_for_evidence",
    );
    const scheduled = {
      ...row("created"),
      authorization: {
        ...row("created").authorization,
        state: known("waiting_window"),
      },
    };
    expect(aggregateCampaignSendingState(state([scheduled]))).toBe("scheduled");
  });
  it("distinguishes a Role pause from a mailbox health halt", () => {
    const pausedProvider = row("paused", "paused");
    expect(
      aggregateCampaignSendingState({
        ...state([pausedProvider]),
        campaignStatus: known("paused"),
      }),
    ).toBe("paused");
    expect(aggregateCampaignSendingState(state([pausedProvider]))).toBe(
      "not_sending",
    );
  });

  it("refuses stale Live evidence and unknown transition vocabulary", () => {
    const live = {
      ...row("live", "active"),
      authorization: {
        ...row("live").authorization,
        state: known("confirmed"),
      },
      currentEvidence: {
        generation: true,
        serializedVersion: false,
        authorizationWindow: true,
      },
    };
    expect(aggregateCampaignSendingState(state([live]))).toBe("launching");
    expect(
      aggregateCampaignSendingState(
        state([
          {
            ...live,
            latestTransition: {
              id: crypto.randomUUID(),
              kind: { kind: "unknown", raw: "future" },
              step: known("activate"),
              state: known("running"),
              failureCode: null,
              desiredGeneration: 1,
              createdAt: new Date().toISOString(),
              settledAt: null,
            },
          },
        ]),
      ),
    ).toBe("unknown");
  });
});
