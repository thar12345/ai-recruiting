import { describe, expect, it } from "vitest";
import {
  parseCampaignSendingState,
  parseCampaignSendingStateQuery,
} from "../src/campaign-sending-state.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const query = { actorMemberId: id(1), actorAuthUserId: id(2), roleId: id(3) };
const provider = {
  id: id(5),
  sendingInboxId: id(6),
  mailboxEmail: "sender@example.com",
  launchState: "live",
  serializedVersion: { id: id(7), number: 2 },
  desiredGeneration: 4,
  desiredState: "active",
  observedGeneration: 4,
  observedState: "active",
  lastReconciledAt: "2026-09-10T12:00:00.000Z",
  lastStatusReadAt: "2026-09-10T12:00:00.000Z",
  mailboxHealthHalt: null,
  currentEvidence: {
    generation: true,
    serializedVersion: true,
    authorizationWindow: true,
    statusReadback: true,
  },
  authorization: {
    state: "confirmed",
    ledgerDay: "2026-09-10",
    transitionId: id(8),
    confirmedDailyLimit: 15,
    windowStartAt: "2026-09-10T13:00:00.000Z",
    windowEndAt: "2026-09-10T14:00:00.000Z",
    confirmedAt: "2026-09-10T12:30:00.000Z",
  },
  latestTransition: {
    id: id(9),
    kind: "launch",
    step: "activate",
    state: "done",
    failureCode: null,
    desiredGeneration: 4,
    createdAt: "2026-09-10T11:00:00.000Z",
    settledAt: "2026-09-10T11:30:00.000Z",
  },
};
const loaded = {
  outcome: "loaded",
  roleId: id(3),
  campaignId: id(4),
  campaignStatus: "launched",
  currentVersionId: id(7),
  launchedVersionId: id(7),
  observedAt: "2026-09-10T12:00:00.000Z",
  sendingApprovalRecorded: true,
  providerCampaigns: [provider],
};

describe("campaign Sending state contract", () => {
  it.each([undefined, null, "true", 1])(
    "rejects unreadable approval %s",
    (approval) => {
      expect(
        parseCampaignSendingState(
          { ...loaded, sendingApprovalRecorded: approval },
          query,
        ).kind,
      ).toBe("unavailable");
    },
  );

  it("parses exact launch, generation, serialization, window, and transition truth", () => {
    const result = parseCampaignSendingState(loaded, query);
    expect(result).toMatchObject({
      kind: "available",
      value: {
        campaignStatus: { kind: "known", value: "launched" },
        providerCampaigns: [
          {
            launchState: { kind: "known", value: "live" },
            authorization: { state: { kind: "known", value: "confirmed" } },
            latestTransition: { state: { kind: "known", value: "done" } },
          },
        ],
      },
    });
  });

  it("carries whether a mapped status readback is current", () => {
    const result = parseCampaignSendingState(
      {
        ...loaded,
        providerCampaigns: [
          {
            ...provider,
            currentEvidence: {
              ...provider.currentEvidence,
              statusReadback: false,
            },
          },
        ],
      },
      query,
    );
    expect(result).toMatchObject({
      kind: "available",
      value: {
        providerCampaigns: [{ currentEvidence: { statusReadback: false } }],
      },
    });
  });

  it.each([
    [
      "missing",
      { generation: true, serializedVersion: true, authorizationWindow: true },
    ],
    ["not boolean", { ...provider.currentEvidence, statusReadback: "true" }],
  ])("rejects %s status readback evidence", (_label, currentEvidence) => {
    expect(
      parseCampaignSendingState(
        { ...loaded, providerCampaigns: [{ ...provider, currentEvidence }] },
        query,
      ).kind,
    ).toBe("unavailable");
  });

  it("carries when Instantly last reported a mapped status, including never", () => {
    const never = parseCampaignSendingState(
      {
        ...loaded,
        providerCampaigns: [
          {
            ...provider,
            lastStatusReadAt: null,
            currentEvidence: {
              ...provider.currentEvidence,
              statusReadback: false,
            },
          },
        ],
      },
      query,
    );
    expect(never).toMatchObject({
      kind: "available",
      value: { providerCampaigns: [{ lastStatusReadAt: null }] },
    });
    expect(parseCampaignSendingState(loaded, query)).toMatchObject({
      kind: "available",
      value: {
        providerCampaigns: [{ lastStatusReadAt: provider.lastStatusReadAt }],
      },
    });
  });

  it.each([
    [
      "missing",
      Object.fromEntries(
        Object.entries(provider).filter(([key]) => key !== "lastStatusReadAt"),
      ),
    ],
    ["not a timestamp", { ...provider, lastStatusReadAt: "yesterday" }],
    [
      "absent under current readback evidence",
      { ...provider, lastStatusReadAt: null },
    ],
  ])("rejects a %s Instantly read time", (_label, row) => {
    expect(
      parseCampaignSendingState({ ...loaded, providerCampaigns: [row] }, query)
        .kind,
    ).toBe("unavailable");
  });

  it("retains forward unknown states and explicit missing or ambiguous evidence", () => {
    const unknown = parseCampaignSendingState(
      {
        ...loaded,
        providerCampaigns: [
          {
            ...provider,
            launchState: "future_state",
            observedState: "missing",
            latestTransition: {
              ...provider.latestTransition,
              state: "ambiguous",
              failureCode: null,
              settledAt: null,
            },
          },
        ],
      },
      query,
    );
    expect(unknown).toMatchObject({
      kind: "available",
      value: {
        providerCampaigns: [
          {
            launchState: { kind: "unknown", raw: "future_state" },
            observedState: { kind: "known", value: "missing" },
            latestTransition: { state: { kind: "known", value: "ambiguous" } },
          },
        ],
      },
    });
  });

  it("retains a future transition state without guessing whether it is terminal", () => {
    const result = parseCampaignSendingState(
      {
        ...loaded,
        providerCampaigns: [
          {
            ...provider,
            latestTransition: {
              ...provider.latestTransition,
              state: "provider_settled_future",
              settledAt: "2026-09-10T11:30:00.000Z",
            },
          },
        ],
      },
      query,
    );
    expect(result).toMatchObject({
      kind: "available",
      value: {
        providerCampaigns: [
          {
            latestTransition: {
              state: { kind: "unknown", raw: "provider_settled_future" },
            },
          },
        ],
      },
    });
  });

  it("distinguishes a missing Role from a Role with no campaign or provider rows", () => {
    expect(
      parseCampaignSendingState({ outcome: "role_not_found" }, query),
    ).toEqual({ kind: "not_found" });
    expect(
      parseCampaignSendingState(
        {
          ...loaded,
          campaignId: null,
          campaignStatus: null,
          currentVersionId: null,
          launchedVersionId: null,
          providerCampaigns: [],
        },
        query,
      ),
    ).toMatchObject({
      kind: "available",
      value: { campaignId: null, providerCampaigns: [] },
    });
  });

  it.each([
    { ...loaded, roleId: id(99) },
    { ...loaded, extra: true },
    { ...loaded, providerCampaigns: [{ ...provider, observedGeneration: 0 }] },
    {
      ...loaded,
      providerCampaigns: [
        { ...provider, observedGeneration: null, observedState: "active" },
      ],
    },
    {
      ...loaded,
      providerCampaigns: [
        {
          ...provider,
          currentEvidence: { ...provider.currentEvidence, generation: true },
          observedGeneration: 3,
        },
      ],
    },
    {
      ...loaded,
      providerCampaigns: [
        {
          ...provider,
          mailboxHealthHalt: {
            haltedAt: "not-a-time",
            reason: "bounce_rate",
            waitingCandidateCount: 1,
          },
        },
      ],
    },
    {
      ...loaded,
      providerCampaigns: [
        {
          ...provider,
          authorization: { ...provider.authorization, ledgerDay: "today" },
        },
      ],
    },
    {
      ...loaded,
      providerCampaigns: [
        {
          ...provider,
          latestTransition: {
            ...provider.latestTransition,
            failureCode: "unsafe code",
          },
        },
      ],
    },
  ])("fails closed for malformed payload %#", (value) => {
    expect(parseCampaignSendingState(value, query)).toEqual({
      kind: "unavailable",
    });
  });

  it("requires an exact active-pair query shape", () => {
    expect(parseCampaignSendingStateQuery(query)).toEqual(query);
    expect(
      parseCampaignSendingStateQuery({ ...query, extra: true }),
    ).toBeNull();
    expect(
      parseCampaignSendingStateQuery({ ...query, roleId: "bad" }),
    ).toBeNull();
  });
});
