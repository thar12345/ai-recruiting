import { describe, expect, it } from "vitest";

import {
  completeAutonomousSourcingPersona,
  defaultPersonaEmployment,
  defaultPersonaMinTenureMonths,
  personaTextMentionsYear,
  type AutonomousSourcingPersonaDraft,
} from "../src/index.js";

const target = {
  providerCompanyId: "exa-company-1",
  sourceGroup: "mentioned",
  targetCompanyId: "00000000-0000-4000-8000-000000000001",
} as const;

const draft: AutonomousSourcingPersonaDraft = {
  education: null,
  employment: null,
  experienceYears: { max: 12, min: 5 },
  locations: ["London"],
  minTenureMonths: null,
  rationale: "Senior engineers who run payment systems at scale.",
  titles: ["Staff Engineer", "Engineering Manager"],
};

describe("completeAutonomousSourcingPersona", () => {
  it("defaults employment to current and the minimum tenure to 12 months", () => {
    const persona = completeAutonomousSourcingPersona(draft, target);
    expect(defaultPersonaEmployment).toBe("current");
    expect(defaultPersonaMinTenureMonths).toBe(12);
    expect(persona.employment).toBe("current");
    expect(persona.minTenureMonths).toBe(12);
  });

  it("keeps an employment and a tenure the agent chose, including zero", () => {
    const persona = completeAutonomousSourcingPersona(
      { ...draft, employment: "former", minTenureMonths: 0 },
      target,
    );
    expect(persona.employment).toBe("former");
    expect(persona.minTenureMonths).toBe(0);
  });

  it("takes the company and the source group from the target, never the agent", () => {
    const persona = completeAutonomousSourcingPersona(
      {
        ...draft,
        company: { providerCompanyId: "other", targetCompanyId: "other" },
        sourceGroup: "market",
      } as AutonomousSourcingPersonaDraft,
      target,
    );
    expect(persona.company).toEqual({
      providerCompanyId: "exa-company-1",
      targetCompanyId: "00000000-0000-4000-8000-000000000001",
    });
    expect(persona.sourceGroup).toBe("mentioned");
    expect(Object.keys(persona).sort()).toEqual([
      "company",
      "education",
      "employment",
      "experienceYears",
      "locations",
      "minTenureMonths",
      "rationale",
      "schemaVersion",
      "sourceGroup",
      "titles",
    ]);
    expect(persona.schemaVersion).toBe(1);
  });

  it("keeps an open-ended experience range and an empty location list", () => {
    const persona = completeAutonomousSourcingPersona(
      { ...draft, experienceYears: { max: null, min: 8 }, locations: [] },
      target,
    );
    expect(persona.experienceYears).toEqual({ max: null, min: 8 });
    expect(persona.locations).toEqual([]);
  });
});

describe("personaTextMentionsYear", () => {
  it("flags a four-digit year and nothing shorter or longer", () => {
    expect(personaTextMentionsYear("Class of 1998")).toBe(true);
    expect(personaTextMentionsYear("graduated 2015")).toBe(true);
    expect(personaTextMentionsYear("since 2009, in London")).toBe(true);
    expect(personaTextMentionsYear("10 years of experience")).toBe(false);
    expect(personaTextMentionsYear("Level 3000 support")).toBe(false);
    expect(personaTextMentionsYear("Route 12345")).toBe(false);
    expect(personaTextMentionsYear("Staff Engineer")).toBe(false);
  });
});
