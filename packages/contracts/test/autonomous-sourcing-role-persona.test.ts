import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  checkAutonomousSourcingRolePersona,
  isValidRoleBrainSeniorityBand,
  type AutonomousSourcingRolePersona,
  type RoleBrainSeniorityBand,
} from "@provena/domain";
import {
  autonomousSourcingRolePersonaSchema,
  autonomousSourcingRolePersonaSpecSchema,
  parseAutonomousSourcingRolePersona,
  parseAutonomousSourcingRolePersonaSet,
} from "../src/index.ts";

/**
 * Read at runtime rather than statically imported: a static import of a file
 * under `packages/domain/src` would cross the package boundary
 * dependency-cruiser enforces, and these vectors are test data, not a public
 * `@provena/domain` export. The domain test runs the rule sections and this
 * test runs all of them through the strict parser.
 */
const vectorsPath = fileURLToPath(
  new URL(
    "../../domain/src/autonomous-sourcing/role-persona.vectors.json",
    import.meta.url,
  ),
);

type Expected =
  | { outcome: "accepted"; titles: string[]; experienceYears: unknown }
  | { outcome: "accepted" }
  | { outcome: "refused"; reason: string; path: string };

const vectors: {
  rules: { personasMax: number; sourceCompaniesMax: number };
  personas: {
    name: string;
    band: unknown;
    persona: unknown;
    expected: Expected;
  }[];
  shapes: { name: string; value: unknown; expected: Expected }[];
  screens: { name: string; persona: unknown; expected: Expected }[];
  sets: {
    name: string;
    band: unknown;
    targetCompanyIds: string[];
    personas: unknown[];
    expected: Expected;
  }[];
} = JSON.parse(readFileSync(vectorsPath, "utf8"));

const band: RoleBrainSeniorityBand = {
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
};

function rulesFor(value: unknown) {
  if (!isValidRoleBrainSeniorityBand(value)) {
    throw new Error("A role persona vector carries an invalid band.");
  }
  return { seniorityBand: value, sourceCompaniesMax: 12 };
}

function expectAccepted(
  result: ReturnType<typeof parseAutonomousSourcingRolePersona>,
  input: unknown,
  expected: Expected,
) {
  expect(result.outcome).toBe("accepted");
  if (result.outcome !== "accepted" || !("titles" in expected)) return;
  const persona = input as AutonomousSourcingRolePersona;
  expect(result.persona).toEqual({
    ...persona,
    spec: {
      ...persona.spec,
      experienceYears: expected.experienceYears,
      titles: expected.titles,
    },
  });
}

describe("autonomous sourcing role persona parser", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.personas.length).toBeGreaterThanOrEqual(40);
    expect(vectors.shapes.length).toBeGreaterThanOrEqual(10);
    expect(vectors.screens.length).toBeGreaterThanOrEqual(5);
    expect(vectors.sets.length).toBeGreaterThanOrEqual(6);
  });

  it.each(vectors.personas)("gives the domain's answer: $name", (entry) => {
    const rules = rulesFor(entry.band);
    const parsed = parseAutonomousSourcingRolePersona(entry.persona, rules);
    expect(parsed).toEqual(
      checkAutonomousSourcingRolePersona(
        entry.persona as AutonomousSourcingRolePersona,
        rules,
      ),
    );
    if (entry.expected.outcome === "refused") {
      expect(parsed).toEqual(entry.expected);
    } else {
      expectAccepted(parsed, entry.persona, entry.expected);
    }
  });

  it.each(vectors.shapes)("refuses the shape: $name", (entry) => {
    expect(
      parseAutonomousSourcingRolePersona(entry.value, rulesFor(band)),
    ).toEqual(entry.expected);
  });

  it.each(vectors.screens)("screens: $name", (entry) => {
    const parsed = parseAutonomousSourcingRolePersona(
      entry.persona,
      rulesFor(band),
    );
    if (entry.expected.outcome === "refused") {
      expect(parsed).toEqual(entry.expected);
    } else {
      expectAccepted(parsed, entry.persona, entry.expected);
    }
  });

  it.each(vectors.sets)("parses the set: $name", (entry) => {
    const parsed = parseAutonomousSourcingRolePersonaSet(entry.personas, {
      ...rulesFor(entry.band),
      personasMax: vectors.rules.personasMax,
      targetCompanyIds: entry.targetCompanyIds,
    });
    if (entry.expected.outcome === "refused") {
      expect(parsed).toEqual(entry.expected);
    } else {
      expect(parsed.outcome).toBe("accepted");
    }
  });

  it("refuses a set that is not a list", () => {
    const rules = {
      ...rulesFor(band),
      personasMax: 15,
      targetCompanyIds: [],
    };
    for (const value of [null, {}, "personas", 3]) {
      expect(parseAutonomousSourcingRolePersonaSet(value, rules)).toEqual({
        outcome: "refused",
        path: "personas",
        reason: "shape_invalid",
      });
    }
  });

  it("names the set item in a refusal from one of its personas", () => {
    const [first, second] = vectors.sets[0]?.personas ?? [];
    const broken = {
      ...(second as AutonomousSourcingRolePersona),
      spec: {
        ...(second as AutonomousSourcingRolePersona).spec,
        keywords: ["payments"],
      },
    };
    const rules = {
      ...rulesFor(band),
      personasMax: 15,
      targetCompanyIds: vectors.sets[0]?.targetCompanyIds ?? [],
    };
    expect(
      parseAutonomousSourcingRolePersonaSet([first, broken], rules),
    ).toEqual({
      outcome: "refused",
      path: "personas[1].spec.keywords",
      reason: "unknown_field",
    });
    expect(parseAutonomousSourcingRolePersonaSet([first, 7], rules)).toEqual({
      outcome: "refused",
      path: "personas[1]",
      reason: "shape_invalid",
    });
  });
});

describe("autonomous sourcing role persona schema", () => {
  const sample = vectors.personas[0]?.persona;

  it("holds exactly the closed list of keys", () => {
    expect(
      Object.keys(autonomousSourcingRolePersonaSchema.shape).sort(),
    ).toEqual(["label", "rationale", "spec"]);
    expect(
      Object.keys(autonomousSourcingRolePersonaSpecSchema.shape).sort(),
    ).toEqual([
      "currentEmployers",
      "educationLevel",
      "employment",
      "experienceYears",
      "locations",
      "minTenureMonths",
      "pastEmployers",
      "schemaVersion",
      "titles",
    ]);
    expect(
      Object.keys(
        autonomousSourcingRolePersonaSpecSchema.shape.experienceYears.shape,
      ).sort(),
    ).toEqual(["max", "min"]);
  });

  it("accepts the sample persona", () => {
    expect(autonomousSourcingRolePersonaSchema.safeParse(sample).success).toBe(
      true,
    );
  });

  it.each(["keywords", "skills", "criteria"])(
    "refuses a %s key as an unknown field at every level",
    (key) => {
      const persona = sample as AutonomousSourcingRolePersona;
      const cases = [
        { path: key, value: { ...persona, [key]: "x" } },
        {
          path: `spec.${key}`,
          value: { ...persona, spec: { ...persona.spec, [key]: "x" } },
        },
        {
          path: `spec.experienceYears.${key}`,
          value: {
            ...persona,
            spec: {
              ...persona.spec,
              experienceYears: { ...persona.spec.experienceYears, [key]: "x" },
            },
          },
        },
      ];
      for (const { path, value } of cases) {
        expect(
          parseAutonomousSourcingRolePersona(value, rulesFor(band)),
        ).toEqual({ outcome: "refused", path, reason: "unknown_field" });
      }
    },
  );
});
