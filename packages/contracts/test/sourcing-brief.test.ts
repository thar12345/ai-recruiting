import { sourcingBriefReadiness } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  sourcingBriefMaximumBytes,
  sourcingBriefMaximumMustHaves,
  sourcingBriefV1Schema,
  upgradeSourcingBriefV1,
  type SourcingBriefV1,
} from "../src/index.ts";

const roleBrainVersionId = "11111111-1111-4111-8111-111111111111";

/** A brief as version 1 stored it: the legacy reader's input. */
function emptyV1(roleBrainVersionId: string | null): SourcingBriefV1 {
  const open = { answer: null, source: null, status: "open" } as const;
  return {
    items: {
      compensation: open,
      education: { ...open, requiredBecause: null },
      excluded_companies: open,
      location: open,
      must_haves: open,
      seniority: open,
      target_companies: open,
    },
    pendingQuestion: null,
    roleBrainVersionId,
    schemaVersion: 1,
  };
}

const anyCompanies: SourcingBriefV1["items"]["target_companies"]["answer"] = {
  any: true,
  companies: [],
  description: null,
  quantifier: "any",
};

function withItem(
  brief: SourcingBriefV1,
  key: keyof SourcingBriefV1["items"],
  item: unknown,
): SourcingBriefV1 {
  return { ...brief, items: { ...brief.items, [key]: item } };
}

const answered = <A>(answer: A) => ({
  answer,
  source: "member" as const,
  status: "answered" as const,
});

describe("sourcing brief schema, version 1 (legacy reader)", () => {
  it("accepts an empty brief and a brief with every required item answered", () => {
    const empty = emptyV1(null);
    expect(sourcingBriefV1Schema.parse(empty)).toEqual(empty);

    const filled = withItem(
      withItem(
        withItem(
          withItem(empty, "target_companies", answered(anyCompanies)),
          "excluded_companies",
          answered(anyCompanies),
        ),
        "location",
        answered({
          any: false,
          countryCodes: ["US"],
          places: ["Austin, TX"],
          relocationOk: null,
          workMode: "hybrid",
        }),
      ),
      "seniority",
      answered({
        any: false,
        leadsTeam: null,
        levels: ["senior"],
        maxYears: null,
        minYears: 5,
      }),
    );
    expect(sourcingBriefV1Schema.safeParse(filled).success).toBe(true);
    expect(
      sourcingBriefReadiness(upgradeSourcingBriefV1(filled), "approved").ready,
    ).toBe(true);
  });

  it("refuses an unknown key, a wrong version and a wrong item state", () => {
    const empty = emptyV1(roleBrainVersionId);
    expect(
      sourcingBriefV1Schema.safeParse({ ...empty, extra: 1 }).success,
    ).toBe(false);
    expect(
      sourcingBriefV1Schema.safeParse({ ...empty, schemaVersion: 2 }).success,
    ).toBe(false);
    for (const item of [
      { answer: null, source: "member", status: "open" },
      { answer: null, source: null, status: "answered" },
      { answer: anyCompanies, source: null, status: "answered" },
      { answer: anyCompanies, source: "member", status: "skipped" },
      { answer: null, source: null, status: "skipped" },
    ]) {
      expect(
        sourcingBriefV1Schema.safeParse(
          withItem(empty, "target_companies", item),
        ).success,
      ).toBe(false);
    }
  });

  it("holds a company answer to its own rules", () => {
    const empty = emptyV1(null);
    const company = { name: "Acme", providerCompanyId: "acme" };
    const parse = (answer: unknown) =>
      sourcingBriefV1Schema.safeParse(
        withItem(empty, "target_companies", answered(answer)),
      ).success;
    expect(
      parse({
        any: false,
        companies: [company],
        description: null,
        quantifier: "current",
      }),
    ).toBe(true);
    expect(
      parse({
        any: false,
        companies: [],
        description: "seed-stage fintechs",
        quantifier: "any",
      }),
    ).toBe(true);
    expect(
      parse({
        any: true,
        companies: [company],
        description: null,
        quantifier: "any",
      }),
    ).toBe(false);
    expect(
      parse({
        any: false,
        companies: [],
        description: null,
        quantifier: "any",
      }),
    ).toBe(false);
    expect(
      parse({
        any: false,
        companies: [company, company],
        description: null,
        quantifier: "any",
      }),
    ).toBe(false);
    expect(
      parse({
        any: false,
        companies: [{ name: " padded ", providerCompanyId: "x" }],
        description: null,
        quantifier: "any",
      }),
    ).toBe(false);
  });

  it("refuses a company that is both targeted and excluded", () => {
    const company = { name: "Acme", providerCompanyId: "acme" };
    const named: SourcingBriefV1["items"]["target_companies"]["answer"] = {
      any: false,
      companies: [company],
      description: null,
      quantifier: "any",
    };
    const brief = withItem(
      withItem(emptyV1(null), "target_companies", answered(named)),
      "excluded_companies",
      answered(named),
    );
    expect(sourcingBriefV1Schema.safeParse(brief).success).toBe(false);
  });

  it("holds location, seniority, compensation and must-have answers to their rules", () => {
    const empty = emptyV1(null);
    const ok = (key: keyof SourcingBriefV1["items"], answer: unknown) =>
      sourcingBriefV1Schema.safeParse(withItem(empty, key, answered(answer)))
        .success;

    const location = {
      any: false,
      countryCodes: ["US"],
      places: [],
      relocationOk: null,
      workMode: "remote",
    };
    expect(ok("location", location)).toBe(true);
    expect(ok("location", { ...location, countryCodes: ["us"] })).toBe(false);
    expect(ok("location", { ...location, countryCodes: [] })).toBe(false);
    expect(ok("location", { ...location, any: true })).toBe(false);
    expect(ok("location", { ...location, any: true, countryCodes: [] })).toBe(
      true,
    );

    const seniority = {
      any: false,
      leadsTeam: null,
      levels: [],
      maxYears: 8,
      minYears: 3,
    };
    expect(ok("seniority", seniority)).toBe(true);
    expect(ok("seniority", { ...seniority, minYears: 9 })).toBe(false);
    expect(ok("seniority", { ...seniority, any: true })).toBe(false);
    expect(
      ok("seniority", {
        any: false,
        leadsTeam: null,
        levels: [],
        maxYears: null,
        minYears: null,
      }),
    ).toBe(false);

    const compensation = {
      currency: "EUR",
      max: 90_000,
      min: 70_000,
      note: null,
    };
    expect(ok("compensation", compensation)).toBe(true);
    expect(ok("compensation", { ...compensation, currency: null })).toBe(false);
    expect(ok("compensation", { ...compensation, min: 100_000 })).toBe(false);

    const mustHave = {
      origin: "member",
      text: "Has shipped a payments product",
    };
    expect(ok("must_haves", { mustHaves: [mustHave] })).toBe(true);
    expect(ok("must_haves", { mustHaves: [] })).toBe(false);
    expect(
      ok("must_haves", {
        mustHaves: Array.from(
          { length: sourcingBriefMaximumMustHaves + 1 },
          () => mustHave,
        ),
      }),
    ).toBe(false);
  });

  it("requires a required education answer to say something", () => {
    const empty = emptyV1(roleBrainVersionId);
    const because = {
      kind: "role_brain",
      ordinal: 2,
      roleBrainVersionId,
    } as const;
    const education = (answer: unknown, requiredBecause: unknown): boolean =>
      sourcingBriefV1Schema.safeParse(
        withItem(empty, "education", {
          ...answered(answer),
          requiredBecause,
        }),
      ).success;
    const stated = { degreeLevels: ["master"], fields: [], schools: [] };
    const vague = { degreeLevels: [], fields: [], schools: [] };
    expect(education(stated, because)).toBe(true);
    expect(education(stated, { kind: "member" })).toBe(true);
    expect(education(vague, because)).toBe(false);
    expect(education(vague, null)).toBe(true);
    expect(education(stated, { kind: "agent" })).toBe(false);
  });

  it("is capped at 32 KiB", () => {
    const company = (index: number) => ({
      name: `Company ${String(index)} ${"x".repeat(180)}`,
      providerCompanyId: `id-${String(index)}-${"y".repeat(50)}`,
    });
    const big = (offset: number) => ({
      any: false,
      companies: Array.from({ length: 50 }, (_, index) =>
        company(index + offset),
      ),
      description: "d".repeat(300),
      quantifier: "any",
    });
    const brief = withItem(
      withItem(
        withItem(emptyV1(null), "target_companies", answered(big(0))),
        "excluded_companies",
        answered(big(100)),
      ),
      "must_haves",
      answered({
        mustHaves: Array.from({ length: 10 }, (_, index) => ({
          origin: "member" as const,
          text: `${String(index)}${"m".repeat(299)}`,
        })),
      }),
    );
    expect(JSON.stringify(brief).length).toBeGreaterThan(
      sourcingBriefMaximumBytes,
    );
    expect(sourcingBriefV1Schema.safeParse(brief).success).toBe(false);
  });
});
