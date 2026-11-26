import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/exclusion-match.vectors.json" with { type: "json" };
import {
  autonomousSourcingExclusionKinds,
  autonomousSourcingExclusionLegalSuffixes,
  autonomousSourcingExclusionOrigins,
  companyDomainKey,
  companyNameKey,
  exclusionMatches,
} from "../src/index.js";

describe("autonomous sourcing exclusion catalogue", () => {
  it("lists the kinds a database check accepts, the client's own first", () => {
    expect([...autonomousSourcingExclusionKinds]).toEqual([
      "client_self",
      "client_affiliate",
      "member_added",
      "role_brain_anti_pattern",
    ]);
  });

  it("lists who may write an exclusion", () => {
    expect([...autonomousSourcingExclusionOrigins]).toEqual([
      "system",
      "agent",
      "member",
    ]);
  });

  it("drops the legal words the employer match already drops", () => {
    expect([...autonomousSourcingExclusionLegalSuffixes]).toEqual(
      [...autonomousSourcingExclusionLegalSuffixes].sort(),
    );
    expect(autonomousSourcingExclusionLegalSuffixes).toContain("inc");
    expect(autonomousSourcingExclusionLegalSuffixes).toContain("gmbh");
  });
});

describe("shared SQL and TypeScript exclusion vectors", () => {
  it.each(vectors.nameKeys)("reads the name %j as a key", ({ text, key }) => {
    expect(companyNameKey(text)).toBe(key);
  });

  it.each(vectors.domainKeys)(
    "reads the website %j as a host",
    ({ value, key }) => {
      expect(companyDomainKey(value)).toBe(key);
    },
  );

  it.each(vectors.matches)("$label", ({ rule, company, matches }) => {
    expect(exclusionMatches(rule, company)).toBe(matches);
  });
});

describe("companyDomainKey", () => {
  it("reads no value as no host", () => {
    expect(companyDomainKey(null)).toBeNull();
  });
});

describe("exclusionMatches", () => {
  const none = {
    targetCompanyId: null,
    providerCompanyId: null,
    domain: null,
  } as const;

  it("is one directional by name, however the words are cased", () => {
    const company = (name: string) => ({
      id: null,
      providerCompanyId: null,
      domain: null,
      name,
      sourceText: null,
    });
    expect(
      exclusionMatches({ ...none, name: "ACME" }, company("acme labs")),
    ).toBe(true);
    expect(
      exclusionMatches({ ...none, name: "acme labs" }, company("ACME")),
    ).toBe(false);
  });

  it("matches a listed row only by its own id", () => {
    const rule = { ...none, targetCompanyId: "row-1", name: "Zzz" };
    const company = {
      id: null,
      providerCompanyId: null,
      domain: null,
      name: "Other",
      sourceText: null,
    };
    expect(exclusionMatches(rule, company)).toBe(false);
    expect(exclusionMatches(rule, { ...company, id: "row-1" })).toBe(true);
  });
});
