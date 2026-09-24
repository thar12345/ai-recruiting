import { describe, expect, it } from "vitest";
import { checkSendingDayControl } from "../../src/sending/day-authorization.ts";
import { policy } from "./support.ts";
import {
  checkScopedSendingAuthority,
  parseScopedSendingAuthority,
} from "../../src/sending/scoped-authority.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const opensAt = Date.parse("2026-09-21T13:00:00Z");
const closesAt = Date.parse("2026-09-21T21:00:00Z");
const scope = {
  campaignId: id(2),
  providerCampaignId: id(3),
  sendingInboxId: id(4),
  providerConnectionId: id(5),
  sourceVersionId: id(6),
  payloadSha256: "a".repeat(64),
  policyDay: "2026-09-21",
  opensAt,
  closesAt,
  totalAllowance: 3,
};
const grant = {
  kind: "scoped_acceptance_v1",
  grantId: id(1),
  generation: 1,
  ...scope,
  memberIds: [id(7), id(8), id(9)],
  validUntil: closesAt,
  lifetimeLiabilityLimit: 9,
};

describe("scoped Sending permission is exact authority, not general capability proof", () => {
  it("accepts the exact three-member finite-day scope without capability claims", () => {
    const parsed = parseScopedSendingAuthority(grant);
    expect(parsed).toEqual(grant);
    expect(
      checkScopedSendingAuthority(parsed, { ...scope, now: opensAt }),
    ).toBe(true);
    expect(parsed).not.toHaveProperty("verifiedCapabilities");
  });
  it("accepts four only with the full additional sequence liability", () => {
    const amended = {
      ...grant,
      memberIds: [...grant.memberIds, id(10)],
      lifetimeLiabilityLimit: 12,
    };
    expect(parseScopedSendingAuthority(amended)).toEqual(amended);
    expect(
      parseScopedSendingAuthority({
        ...amended,
        memberIds: [...amended.memberIds, id(11)],
        lifetimeLiabilityLimit: 15,
      }),
    ).toBeNull();
  });
  it.each([
    { verifiedCapabilities: [] },
    { kind: "general_v1" },
    { generation: 0 },
    { lifetimeLiabilityLimit: 10 },
    { lifetimeLiabilityLimit: 8 },
    { memberIds: [] },
    { memberIds: [id(7), id(7)] },
    { memberIds: [id(7), id(8), id(9), id(10)] },
    { memberIds: ["not-an-id"] },
    { grantId: "" },
    { opensAt: Number.NaN },
    { closesAt: opensAt },
    { validUntil: closesAt - 1 },
    { totalAllowance: 0 },
    { policyDay: "2026-02-30" },
    { payloadSha256: "ABC" },
  ])("refuses malformed or broadened permission %j", (change) => {
    expect(parseScopedSendingAuthority({ ...grant, ...change })).toBeNull();
  });
  it.each([
    { campaignId: id(20) },
    { providerCampaignId: id(20) },
    { sendingInboxId: id(20) },
    { providerConnectionId: id(20) },
    { sourceVersionId: id(20) },
    { payloadSha256: "b".repeat(64) },
    { policyDay: "2026-09-22" },
    { opensAt: opensAt + 1 },
    { closesAt: closesAt + 1 },
    { totalAllowance: 4 },
    { now: opensAt - 1 },
    { now: closesAt },
    { now: Number.NaN },
  ])(
    "does not allow changed identity, calendar or late dispatch %j",
    (change) => {
      expect(
        checkScopedSendingAuthority(parseScopedSendingAuthority(grant), {
          ...scope,
          now: opensAt,
          ...change,
        }),
      ).toBe(false);
    },
  );
  it("accepts smaller frozen cohorts with exactly three obligations each", () => {
    for (const count of [1, 2]) {
      expect(
        parseScopedSendingAuthority({
          ...grant,
          memberIds: grant.memberIds.slice(0, count),
          lifetimeLiabilityLimit: count * 3,
        }),
      ).not.toBeNull();
    }
  });
  it("never trusts a typed object without checking its runtime shape", () => {
    expect(
      checkScopedSendingAuthority(
        { ...grant, verifiedCapabilities: [] } as never,
        { ...scope, now: opensAt },
      ),
    ).toBe(false);
    expect(checkScopedSendingAuthority(null, { ...scope, now: opensAt })).toBe(
      false,
    );
  });
});

describe("scoped permission through the ordinary day control check", () => {
  function input() {
    const authority = parseScopedSendingAuthority(grant);
    if (authority === null) throw new Error("Invalid fixture");
    return {
      now: new Date(opensAt),
      policy,
      mailboxId: scope.sendingInboxId,
      providerCampaignId: scope.providerCampaignId,
      policyRevision: "revision-one",
      desiredGeneration: 1,
      totalAllowance: scope.totalAllowance,
      operation: "activate" as const,
      scopedAuthority: authority,
      scopedContext: scope,
      countsComplete: true,
      priorOutcomesComplete: true,
      unresolvedControl: false,
      lifecycleReady: true,
      reviewCurrent: true,
      campaignHeld: false,
      mailboxHeld: false,
      authorization: {
        mailboxId: scope.sendingInboxId,
        providerCampaignId: scope.providerCampaignId,
        policyRevision: "revision-one",
        generation: 1,
        totalAllowance: scope.totalAllowance,
        window: {
          policyDay: scope.policyDay,
          timeZone: policy.timeZone,
          opensAt,
          closesAt,
        },
        verifiedAt: opensAt,
        providerState: "inactive" as const,
      },
    };
  }
  it("uses explicit scoped permission while leaving general missing-proof behavior closed", () => {
    expect(checkSendingDayControl(input()).status).toBe("eligible");
    const {
      scopedAuthority: _authority,
      scopedContext: _context,
      ...ordinary
    } = input();
    void _authority;
    void _context;
    expect(
      checkSendingDayControl({ ...ordinary, verifiedCapabilities: [] }),
    ).toEqual({
      status: "blocked",
      reason: "proof_unavailable",
    });
  });
  it.each([
    { countsComplete: false, reason: "evidence_incomplete" },
    { priorOutcomesComplete: false, reason: "evidence_incomplete" },
    { unresolvedControl: true, reason: "unresolved_control" },
    { lifecycleReady: false, reason: "lifecycle_unavailable" },
    { reviewCurrent: false, reason: "review_required" },
    { campaignHeld: true, reason: "held" },
    { mailboxHeld: true, reason: "held" },
    { authorization: null, reason: "readback_required" },
  ])("retains every ordinary gate %j", ({ reason, ...change }) => {
    expect(checkSendingDayControl({ ...input(), ...change })).toEqual({
      status: "blocked",
      reason,
    });
  });
  it("binds the actual operation rather than caller-supplied matching context", () => {
    expect(checkSendingDayControl({ ...input(), mailboxId: id(30) })).toEqual({
      status: "blocked",
      reason: "proof_unavailable",
    });
  });
});
