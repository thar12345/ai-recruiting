import { describe, expect, it } from "vitest";

import {
  sampleCompanyCards,
  type SampleCompanyCard,
} from "../sample-data/companies";
import { parseCompaniesState } from "./companies-state";
import {
  isValidSampleCompanyDomain,
  matchesCompanySearch,
  normalizeSampleCompanyName,
  sampleCompanyCreationOutcome,
} from "./new-company-form";

function card(key: string): SampleCompanyCard {
  const found = sampleCompanyCards.find((candidate) => candidate.key === key);
  if (found === undefined) throw new Error(`No sample card ${key}`);
  return found;
}

function outcome(name: string, domain: string) {
  return sampleCompanyCreationOutcome({ name, domain }, sampleCompanyCards);
}

describe("normalizeSampleCompanyName", () => {
  it("trims, folds compatibility characters and collapses whitespace", () => {
    expect(normalizeSampleCompanyName("  Ridge  way  ")).toBe("Ridge way");
    expect(normalizeSampleCompanyName("Ｒidgeway")).toBe("Ridgeway");
  });

  it("rejects a blank name, one over 200 characters and control characters", () => {
    expect(normalizeSampleCompanyName("   ")).toBeNull();
    expect(normalizeSampleCompanyName("a".repeat(200))).toBe("a".repeat(200));
    expect(normalizeSampleCompanyName("a".repeat(201))).toBeNull();
    expect(normalizeSampleCompanyName("Ridge\u0007way")).toBeNull();
  });
});

describe("isValidSampleCompanyDomain", () => {
  it.each(["", "   ", "acme.example", "  Acme.Example ", "a-b.co.example"])(
    "accepts %j",
    (value) => {
      expect(isValidSampleCompanyDomain(value)).toBe(true);
    },
  );

  it.each([
    "https://acme.example",
    "acme.example/careers",
    "acme",
    "1.2.3.4",
    "a@b.example",
    "-acme.example",
    "acme..example",
    "acme example.example",
    `${"a".repeat(64)}.example`,
  ])("rejects %j", (value) => {
    expect(isValidSampleCompanyDomain(value)).toBe(false);
  });
});

describe("sampleCompanyCreationOutcome", () => {
  it("creates a card that is still being set up, with the cleaned name and domain", () => {
    const result = outcome("  Ridgeway ", " Ridgeway.Example ");

    expect(result).toMatchObject({
      ok: true,
      card: {
        companyId: null,
        name: "Ridgeway",
        domain: "ridgeway.example",
        setup: "settingUp",
        connector: { state: "none" },
        brain: null,
        slackChannel: null,
        size: null,
      },
    });
  });

  it("accepts a blank domain and keeps none", () => {
    expect(outcome("Ridgeway", "")).toMatchObject({
      ok: true,
      card: { domain: null },
    });
  });

  it("marks the name invalid when it is blank", () => {
    expect(outcome("  ", "ridgeway.example")).toEqual({
      ok: false,
      code: "invalid",
      fields: ["name"],
    });
  });

  it("marks the domain invalid when it is a URL", () => {
    expect(outcome("Ridgeway", "https://x")).toEqual({
      ok: false,
      code: "invalid",
      fields: ["domain"],
    });
  });

  it("marks both fields when both are invalid", () => {
    expect(outcome("", "acme")).toEqual({
      ok: false,
      code: "invalid",
      fields: ["name", "domain"],
    });
  });

  it("finds a duplicate by name, ignoring case and spacing", () => {
    expect(outcome("  sTRING ", "")).toEqual({
      ok: false,
      code: "duplicate",
      fields: ["name"],
    });
  });

  it("finds a duplicate by domain", () => {
    expect(outcome("Ridgeway", "Lumen.example")).toEqual({
      ok: false,
      code: "duplicate",
      fields: ["domain"],
    });
  });

  it("does not clash with a company that is not on screen", () => {
    expect(
      sampleCompanyCreationOutcome({ name: "String", domain: "" }, []),
    ).toMatchObject({ ok: true });
  });

  it.each([
    ["forbidden.example", "forbidden"],
    ["inactive.example", "inactive"],
    ["conflict.example", "conflict"],
    ["unavailable.example", "unavailable"],
  ] as const)("fails for %s as %s", (domain, code) => {
    expect(outcome("Ridgeway", domain)).toEqual({
      ok: false,
      code,
      fields: [],
    });
  });
});

describe("matchesCompanySearch", () => {
  it("matches the name or the domain, ignoring case", () => {
    expect(matchesCompanySearch(card("string"), "STR")).toBe(true);
    expect(matchesCompanySearch(card("northwind"), "northwind.ex")).toBe(true);
    expect(matchesCompanySearch(card("lumen"), "  ")).toBe(true);
    expect(matchesCompanySearch(card("lumen"), "zzz")).toBe(false);
  });

  it("does not match a card that has no domain", () => {
    expect(matchesCompanySearch({ ...card("string"), domain: null }, "x")).toBe(
      false,
    );
  });
});

describe("parseCompaniesState", () => {
  it("reads the two preview states and falls back to the sample companies", () => {
    expect(parseCompaniesState("empty")).toBe("empty");
    expect(parseCompaniesState("unavailable")).toBe("unavailable");
    expect(parseCompaniesState("loading")).toBe("default");
    expect(parseCompaniesState(undefined)).toBe("default");
    expect(parseCompaniesState(["empty"])).toBe("default");
  });
});
