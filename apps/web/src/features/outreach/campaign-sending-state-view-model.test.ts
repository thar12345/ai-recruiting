import { describe, expect, it } from "vitest";
import type {
  CampaignSendingState,
  ProviderCampaignLaunchProgress,
} from "@provena/application";
import {
  aggregateCampaignSendingState,
  observedProviderCampaignStop,
} from "./campaign-sending-state-view-model";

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

describe("archived campaign provider stop", () => {
  const intentAt = "2026-12-05T10:00:00.000Z";
  const transition = (
    kind: string,
    transitionState: string,
    step = "pause",
  ): NonNullable<ProviderCampaignLaunchProgress["latestTransition"]> => ({
    id: crypto.randomUUID(),
    kind: known(kind as "pause"),
    step: known(step as "pause"),
    state: known(transitionState as "pending"),
    failureCode: transitionState === "failed" ? "provider_rejected" : null,
    desiredGeneration: 2,
    createdAt: intentAt,
    settledAt: ["done", "failed", "superseded"].includes(transitionState)
      ? intentAt
      : null,
  });
  const provider = (
    overrides: Partial<ProviderCampaignLaunchProgress> & {
      launch?: string;
      observed?: string | null;
      currentGeneration?: boolean;
    } = {},
  ): ProviderCampaignLaunchProgress => {
    const {
      launch = "paused",
      observed = "paused",
      currentGeneration = true,
      ...rest
    } = overrides;
    const base = row(launch, observed);
    return {
      ...base,
      desiredGeneration: 2,
      observedGeneration: observed === null ? null : currentGeneration ? 2 : 1,
      lastReconciledAt: "2026-12-05T10:05:00.000Z",
      currentEvidence: {
        ...base.currentEvidence,
        generation: observed !== null && currentGeneration,
      },
      latestTransition: null,
      ...rest,
    };
  };
  const archived = (rows: ProviderCampaignLaunchProgress[]) =>
    aggregateCampaignSendingState({
      ...state(rows),
      campaignStatus: known("archived"),
    });

  it.each([
    [
      "Instantly Paused after a confirmed Provena pause",
      provider({ latestTransition: transition("pause", "done") }),
      "paused",
    ],
    [
      "Instantly Paused outside Provena while the launch is current",
      provider({
        launch: "live",
        latestTransition: transition("launch", "done", "activate"),
      }),
      "paused",
    ],
    [
      "Instantly Completed on the current generation",
      provider({
        launch: "live",
        observed: "stopped",
        latestTransition: transition("launch", "done", "activate"),
      }),
      "stopped",
    ],
    [
      "Instantly Completed read back after a newer unconfirmed pause",
      provider({
        launch: "live",
        observed: "stopped",
        currentGeneration: false,
        latestTransition: transition("pause", "pending"),
      }),
      "stopped",
    ],
    [
      "Instantly Completed read back after a refused pause",
      provider({
        launch: "live",
        observed: "stopped",
        currentGeneration: false,
        latestTransition: transition("pause", "failed"),
      }),
      "stopped",
    ],
  ] as const)("confirms %s", (_label, item, expected) => {
    expect(observedProviderCampaignStop(item)).toBe(expected);
    expect(archived([item])).toBe("stopped");
  });

  it("confirms only when every mailbox is Paused or Completed", () => {
    const paused = provider({ latestTransition: transition("pause", "done") });
    const completed = provider({
      launch: "live",
      observed: "stopped",
      currentGeneration: false,
      latestTransition: transition("pause", "pending"),
    });
    expect(archived([paused, completed])).toBe("stopped");
    expect(archived([paused, provider({ observed: "active" })])).toBe(
      "pausing",
    );
  });

  it.each([
    ["Instantly Active", provider({ launch: "live", observed: "active" })],
    ["a draft campaign", provider({ launch: "created", observed: "inactive" })],
    ["no provider observation", provider({ observed: null })],
    [
      "a campaign missing at Instantly",
      provider({ launch: "missing", observed: "missing" }),
    ],
    [
      "a failed launch that recovery no longer reads",
      provider({ launch: "failed" }),
    ],
    [
      "an activation in flight",
      provider({
        launch: "activating",
        latestTransition: transition("launch", "running", "activate"),
      }),
    ],
    [
      "a resume in flight",
      provider({
        launch: "resuming",
        currentGeneration: false,
        latestTransition: transition("resume", "pending", "activate"),
      }),
    ],
    [
      "a pending day authorization on the current generation",
      provider({
        launch: "live",
        latestTransition: transition("authorize_day", "pending", "activate"),
      }),
    ],
    [
      "a stale generation without a recorded intent",
      provider({ currentGeneration: false }),
    ],
    [
      "a stale generation whose newest intent could resume sending",
      provider({
        currentGeneration: false,
        latestTransition: transition("resume", "failed", "activate"),
      }),
    ],
    [
      "a readback older than the newest pause",
      provider({
        launch: "live",
        observed: "stopped",
        currentGeneration: false,
        lastReconciledAt: "2026-12-05T09:55:00.000Z",
        latestTransition: transition("pause", "pending"),
      }),
    ],
    [
      "a stale generation never read back",
      provider({
        launch: "live",
        observed: "stopped",
        currentGeneration: false,
        lastReconciledAt: null,
        latestTransition: transition("pause", "pending"),
      }),
    ],
  ])("keeps waiting for %s", (_label, item) => {
    expect(observedProviderCampaignStop(item)).toBeNull();
    expect(archived([item])).toBe("pausing");
  });

  it("does not confirm an ambiguous provider transition", () => {
    const item = provider({
      launch: "live",
      observed: "stopped",
      currentGeneration: false,
      latestTransition: transition("pause", "ambiguous"),
    });
    expect(observedProviderCampaignStop(item)).toBeNull();
    expect(archived([item])).toBe("waiting_for_evidence");
  });

  it("does not confirm unknown provider vocabulary", () => {
    const item = provider({
      observedState: { kind: "unknown", raw: "archived_by_provider" },
    });
    expect(observedProviderCampaignStop(item)).toBeNull();
    expect(archived([item])).toBe("unknown");
  });
});
