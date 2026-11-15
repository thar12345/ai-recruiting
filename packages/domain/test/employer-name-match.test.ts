import { describe, expect, it } from "vitest";

import { employerNameMatches } from "../src/employer-name-match.ts";

describe("employerNameMatches", () => {
  it.each([
    ["Goldman Sachs", "Goldman Sachs"],
    ["Goldman Sachs Group, Inc.", "Goldman Sachs"],
    ["Goldman Sachs", "goldman sachs group inc"],
    ["Goldman Sachs", "Goldman"],
    ["JPMorgan Chase & Co.", "JPMorgan Chase"],
    ["JPMorgan Chase & Co.", "jpmorgan"],
    ["Société Générale S.A.", "Societe Generale"],
    ["Barclays PLC", "Barclays"],
    ["AT&T Inc.", "at&t"],
    ["  Morgan   Stanley ", "morgan stanley"],
    ["Stripe", "Stripe Ventures"],
  ])("matches %j with %j", (profile, requested) => {
    expect(employerNameMatches(profile, requested)).toBe(true);
  });

  it.each([
    ["Goldman Sachs", "Gold"],
    ["Goldman Sachs", "Sachs"],
    ["Goldman Sachs", "Morgan Stanley"],
    ["Bank of America", "Bank of Ireland"],
    ["Acme Group", "Group"],
    ["X", "X"],
    ["Goldman Sachs", ""],
    ["Goldman Sachs", "   "],
    [null, "Goldman Sachs"],
    ["", "Goldman Sachs"],
  ])("does not match %j with %j", (profile, requested) => {
    expect(employerNameMatches(profile, requested)).toBe(false);
  });

  it("matches a name made only of a legal word with itself", () => {
    expect(employerNameMatches("Group", "Group Inc")).toBe(true);
  });
});
