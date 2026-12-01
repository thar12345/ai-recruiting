import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/role-persona.vectors.json" with { type: "json" };
import {
  autonomousSourcingRolePersonaLimits,
  autonomousSourcingRolePersonaRefusalReasons,
  autonomousSourcingRolePersonaSpecKey,
  autonomousSourcingRolePersonaTitleRefusal,
  checkAutonomousSourcingRolePersona,
  checkAutonomousSourcingRolePersonaSet,
  findAutonomousSourcingPolicySetting,
  isValidRoleBrainSeniorityBand,
  listAutonomousSourcingRolePersonaUncoveredCompanies,
  type AutonomousSourcingRolePersona,
  type AutonomousSourcingRolePersonaCheck,
  type RoleBrainSeniorityBand,
} from "../src/index.js";

function bandOf(value: unknown): RoleBrainSeniorityBand {
  if (!isValidRoleBrainSeniorityBand(value)) {
    throw new Error("A role persona vector carries an invalid band.");
  }
  return value;
}

/** The vectors are plain JSON: the check types describe what they mean. */
function personaOf(value: unknown): AutonomousSourcingRolePersona {
  return value as AutonomousSourcingRolePersona;
}

function rulesFor(band: unknown) {
  return {
    seniorityBand: bandOf(band),
    sourceCompaniesMax: vectors.rules.sourceCompaniesMax,
  };
}

function checkVector(entry: {
  band: unknown;
  persona: unknown;
}): AutonomousSourcingRolePersonaCheck {
  return checkAutonomousSourcingRolePersona(
    personaOf(entry.persona),
    rulesFor(entry.band),
  );
}

describe("autonomous sourcing role persona vectors", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.titles.length).toBeGreaterThanOrEqual(30);
    expect(vectors.personas.length).toBeGreaterThanOrEqual(40);
    expect(vectors.shapes.length).toBeGreaterThanOrEqual(10);
    expect(vectors.screens.length).toBeGreaterThanOrEqual(5);
    expect(vectors.sets.length).toBeGreaterThanOrEqual(6);
    expect(vectors.coverage.length).toBeGreaterThanOrEqual(4);
  });

  it("states the rules from the policy catalogue defaults", () => {
    const personas = findAutonomousSourcingPolicySetting(
      "personas_per_role_max",
    );
    const companies = findAutonomousSourcingPolicySetting(
      "persona_source_companies_max",
    );
    expect(personas?.kind === "integer" && personas.default).toBe(
      vectors.rules.personasMax,
    );
    expect(companies?.kind === "integer" && companies.default).toBe(
      vectors.rules.sourceCompaniesMax,
    );
  });

  it("uses a closed list of reason codes, each used by a vector", () => {
    const known = new Set<string>(autonomousSourcingRolePersonaRefusalReasons);
    expect(known.size).toBe(autonomousSourcingRolePersonaRefusalReasons.length);
    const used = new Set<string>();
    for (const entry of vectors.titles) {
      if (entry.expected !== null) used.add(entry.expected);
    }
    for (const section of [
      vectors.personas,
      vectors.shapes,
      vectors.screens,
      vectors.sets,
    ]) {
      for (const entry of section) {
        if ("reason" in entry.expected) used.add(entry.expected.reason);
      }
    }
    for (const reason of used) expect(known.has(reason)).toBe(true);
    for (const reason of known) expect(used.has(reason)).toBe(true);
  });
});

describe("autonomous sourcing role persona titles", () => {
  it.each(vectors.titles)(
    "reads $title as $expected",
    ({ title, expected }) => {
      expect(autonomousSourcingRolePersonaTitleRefusal(title)).toBe(expected);
    },
  );
});

describe("autonomous sourcing role persona check", () => {
  it.each(vectors.personas)("$name", (entry) => {
    const checked = checkVector(entry);
    if (entry.expected.outcome === "refused") {
      expect(checked).toEqual(entry.expected);
      return;
    }
    expect(checked.outcome).toBe("accepted");
    if (checked.outcome !== "accepted") return;
    const input = personaOf(entry.persona);
    expect(checked.persona).toEqual({
      ...input,
      spec: {
        ...input.spec,
        experienceYears: entry.expected.experienceYears,
        titles: entry.expected.titles,
      },
    });
  });

  it("freezes what it accepts and leaves its input alone", () => {
    const entry = vectors.personas[0];
    if (entry === undefined) throw new Error("No persona vector.");
    const before = JSON.stringify(entry.persona);
    const checked = checkVector(entry);
    if (checked.outcome !== "accepted") throw new Error("Expected accepted.");
    expect(JSON.stringify(entry.persona)).toBe(before);
    expect(Object.isFrozen(checked)).toBe(true);
    expect(Object.isFrozen(checked.persona)).toBe(true);
    expect(Object.isFrozen(checked.persona.spec)).toBe(true);
    expect(Object.isFrozen(checked.persona.spec.titles)).toBe(true);
    expect(Object.isFrozen(checked.persona.spec.currentEmployers)).toBe(true);
    expect(Object.isFrozen(checked.persona.spec.pastEmployers)).toBe(true);
    expect(Object.isFrozen(checked.persona.spec.locations)).toBe(true);
    expect(Object.isFrozen(checked.persona.spec.experienceYears)).toBe(true);
  });

  it("refuses a fractional or out of range number the schema would also catch", () => {
    const entry = vectors.personas[0];
    if (entry === undefined) throw new Error("No persona vector.");
    const base = personaOf(entry.persona);
    const withSpec = (spec: Record<string, unknown>) =>
      checkAutonomousSourcingRolePersona(
        { ...base, spec: { ...base.spec, ...spec } },
        rulesFor(entry.band),
      );
    expect(withSpec({ experienceYears: { max: 8, min: 2.5 } })).toMatchObject({
      reason: "experience_years_invalid",
    });
    expect(withSpec({ experienceYears: { max: 7.5, min: 3 } })).toMatchObject({
      reason: "experience_years_invalid",
    });
    expect(withSpec({ minTenureMonths: 6.5 })).toMatchObject({
      reason: "min_tenure_invalid",
    });
  });

  it("applies the source company maximum it is given", () => {
    const entry = vectors.personas[0];
    if (entry === undefined) throw new Error("No persona vector.");
    const base = personaOf(entry.persona);
    const two = {
      ...base,
      spec: {
        ...base.spec,
        currentEmployers: [
          "00000000-0000-4000-8000-000000000001",
          "00000000-0000-4000-8000-000000000002",
        ],
      },
    };
    expect(
      checkAutonomousSourcingRolePersona(two, {
        seniorityBand: bandOf(entry.band),
        sourceCompaniesMax: 1,
      }),
    ).toEqual({
      outcome: "refused",
      path: "spec.currentEmployers",
      reason: "current_employers_count",
    });
  });

  it("states the limits the vectors sit on", () => {
    expect(autonomousSourcingRolePersonaLimits).toMatchObject({
      labelLength: 80,
      locationsMaximum: 5,
      minTenureMonthsMaximum: 120,
      titleWordsMaximum: 6,
      titlesMaximum: 8,
      titlesMinimum: 1,
    });
  });
});

describe("autonomous sourcing role persona set", () => {
  it.each(vectors.sets)("$name", (entry) => {
    const accepted = entry.personas.map((persona) => {
      const checked = checkAutonomousSourcingRolePersona(
        personaOf(persona),
        rulesFor(entry.band),
      );
      if (checked.outcome !== "accepted") {
        throw new Error("A set vector holds a persona the check refuses.");
      }
      return checked.persona;
    });
    const checked = checkAutonomousSourcingRolePersonaSet(accepted, {
      personasMax: vectors.rules.personasMax,
      targetCompanyIds: entry.targetCompanyIds,
    });
    if (entry.expected.outcome === "refused") {
      expect(checked).toEqual(entry.expected);
      return;
    }
    expect(checked.outcome).toBe("accepted");
    if (checked.outcome !== "accepted") return;
    expect(checked.personas).toEqual(accepted);
    expect(Object.isFrozen(checked.personas)).toBe(true);
  });

  it("compares employers without regard to the case of an id", () => {
    const entry = vectors.sets[0];
    if (entry === undefined) throw new Error("No set vector.");
    const accepted = entry.personas.map((persona) => {
      const checked = checkAutonomousSourcingRolePersona(
        personaOf(persona),
        rulesFor(entry.band),
      );
      if (checked.outcome !== "accepted") throw new Error("Expected accepted.");
      return checked.persona;
    });
    expect(
      checkAutonomousSourcingRolePersonaSet(accepted, {
        personasMax: 15,
        targetCompanyIds: entry.targetCompanyIds.map((id) => id.toUpperCase()),
      }).outcome,
    ).toBe("accepted");
  });

  it("keys a spec by its content, not by order or case", () => {
    const first = vectors.sets.find((entry) =>
      entry.name.startsWith("equal specs"),
    );
    if (first === undefined) throw new Error("No equal specs vector.");
    const [a, b] = first.personas.map(personaOf);
    if (a === undefined || b === undefined) throw new Error("Two expected.");
    expect(autonomousSourcingRolePersonaSpecKey(a.spec)).toBe(
      autonomousSourcingRolePersonaSpecKey(b.spec),
    );
    expect(
      autonomousSourcingRolePersonaSpecKey({
        ...a.spec,
        minTenureMonths: a.spec.minTenureMonths + 1,
      }),
    ).not.toBe(autonomousSourcingRolePersonaSpecKey(a.spec));
  });
});

describe("autonomous sourcing role persona coverage", () => {
  it.each(vectors.coverage)("$name", (entry) => {
    const personas = entry.personas.map(personaOf);
    const before = JSON.stringify(entry.offered);
    const uncovered = listAutonomousSourcingRolePersonaUncoveredCompanies(
      entry.offered,
      personas,
    );
    expect(uncovered).toEqual(entry.expected);
    expect(Object.isFrozen(uncovered)).toBe(true);
    expect(JSON.stringify(entry.offered)).toBe(before);
  });
});
