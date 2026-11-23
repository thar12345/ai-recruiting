import { describe, expect, it } from "vitest";

import {
  matchConfirmedCompany,
  matchMemberAddedCompany,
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

describe("matchMemberAddedCompany", () => {
  const stripe = { domain: "stripe.com", name: "Stripe" };

  it("takes the first candidate whose website is the requested one", () => {
    expect(
      matchMemberAddedCompany(stripe, [
        candidate("Stripe Labs", "stripelabs.example", "exa-1"),
        candidate("Something Else", "stripe.com", "exa-2"),
        candidate("Stripe, Inc.", "stripe.com", "exa-3"),
      ]),
    ).toBe(1);
  });

  it("compares websites as bare hosts", () => {
    expect(
      matchMemberAddedCompany({ domain: "stripe.com", name: "Anything" }, [
        candidate("Stripe", "WWW.Stripe.com"),
      ]),
    ).toBe(0);
  });

  it("confirms a name read in both directions when a website is missing", () => {
    expect(
      matchMemberAddedCompany({ domain: null, name: "Stripe" }, [
        candidate("Stripe, Inc.", "stripe.com"),
      ]),
    ).toBe(0);
    expect(
      matchMemberAddedCompany(stripe, [candidate("Stripe, Inc.", null)]),
    ).toBe(0);
  });

  it("never confirms a longer or a shorter name", () => {
    expect(
      matchMemberAddedCompany({ domain: null, name: "Stripe" }, [
        candidate("Stripe Labs"),
      ]),
    ).toBeNull();
    expect(
      matchMemberAddedCompany({ domain: null, name: "Google DeepMind" }, [
        candidate("Google"),
      ]),
    ).toBeNull();
  });

  it("does not confirm a name when both websites are known and differ", () => {
    expect(
      matchMemberAddedCompany(stripe, [
        candidate("Stripe, Inc.", "stripe.example"),
      ]),
    ).toBeNull();
  });

  it("does not choose between two candidates with the same name", () => {
    expect(
      matchMemberAddedCompany({ domain: null, name: "Stripe" }, [
        candidate("Stripe", null, "exa-1"),
        candidate("Stripe Inc", "stripe.example", "exa-2"),
      ]),
    ).toBeNull();
  });

  it("lets the website decide before an ambiguous name does", () => {
    expect(
      matchMemberAddedCompany(stripe, [
        candidate("Stripe", null, "exa-1"),
        candidate("Stripe", "stripe.com", "exa-2"),
      ]),
    ).toBe(1);
  });

  it("never matches a name shorter than two characters", () => {
    expect(
      matchMemberAddedCompany({ domain: null, name: "X" }, [candidate("X")]),
    ).toBeNull();
  });

  it("matches nothing from an empty or unnamed answer", () => {
    expect(matchMemberAddedCompany(stripe, [])).toBeNull();
    expect(
      matchMemberAddedCompany({ domain: null, name: "Stripe" }, [
        candidate(null, null),
      ]),
    ).toBeNull();
  });
});

describe("matchConfirmedCompany", () => {
  it("reads a Role Brain company by the words of its item", () => {
    const candidates = [candidate("Stripe, Inc.", "stripe.com")];
    expect(
      matchConfirmedCompany(
        { kind: "mentioned", sourceText: "Stripe, payments infrastructure" },
        candidates,
      ),
    ).toBe(
      matchMentionedCompany("Stripe, payments infrastructure", candidates),
    );
    expect(
      matchConfirmedCompany(
        { kind: "mentioned", sourceText: "Adyen" },
        candidates,
      ),
    ).toBeNull();
  });

  it("reads a Member's company by its name and website", () => {
    const candidates = [candidate("Stripe, Inc.", "stripe.com")];
    expect(
      matchConfirmedCompany(
        { domain: "stripe.com", kind: "member", name: "Payments Co" },
        candidates,
      ),
    ).toBe(0);
    // An item rule would accept this; a Member's request never does.
    expect(
      matchConfirmedCompany(
        { domain: null, kind: "member", name: "Stripe Labs" },
        candidates,
      ),
    ).toBeNull();
  });

  it("holds a recommended company to the Member rule", () => {
    const candidates = [candidate("Stripe, Inc.", "stripe.com")];
    expect(
      matchConfirmedCompany(
        { domain: "stripe.com", kind: "recommended", name: "Payments Co" },
        candidates,
      ),
    ).toBe(0);
    expect(
      matchConfirmedCompany(
        { domain: null, kind: "recommended", name: "Stripe" },
        candidates,
      ),
    ).toBe(0);
    // A misspelled or invented name finds no company, never the nearest one.
    expect(
      matchConfirmedCompany(
        { domain: null, kind: "recommended", name: "Strype" },
        candidates,
      ),
    ).toBeNull();
    expect(
      matchConfirmedCompany(
        { domain: null, kind: "recommended", name: "Stripe Labs" },
        candidates,
      ),
    ).toBeNull();
    // A website the provider knows and the agent got wrong is not a match by name.
    expect(
      matchConfirmedCompany(
        { domain: "stripe.io", kind: "recommended", name: "Stripe" },
        candidates,
      ),
    ).toBeNull();
  });

  it("holds a company a news article names to the Member rule", () => {
    const candidates = [candidate("Stripe, Inc.", "stripe.com")];
    expect(
      matchConfirmedCompany(
        { domain: "stripe.com", kind: "news", name: "Payments Co" },
        candidates,
      ),
    ).toBe(0);
    expect(
      matchConfirmedCompany(
        { domain: null, kind: "news", name: "Stripe" },
        candidates,
      ),
    ).toBe(0);
    expect(
      matchConfirmedCompany(
        { domain: null, kind: "news", name: "Stripe Labs" },
        candidates,
      ),
    ).toBeNull();
    expect(
      matchConfirmedCompany(
        { domain: "stripe.io", kind: "news", name: "Stripe" },
        candidates,
      ),
    ).toBeNull();
  });
});
