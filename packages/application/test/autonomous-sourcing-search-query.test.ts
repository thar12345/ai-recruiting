import type { AutonomousSourcingStoredPersona } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  compileAutonomousSourcingSearchQuery,
  matchAutonomousSourcingProfileToPersona,
} from "../src/index.ts";

const persona: AutonomousSourcingStoredPersona = {
  company: {
    providerCompanyId: "exa-company-1",
    targetCompanyId: "11111111-1111-4111-8111-111111111111",
  },
  education: "A degree in computer science",
  employment: "current",
  experienceYears: { max: 12, min: 5 },
  locations: ["London"],
  minTenureMonths: 12,
  rationale: "Senior engineers who run payment systems at scale.",
  schemaVersion: 1,
  sourceGroup: "mentioned",
  titles: ["Staff Engineer", "Engineering Manager"],
};

const withPersona = (
  overrides: Partial<AutonomousSourcingStoredPersona>,
): AutonomousSourcingStoredPersona => ({ ...persona, ...overrides });

describe("compileAutonomousSourcingSearchQuery", () => {
  it("writes the titles, the employer and the place, and nothing about experience or education", () => {
    const compiled = compileAutonomousSourcingSearchQuery({
      companyDomain: "acme.example",
      companyName: "Acme Payments",
      persona,
    });
    expect(compiled).toEqual({
      outcome: "compiled",
      query:
        "Staff Engineer or Engineering Manager currently at Acme Payments (acme.example) in London",
    });
  });

  it("says formerly for a former employer and nothing for either", () => {
    const former = compileAutonomousSourcingSearchQuery({
      companyDomain: null,
      companyName: "Acme",
      persona: withPersona({ employment: "former", locations: [] }),
    });
    const either = compileAutonomousSourcingSearchQuery({
      companyDomain: null,
      companyName: "Acme",
      persona: withPersona({
        employment: "either",
        locations: ["London", "Leeds"],
      }),
    });
    expect(former).toEqual({
      outcome: "compiled",
      query: "Staff Engineer or Engineering Manager formerly at Acme",
    });
    expect(either).toEqual({
      outcome: "compiled",
      query: "Staff Engineer or Engineering Manager at Acme in London or Leeds",
    });
  });

  it("collapses whitespace so a company name stays on one line", () => {
    const compiled = compileAutonomousSourcingSearchQuery({
      companyDomain: null,
      companyName: "  Acme \n  Payments ",
      persona: withPersona({ locations: [] }),
    });
    expect(compiled).toMatchObject({
      outcome: "compiled",
      query: expect.not.stringMatching(/[\r\n]/u),
    });
  });

  it("drops trailing titles to fit 500 characters and always keeps one", () => {
    const longTitle = (letter: string) => letter.repeat(90);
    const compiled = compileAutonomousSourcingSearchQuery({
      companyDomain: null,
      companyName: "Acme",
      persona: withPersona({
        locations: [],
        titles: ["a", "b", "c", "d", "e", "f"].map(longTitle),
      }),
    });
    expect(compiled.outcome).toBe("compiled");
    if (compiled.outcome === "compiled") {
      expect(compiled.query.length).toBeLessThanOrEqual(500);
      expect(compiled.query.startsWith(longTitle("a"))).toBe(true);
      expect(compiled.query).not.toContain(longTitle("f"));
    }
  });

  it("drops places and then the domain before it gives up", () => {
    const compiled = compileAutonomousSourcingSearchQuery({
      companyDomain: "d".repeat(100),
      companyName: "C".repeat(300),
      persona: withPersona({
        locations: ["p".repeat(100), "q".repeat(100)],
        titles: ["t".repeat(100)],
      }),
    });
    expect(compiled.outcome).toBe("compiled");
    if (compiled.outcome === "compiled") {
      expect(compiled.query.length).toBeLessThanOrEqual(500);
    }
    expect(
      compileAutonomousSourcingSearchQuery({
        companyDomain: null,
        companyName: "C".repeat(450),
        persona: withPersona({ locations: [], titles: ["t".repeat(100)] }),
      }),
    ).toEqual({ outcome: "refused", reason: "too_long" });
  });

  it("refuses an empty company or no title", () => {
    expect(
      compileAutonomousSourcingSearchQuery({
        companyDomain: null,
        companyName: "   ",
        persona,
      }),
    ).toEqual({ outcome: "refused", reason: "empty" });
    expect(
      compileAutonomousSourcingSearchQuery({
        companyDomain: null,
        companyName: "Acme",
        persona: withPersona({ titles: [] }),
      }),
    ).toEqual({ outcome: "refused", reason: "empty" });
  });

  it("refuses a query that mentions age or gender, however it got there", () => {
    expect(
      compileAutonomousSourcingSearchQuery({
        companyDomain: null,
        companyName: "Acme",
        persona: withPersona({ titles: ["Female Engineer"] }),
      }),
    ).toEqual({ outcome: "refused", reason: "protected_attribute" });
    expect(
      compileAutonomousSourcingSearchQuery({
        companyDomain: null,
        companyName: "Acme",
        persona: withPersona({ locations: ["London, under 30"] }),
      }),
    ).toEqual({ outcome: "refused", reason: "protected_attribute" });
  });

  it("refuses a company name that trips the screen, a known false positive that errs towards refusing", () => {
    expect(
      compileAutonomousSourcingSearchQuery({
        companyDomain: null,
        companyName: "Guy Carpenter",
        persona,
      }),
    ).toEqual({ outcome: "refused", reason: "protected_attribute" });
  });
});

type Entry = {
  providerCompanyId: string | null;
  employerName: string | null;
  title: string | null;
  startDate: { precision: "month"; value: string } | null;
  endDate: { precision: "month"; value: string } | null;
  location: string | null;
};

const month = (value: string) => ({ precision: "month" as const, value });
const entry = (overrides: Partial<Entry> = {}): Entry => ({
  employerName: "Acme",
  endDate: null,
  location: "London, United Kingdom",
  providerCompanyId: "exa-company-1",
  startDate: month("2019-03"),
  title: "Staff Software Engineer",
  ...overrides,
});

function profile(
  current: readonly Entry[],
  past: readonly Entry[] = [
    entry({
      employerName: "Elsewhere",
      endDate: month("2019-02"),
      providerCompanyId: "exa-company-9",
      startDate: month("2016-01"),
      title: "Software Engineer",
    }),
  ],
  location: string | null = "Greater London, United Kingdom",
) {
  return {
    currentEmployment: current,
    fullName: "Synthetic Person",
    location,
    pastEmployment: past,
    schemaVersion: 5,
    schools: [],
  };
}

const asOf = new Date("2026-11-01T00:00:00.000Z");
const verdict = (
  json: unknown,
  overrides: Partial<AutonomousSourcingStoredPersona> = {},
) =>
  matchAutonomousSourcingProfileToPersona(json, withPersona(overrides), asOf);

describe("matchAutonomousSourcingProfileToPersona", () => {
  it("accepts a profile that fits every part of the persona", () => {
    expect(verdict(profile([entry()]))).toEqual({ matched: true });
  });

  it("rejects an employer with the same name and another provider id", () => {
    expect(
      verdict(profile([entry({ providerCompanyId: "exa-company-2" })])),
    ).toEqual({ matched: false, reason: "employer" });
    expect(verdict(profile([entry({ providerCompanyId: null })]))).toEqual({
      matched: false,
      reason: "employer",
    });
  });

  it("holds the employment: former-only stints fail current, and current stints fail former", () => {
    const formerOnly = profile(
      [],
      [
        entry({
          endDate: month("2023-01"),
          startDate: month("2018-01"),
        }),
      ],
    );
    expect(verdict(formerOnly)).toEqual({ matched: false, reason: "employer" });
    expect(verdict(formerOnly, { employment: "former" })).toEqual({
      matched: true,
    });
    expect(verdict(formerOnly, { employment: "either" })).toEqual({
      matched: true,
    });
    expect(verdict(profile([entry()]), { employment: "former" })).toEqual({
      matched: false,
      reason: "employer",
    });
  });

  it("accepts a title at the near threshold and rejects one below it", () => {
    expect(
      verdict(profile([entry({ title: "Staff Software Engineer" })])),
    ).toEqual({ matched: true });
    expect(verdict(profile([entry({ title: "Head of Sales" })]))).toEqual({
      matched: false,
      reason: "title",
    });
    expect(verdict(profile([entry({ title: null })]))).toEqual({
      matched: false,
      reason: "title",
    });
  });

  it("reads the title of the entries at the employer in the persona's scope only", () => {
    const rolesAtCompany = profile(
      [entry({ title: "Head of Sales" })],
      [
        entry({
          endDate: month("2019-02"),
          startDate: month("2016-01"),
          title: "Staff Engineer",
        }),
      ],
    );
    expect(verdict(rolesAtCompany)).toEqual({
      matched: false,
      reason: "title",
    });
    expect(verdict(rolesAtCompany, { employment: "either" })).toEqual({
      matched: true,
    });
  });

  it("matches the place by whole words with a small alias table", () => {
    const uk = (location: string) =>
      profile([entry({ location })], undefined, null);
    expect(verdict(uk("London, UK"))).toEqual({ matched: true });
    expect(verdict(uk("Londonderry, Northern Ireland"))).toEqual({
      matched: false,
      reason: "location",
    });
    expect(
      verdict(uk("New York, United States"), { locations: ["New York, USA"] }),
    ).toEqual({ matched: true });
    expect(
      verdict(uk("Manchester, United Kingdom"), {
        locations: ["Manchester, UK"],
      }),
    ).toEqual({ matched: true });
    expect(
      verdict(profile([entry({ location: null })], undefined, null)),
    ).toEqual({ matched: false, reason: "location" });
    expect(
      verdict(profile([entry({ location: null })], undefined, null), {
        locations: [],
      }),
    ).toEqual({ matched: true });
  });

  it("matches the place from the profile's own location too", () => {
    expect(
      verdict(
        profile(
          [entry({ location: null })],
          undefined,
          "London, United Kingdom",
        ),
      ),
    ).toEqual({ matched: true });
  });

  it("holds the experience range, an open end and the unknown rule", () => {
    const starts = (from: string) =>
      profile([entry({ startDate: month(from) })], []);
    expect(verdict(starts("2016-01"))).toEqual({ matched: true });
    expect(verdict(starts("2024-01"))).toEqual({
      matched: false,
      reason: "experience",
    });
    expect(verdict(starts("2010-01"))).toEqual({
      matched: false,
      reason: "experience",
    });
    expect(
      verdict(starts("2010-01"), { experienceYears: { max: null, min: 5 } }),
    ).toEqual({ matched: true });
    const undated = profile([entry({ startDate: null })], []);
    expect(verdict(undated)).toEqual({ matched: false, reason: "experience" });
    expect(
      verdict(undated, {
        experienceYears: { max: null, min: 0 },
        minTenureMonths: 0,
      }),
    ).toEqual({ matched: true });
  });

  // The years of a persona the band clamped (PRO-671) are held by this same range, with no
  // change to it: a profile past the ceiling or short of the floor never reaches the queue.
  it("drops a 13-year profile under a ceiling of 10 years and a 1-year profile under a floor of 3", () => {
    const starts = (from: string) =>
      profile([entry({ startDate: month(from) })], []);
    const banded = { experienceYears: { max: 10, min: 3 } };
    const thirteenYears = starts("2013-06");
    const oneYear = starts("2025-10");
    expect(
      verdict(thirteenYears, { experienceYears: { max: 10, min: 0 } }),
    ).toEqual({
      matched: false,
      reason: "experience",
    });
    expect(verdict(thirteenYears, banded)).toEqual({
      matched: false,
      reason: "experience",
    });
    expect(
      verdict(oneYear, { experienceYears: { max: null, min: 3 } }),
    ).toEqual({
      matched: false,
      reason: "experience",
    });
    expect(verdict(oneYear, banded)).toEqual({
      matched: false,
      reason: "experience",
    });
    expect(verdict(starts("2019-03"), banded)).toEqual({ matched: true });
  });

  // A banded persona always has a finite years maximum, so a profile with no dated
  // experience, which a 0..null draft let through, no longer matches.
  it("rejects a profile with no dated experience once the persona has a finite years maximum", () => {
    const undated = profile([entry({ startDate: null })], []);
    expect(
      verdict(undated, {
        experienceYears: { max: null, min: 0 },
        minTenureMonths: 0,
      }),
    ).toEqual({ matched: true });
    for (const experienceYears of [
      { max: 10, min: 0 },
      { max: 10, min: 3 },
    ]) {
      expect(verdict(undated, { experienceYears, minTenureMonths: 0 })).toEqual(
        { matched: false, reason: "experience" },
      );
    }
  });

  it("holds the tenure at the employer, and fails an unknown tenure unless none is asked", () => {
    const recent = profile(
      [entry({ startDate: month("2026-05") })],
      [
        entry({
          endDate: month("2026-04"),
          providerCompanyId: "exa-company-9",
          startDate: month("2016-01"),
        }),
      ],
    );
    expect(verdict(recent)).toEqual({ matched: false, reason: "tenure" });
    expect(verdict(recent, { minTenureMonths: 3 })).toEqual({ matched: true });
    const undatedStint = profile([entry({ startDate: null })]);
    expect(verdict(undatedStint)).toEqual({ matched: false, reason: "tenure" });
    expect(verdict(undatedStint, { minTenureMonths: 0 })).toEqual({
      matched: true,
    });
  });

  it("reports the first reason in order: employer, title, place, experience, tenure", () => {
    expect(
      verdict(
        profile([
          entry({ providerCompanyId: "x", title: "Cook", location: null }),
        ]),
      ),
    ).toEqual({ matched: false, reason: "employer" });
    expect(
      verdict(
        profile([entry({ location: null, title: "Cook" })], undefined, null),
      ),
    ).toEqual({ matched: false, reason: "title" });
  });

  it("treats a redacted or malformed profile as a different employer", () => {
    expect(verdict({ redacted: true })).toEqual({
      matched: false,
      reason: "employer",
    });
    expect(verdict(null)).toEqual({ matched: false, reason: "employer" });
  });
});
