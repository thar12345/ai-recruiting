import { describe, expect, it } from "vitest";

import {
  isCampaignBounceAcknowledgementToken,
  projectCampaignMembersAttention,
  type CampaignBounceAcknowledgementState,
} from "../src/index.js";

const token = "a".repeat(64);
const otherToken = "b".repeat(64);

function project(
  counts: Readonly<{ failed?: number; blocked?: number; bounced?: number }>,
  bounces: CampaignBounceAcknowledgementState,
  roleArchived = false,
) {
  return projectCampaignMembersAttention({
    counts: { failed: 0, blocked: 0, bounced: 0, ...counts },
    bounces,
    roleArchived,
  });
}

function available(
  acknowledgedCount: number,
  unacknowledgedCount: number,
  value: string | null = unacknowledgedCount > 0 ? token : null,
): CampaignBounceAcknowledgementState {
  return {
    kind: "available",
    acknowledgedCount,
    unacknowledgedCount,
    token: value,
  };
}

describe("Members Attention tag and bounce acknowledgement", () => {
  it("offers the control when unacknowledged bounces are the only reason", () => {
    expect(project({ bounced: 2 }, available(0, 2))).toEqual({
      attention: true,
      acknowledgeToken: token,
    });
  });

  it.each([
    ["failed", { bounced: 2, failed: 1 }],
    ["blocked", { bounced: 2, blocked: 1 }],
  ])(
    "keeps the tag without a control while a %s member exists",
    (_, counts) => {
      expect(project(counts, available(0, 2))).toEqual({
        attention: true,
        acknowledgeToken: null,
      });
    },
  );

  it("clears the tag once every current bounce is acknowledged", () => {
    expect(project({ bounced: 2 }, available(2, 0))).toEqual({
      attention: false,
      acknowledgeToken: null,
    });
  });

  it("keeps the tag for failed members after the bounces are acknowledged, and clears it once they go", () => {
    expect(project({ bounced: 2, failed: 1 }, available(2, 0))).toEqual({
      attention: true,
      acknowledgeToken: null,
    });
    expect(project({ bounced: 2 }, available(2, 0))).toEqual({
      attention: false,
      acknowledgeToken: null,
    });
  });

  it("brings the tag back with the control for a new bounce after an acknowledgement", () => {
    expect(project({ bounced: 3 }, available(2, 1, otherToken))).toEqual({
      attention: true,
      acknowledgeToken: otherToken,
    });
  });

  it("shows a new bounce even when the bounced total fell and rose back to the acknowledged count", () => {
    // Two were acknowledged, one left the bounced state and a different member
    // bounced: the total is two again, but one of them is new.
    expect(project({ bounced: 2 }, available(1, 1))).toEqual({
      attention: true,
      acknowledgeToken: token,
    });
  });

  it("treats a member who bounces again as a new, unacknowledged bounce", () => {
    expect(project({ bounced: 1 }, available(0, 1))).toEqual({
      attention: true,
      acknowledgeToken: token,
    });
  });

  it("never offers the control on an archived Role", () => {
    expect(project({ bounced: 2 }, available(0, 2), true)).toEqual({
      attention: true,
      acknowledgeToken: null,
    });
  });

  it("has nothing to acknowledge without bounces", () => {
    expect(project({}, available(0, 0))).toEqual({
      attention: false,
      acknowledgeToken: null,
    });
    expect(project({ failed: 1 }, { kind: "unavailable" })).toEqual({
      attention: true,
      acknowledgeToken: null,
    });
  });

  it.each<[string, CampaignBounceAcknowledgementState]>([
    ["unreadable", { kind: "unavailable" }],
    ["fewer bounces than counted", available(1, 0)],
    ["more bounces than counted", available(2, 1)],
    ["an unacknowledged bounce without a token", available(0, 2, null)],
    ["a token with nothing unacknowledged", available(2, 0, token)],
    ["a malformed token", available(0, 2, "not-a-token")],
    ["a negative count", available(-1, 3)],
    ["a fractional count", available(0.5, 1.5)],
  ])(
    "fails towards showing the tag when the acknowledgement is %s",
    (_, bounces) => {
      expect(project({ bounced: 2 }, bounces)).toEqual({
        attention: true,
        acknowledgeToken: null,
      });
    },
  );

  it("accepts only lowercase SHA-256 hex tokens", () => {
    expect(isCampaignBounceAcknowledgementToken(token)).toBe(true);
    expect(isCampaignBounceAcknowledgementToken("A".repeat(64))).toBe(false);
    expect(isCampaignBounceAcknowledgementToken("a".repeat(63))).toBe(false);
    expect(isCampaignBounceAcknowledgementToken(null)).toBe(false);
  });
});
