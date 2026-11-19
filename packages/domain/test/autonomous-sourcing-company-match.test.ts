import { describe, expect, it } from "vitest";

import {
  matchMentionedCompany,
  normalizeCompanyMatchText,
  type MentionedCompanyCandidate,
} from "../src/index.js";

function candidate(
  name: string | null,
  domain: string | null = null,
  providerCompanyId: string | null = "exa-1",
): MentionedCompanyCandidate {
  return { domain, name, providerCompanyId };
}

describe("normalizeCompanyMatchText", () => {
  it("lower-cases, folds compatibility forms and collapses everything but letters and digits", () => {
    expect(normalizeCompanyMatchText("  Ｓtripe,   INC. — payments! ")).toBe(
      "stripe inc payments",
    );
    expect(normalizeCompanyMatchText("AT&T")).toBe("at t");
    expect(normalizeCompanyMatchText("Adyen N.V. and U.S. Bank")).toBe(
      "adyen nv and us bank",
    );
    expect(normalizeCompanyMatchText("Société Générale")).toBe(
      "société générale",
    );
  });

  it("returns an empty string for text with no letter or digit", () => {
    expect(normalizeCompanyMatchText(" ,.- ")).toBe("");
  });
});

describe("matchMentionedCompany", () => {
  it("matches a name once its legal words are left out", () => {
    expect(matchMentionedCompany("Stripe", [candidate("Stripe, Inc.")])).toBe(
      0,
    );
    expect(
      matchMentionedCompany("Acme Robotics, Inc.", [
        candidate("Acme Robotics Holdings Ltd"),
      ]),
    ).toBe(0);
  });

  it("matches only whole words", () => {
    expect(
      matchMentionedCompany("metadata platforms", [candidate("Meta")]),
    ).toBe(null);
    expect(
      matchMentionedCompany("Meta for developers", [candidate("Meta")]),
    ).toBe(0);
  });

  it("needs every word of a longer name, in order and together", () => {
    expect(
      matchMentionedCompany("Goldman", [candidate("Goldman Sachs Group")]),
    ).toBeNull();
    expect(
      matchMentionedCompany("Sachs and Goldman", [
        candidate("Goldman Sachs Group"),
      ]),
    ).toBeNull();
    expect(
      matchMentionedCompany("ex Goldman Sachs analysts", [
        candidate("Goldman Sachs Group"),
      ]),
    ).toBe(0);
  });

  it("returns the first candidate in provider order when an item names several companies", () => {
    const candidates = [
      candidate("Adyen N.V.", null, "exa-adyen"),
      candidate("Stripe", null, "exa-stripe"),
    ];
    expect(matchMentionedCompany("Stripe, Adyen or Checkout", candidates)).toBe(
      0,
    );
    expect(matchMentionedCompany("Stripe or Checkout", candidates)).toBe(1);
  });

  it("falls back to the domain when the name is not written", () => {
    expect(
      matchMentionedCompany("see stripe.com for the team", [
        candidate("Stripe Payments Europe", "stripe.com"),
      ]),
    ).toBe(0);
    expect(
      matchMentionedCompany("notstripe.com", [candidate(null, "stripe.com")]),
    ).toBeNull();
    expect(
      matchMentionedCompany("stripe.com.au", [candidate(null, "stripe.com")]),
    ).toBe(0);
    expect(
      matchMentionedCompany("stripe.company", [candidate(null, "stripe.com")]),
    ).toBeNull();
  });

  it("ignores a domain that is not a host name", () => {
    expect(matchMentionedCompany("a b c", [candidate(null, "a")])).toBeNull();
    expect(matchMentionedCompany("x.y", [candidate(null, "x.y")])).toBeNull();
  });

  it("rejects a name of one character", () => {
    expect(
      matchMentionedCompany("X marks the spot", [candidate("X")]),
    ).toBeNull();
    expect(matchMentionedCompany("Q Inc", [candidate("Q Inc")])).toBeNull();
  });

  it("matches nothing for a candidate with neither a name nor a domain, or for an empty item", () => {
    expect(matchMentionedCompany("Stripe", [candidate(null, null)])).toBeNull();
    expect(matchMentionedCompany("", [candidate("Stripe")])).toBeNull();
    expect(matchMentionedCompany("Stripe", [])).toBeNull();
  });

  it("keeps a name that is only legal words so it cannot be emptied", () => {
    expect(matchMentionedCompany("Group", [candidate("Group Inc")])).toBe(0);
    expect(matchMentionedCompany("Inc", [candidate("Inc")])).toBe(0);
  });
});
