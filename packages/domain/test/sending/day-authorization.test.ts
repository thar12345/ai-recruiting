import { describe, expect, it } from "vitest";
import {
  checkSendingDayControl,
  resolveSendingDayWindow,
  sendingDayProofRequirements,
  type SendingDayAuthorizationSnapshot,
} from "../../src/index.js";
import { available, policy } from "./support.js";

const now = new Date("2026-09-14T15:00:00Z");
const window = available(resolveSendingDayWindow("2026-09-14", policy));
if (window === null) throw new Error("Synthetic day must have a window");
const authorization: SendingDayAuthorizationSnapshot = {
  mailboxId: "mailbox-one",
  providerCampaignId: "campaign-one",
  policyRevision: "revision-one",
  generation: 3,
  totalAllowance: 30,
  window,
  verifiedAt: Date.parse("2026-09-14T14:59:00Z"),
  providerState: "inactive",
};
const input = {
  now,
  policy,
  mailboxId: authorization.mailboxId,
  providerCampaignId: authorization.providerCampaignId,
  policyRevision: authorization.policyRevision,
  desiredGeneration: authorization.generation,
  totalAllowance: 30,
  authorization,
  operation: "activate" as const,
  verifiedCapabilities: sendingDayProofRequirements,
  countsComplete: true,
  priorOutcomesComplete: true,
  unresolvedControl: false,
  lifecycleReady: true,
  reviewCurrent: true,
  campaignHeld: false,
  mailboxHeld: false,
};

describe("necessary current-day control checks, without a provider permit", () => {
  it("requires inactive verified configuration before activation and active readback before release", () => {
    expect(checkSendingDayControl(input)).toMatchObject({
      status: "eligible",
      totalAllowance: 30,
      window,
    });
    expect(checkSendingDayControl({ ...input, operation: "release" })).toEqual({
      status: "blocked",
      reason: "readback_required",
    });
    expect(
      checkSendingDayControl({
        ...input,
        operation: "release",
        authorization: { ...authorization, providerState: "active" },
      }),
    ).toMatchObject({ status: "eligible" });
    expect(
      checkSendingDayControl({
        ...input,
        authorization: { ...authorization, providerState: "active" },
      }),
    ).toEqual({ status: "blocked", reason: "readback_required" });
    expect(checkSendingDayControl({ ...input, authorization: null })).toEqual({
      status: "blocked",
      reason: "readback_required",
    });
  });
  it("cannot infer proof from a passing model; every required capability must have external evidence", () => {
    expect(
      checkSendingDayControl({ ...input, verifiedCapabilities: [] }),
    ).toEqual({ status: "blocked", reason: "proof_unavailable" });
    for (const missing of sendingDayProofRequirements) {
      expect(
        checkSendingDayControl({
          ...input,
          verifiedCapabilities: sendingDayProofRequirements.filter(
            (capability) => capability !== missing,
          ),
        }),
      ).toEqual({ status: "blocked", reason: "proof_unavailable" });
    }
  });
  it.each([
    { countsComplete: false, reason: "evidence_incomplete" },
    { priorOutcomesComplete: false, reason: "evidence_incomplete" },
    { unresolvedControl: true, reason: "unresolved_control" },
    { campaignHeld: true, reason: "held" },
    { mailboxHeld: true, reason: "held" },
    { reviewCurrent: false, reason: "review_required" },
    { lifecycleReady: false, reason: "lifecycle_unavailable" },
  ])("does not activate around %j", ({ reason, ...change }) => {
    expect(checkSendingDayControl({ ...input, ...change })).toEqual({
      status: "blocked",
      reason,
    });
  });
  it("checks campaign/mailbox holds for follow-up day renewal even when no new members are available", () => {
    // This check has no new-member or email-eligibility operand: existing follow-ups need renewal too.
    expect(checkSendingDayControl(input)).toMatchObject({ status: "eligible" });
    expect(
      checkSendingDayControl({ ...input, mailboxHeld: true }),
    ).toMatchObject({ status: "blocked", reason: "held" });
    // A reply/suppression hold belongs to the separate per-lead add/resume guard.
  });
  it.each([
    { mailboxId: "another-mailbox" },
    { providerCampaignId: "another-campaign" },
    { policyRevision: "previous-revision" },
    { generation: 2 },
    { generation: 4 },
    { totalAllowance: 18 },
    { verifiedAt: now.getTime() + 1 },
    { verifiedAt: Date.parse("2026-09-13T20:00:00Z") },
    { window: { ...authorization.window, policyDay: "2026-09-13" } },
    { window: { ...authorization.window, timeZone: "UTC" } },
    {
      window: {
        ...authorization.window,
        closesAt: authorization.window.closesAt + 1,
      },
    },
    {
      window: {
        ...authorization.window,
        opensAt: authorization.window.opensAt - 1,
      },
    },
  ])("refuses stale or mismatched authorization %j", (change) => {
    expect(
      checkSendingDayControl({
        ...input,
        authorization: { ...authorization, ...change },
      }),
    ).toEqual({ status: "blocked", reason: "stale_authorization" });
  });
  it("accepts current-day pre-opening configuration only once the actual window opens", () => {
    const preOpening = {
      ...authorization,
      verifiedAt: Date.parse("2026-09-14T12:00:00Z"),
    };
    expect(
      checkSendingDayControl({
        ...input,
        authorization: preOpening,
        now: new Date(window.opensAt - 1),
      }),
    ).toMatchObject({ reason: "outside_window" });
    expect(
      checkSendingDayControl({
        ...input,
        authorization: preOpening,
        now: new Date(window.opensAt),
      }),
    ).toMatchObject({ status: "eligible" });
    expect(
      checkSendingDayControl({
        ...input,
        authorization: preOpening,
        now: new Date(window.closesAt - 1),
      }),
    ).toMatchObject({ status: "eligible", window });
    expect(
      checkSendingDayControl({
        ...input,
        authorization: preOpening,
        now: new Date(window.closesAt),
      }),
    ).toMatchObject({ reason: "outside_window" });
  });
  it("refuses an expired prior-day attempt instead of activating tomorrow automatically", () => {
    expect(
      checkSendingDayControl({
        ...input,
        now: new Date("2026-09-15T15:00:00Z"),
      }),
    ).toEqual({ status: "blocked", reason: "stale_authorization" });
    expect(
      checkSendingDayControl({
        ...input,
        now: new Date("2026-09-19T15:00:00Z"),
      }),
    ).toEqual({ status: "blocked", reason: "outside_window" });
  });
  it("matches the canonical total, never substitutes remaining headroom or a fresh budget", () => {
    expect(checkSendingDayControl(input)).toMatchObject({ totalAllowance: 30 }); // 12 sent still belongs to the 30 total.
    expect(
      checkSendingDayControl({ ...input, totalAllowance: 18 }),
    ).toMatchObject({ reason: "stale_authorization" });
    expect(
      checkSendingDayControl({
        ...input,
        totalAllowance: 10,
        authorization: { ...authorization, totalAllowance: 10 },
      }),
    ).toMatchObject({ totalAllowance: 10 }); // 6 sent leaves 4, not a new 10.
    expect(
      checkSendingDayControl({ ...input, totalAllowance: 0 }),
    ).toMatchObject({ reason: "invalid_input" });
  });
  it("requires a new verified generation after policy/window changes", () => {
    expect(
      checkSendingDayControl({ ...input, desiredGeneration: 4 }),
    ).toMatchObject({ reason: "stale_authorization" });
    expect(
      checkSendingDayControl({
        ...input,
        policy: { ...policy, windowEndMinute: 900 },
      }),
    ).toMatchObject({ reason: "stale_authorization" });
    expect(
      checkSendingDayControl({ ...input, policy: { ...policy, dailyCap: 20 } }),
    ).toMatchObject({ reason: "invalid_input" });
  });
});
