import { describe, expect, it } from "vitest";

import {
  decideMarketCompanyLink,
  isCrustCompanyId,
  marketCompanyIdentifierAttachOutcomes,
  marketCompanyIdentifierConflictResolutions,
  marketCompanyIdentifierConflictSources,
  marketCompanyIdentifierConflictStatuses,
  marketCompanyIdentifierKinds,
  marketCompanyIdentifierSources,
  normalizeMarketCompanyDomain,
  requestCrustIdLinks,
} from "../../src/index.js";

// The same vectors, in the same order, as supabase/tests/363_talent_intelligence_company_tracking.test.sql
// runs through private.autonomous_sourcing_company_domain_key and private.is_employer_identity_domain.
const vectors: ReadonlyArray<readonly [string, string | null]> = [
  ["Acme.COM", "acme.com"],
  ["https://www.acme.com/careers", "acme.com"],
  ["acme.com.", "acme.com"],
  ["www.www.acme.com", null],
  ["eu.acme.com", "eu.acme.com"],
  ["acme.co.uk", "acme.co.uk"],
  ["localhost", null],
  ["10.0.0.1", null],
  ["bit.ly", null],
  ["careers.linkedin.com", null],
  ["linkedin.com", "linkedin.com"],
];

describe("the identifier vocabulary", () => {
  it("lists the closed sets the migration holds", () => {
    expect([...marketCompanyIdentifierKinds]).toEqual([
      "exa_id",
      "crust_id",
      "domain",
    ]);
    expect([...marketCompanyIdentifierSources]).toEqual([
      "backfill",
      "market_row",
      "request",
      "repair",
      "member",
    ]);
    expect([...marketCompanyIdentifierAttachOutcomes]).toEqual([
      "attached",
      "already_attached",
      "conflict",
      "skipped_busy",
      "skipped_invalid",
    ]);
    expect([...marketCompanyIdentifierConflictStatuses]).toEqual([
      "open",
      "resolved",
    ]);
    expect([...marketCompanyIdentifierConflictResolutions]).toEqual([
      "kept_holder",
      "moved_to_claimant",
    ]);
    expect([...marketCompanyIdentifierConflictSources]).toEqual([
      "backfill",
      "market_row",
      "request",
      "repair",
    ]);
  });

  it("never lets a Member as a source start a conflict", () => {
    expect(marketCompanyIdentifierConflictSources).not.toContain("member");
  });
});

describe("normalizeMarketCompanyDomain", () => {
  it.each(vectors)("reads %s as %s", (value, expected) => {
    expect(normalizeMarketCompanyDomain(value)).toBe(expected);
  });

  it("is idempotent", () => {
    for (const [, expected] of vectors) {
      if (expected !== null) {
        expect(normalizeMarketCompanyDomain(expected)).toBe(expected);
      }
    }
  });

  it("never reduces a host to its registrable domain", () => {
    expect(normalizeMarketCompanyDomain("eu.acme.com")).not.toBe("acme.com");
    expect(normalizeMarketCompanyDomain("a.github.io")).toBe("a.github.io");
    expect(normalizeMarketCompanyDomain("b.github.io")).not.toBe(
      normalizeMarketCompanyDomain("a.github.io"),
    );
  });

  it("reads a value that is no host as none", () => {
    for (const value of [null, undefined, 42, "", "   ", {}, "not a host"]) {
      expect(normalizeMarketCompanyDomain(value)).toBeNull();
    }
  });
});

describe("isCrustCompanyId", () => {
  it("accepts digits without a leading zero, up to 19 of them", () => {
    for (const value of ["1", "3630001", "9".repeat(19)]) {
      expect(isCrustCompanyId(value)).toBe(true);
    }
  });

  it("refuses everything else", () => {
    for (const value of [
      "",
      "0",
      "0123",
      "12a",
      " 12",
      "1".repeat(20),
      "-1",
      "1.5",
      12,
      null,
      undefined,
    ]) {
      expect(isCrustCompanyId(value)).toBe(false);
    }
  });
});

describe("decideMarketCompanyLink", () => {
  it("finds none when no identifier matched", () => {
    expect(decideMarketCompanyLink([])).toEqual({ outcome: "none" });
  });

  it("links the one company however many identifiers named it", () => {
    expect(
      decideMarketCompanyLink([{ kind: "crust_id", marketCompanyId: "a" }]),
    ).toEqual({ outcome: "linked", marketCompanyId: "a" });
    expect(
      decideMarketCompanyLink([
        { kind: "crust_id", marketCompanyId: "a" },
        { kind: "domain", marketCompanyId: "a" },
      ]),
    ).toEqual({ outcome: "linked", marketCompanyId: "a" });
  });

  it("links nothing when two companies are named", () => {
    expect(
      decideMarketCompanyLink([
        { kind: "crust_id", marketCompanyId: "a" },
        { kind: "domain", marketCompanyId: "b" },
      ]),
    ).toEqual({ outcome: "conflict", marketCompanyIds: ["a", "b"] });
  });

  it("takes no name: the match type has no field for one", () => {
    expect(
      Object.keys(
        decideMarketCompanyLink([{ kind: "exa_id", marketCompanyId: "a" }]),
      ).sort(),
    ).toEqual(["marketCompanyId", "outcome"]);
  });
});

describe("requestCrustIdLinks", () => {
  it("links when the two domains are the same host", () => {
    expect(
      requestCrustIdLinks({
        requestDomain: "acme.com",
        companyDomain: "acme.com",
      }),
    ).toBe(true);
  });

  it("reads a case or www difference as the same host", () => {
    expect(
      requestCrustIdLinks({
        requestDomain: "https://www.Acme.com/jobs",
        companyDomain: "acme.com",
      }),
    ).toBe(true);
  });

  it("does not link a different host, even a subdomain", () => {
    expect(
      requestCrustIdLinks({
        requestDomain: "acme.com",
        companyDomain: "eu.acme.com",
      }),
    ).toBe(false);
    expect(
      requestCrustIdLinks({
        requestDomain: "acme.com",
        companyDomain: "acme.co.uk",
      }),
    ).toBe(false);
  });

  it("does not link when either domain is missing or names no employer", () => {
    expect(
      requestCrustIdLinks({ requestDomain: null, companyDomain: "acme.com" }),
    ).toBe(false);
    expect(
      requestCrustIdLinks({ requestDomain: "acme.com", companyDomain: null }),
    ).toBe(false);
    expect(
      requestCrustIdLinks({ requestDomain: null, companyDomain: null }),
    ).toBe(false);
    expect(
      requestCrustIdLinks({ requestDomain: "bit.ly", companyDomain: "bit.ly" }),
    ).toBe(false);
  });
});
