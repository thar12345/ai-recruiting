import { describe, expect, it } from "vitest";

import {
  autonomousSourcingPersonaEmployments,
  autonomousSourcingRolePersonaEducationLevels,
  autonomousSourcingRolePersonaLimits,
} from "@provena/domain";

import {
  autonomousSourcingRolePersonaWriterAnswerSchema,
  autonomousSourcingRolePersonaWriterCompanyRefPattern,
  autonomousSourcingRolePersonaWriterJsonSchema,
  autonomousSourcingRolePersonaWriterLimits,
  autonomousSourcingRolePersonaWriterPersonaRefPattern,
} from "../src/index.ts";

const spec = {
  currentEmployers: ["t1", "t2"],
  educationLevel: "none",
  employment: "current",
  experienceYears: { max: null, min: 5 },
  locations: ["Berlin"],
  minTenureMonths: 12,
  pastEmployers: [],
  titles: ["Staff Engineer"],
};

const persona = {
  label: "Platform engineers",
  rationale: "Engineers at infrastructure companies with the same titles.",
  replaces: null,
  spec,
};

const answer = { keep: ["p1"], personas: [persona] };

function parses(value: unknown): boolean {
  return autonomousSourcingRolePersonaWriterAnswerSchema.safeParse(value)
    .success;
}

type JsonNode = Readonly<Record<string, unknown>>;

/** Every object schema of the JSON schema: strict, with every property required. */
function objectNodes(node: unknown, path = "$"): readonly [string, JsonNode][] {
  if (typeof node !== "object" || node === null) return [];
  const record = node as JsonNode;
  const own: [string, JsonNode][] =
    record.type === "object" ? [[path, record]] : [];
  return [
    ...own,
    ...Object.entries(record).flatMap(([key, child]) =>
      Array.isArray(child)
        ? child.flatMap((item, index) =>
            objectNodes(item, `${path}.${key}[${String(index)}]`),
          )
        : objectNodes(child, `${path}.${key}`),
    ),
  ];
}

describe("persona writer answer", () => {
  it("accepts a set that keeps and replaces, and an empty set", () => {
    expect(parses(answer)).toBe(true);
    expect(parses({ keep: [], personas: [] })).toBe(true);
    expect(
      parses({ keep: [], personas: [{ ...persona, replaces: "p3" }] }),
    ).toBe(true);
  });

  it("refuses an extra or a missing key at every level", () => {
    expect(parses({ ...answer, summary: "x" })).toBe(false);
    expect(parses({ keep: [] })).toBe(false);
    expect(parses({ personas: [] })).toBe(false);
    for (const key of ["label", "rationale", "replaces", "spec"]) {
      const without = Object.fromEntries(
        Object.entries(persona).filter(([entry]) => entry !== key),
      );
      expect(parses({ keep: [], personas: [without] })).toBe(false);
    }
    for (const key of Object.keys(spec)) {
      const without = Object.fromEntries(
        Object.entries(spec).filter(([entry]) => entry !== key),
      );
      expect(
        parses({ keep: [], personas: [{ ...persona, spec: without }] }),
      ).toBe(false);
    }
  });

  it("has no place for a must-have, a skill or any criterion beyond the eight fields", () => {
    for (const extra of [
      "skills",
      "keywords",
      "mustHaves",
      "requirements",
      "industries",
      "schemaVersion",
    ]) {
      expect(
        parses({
          keep: [],
          personas: [{ ...persona, spec: { ...spec, [extra]: ["x"] } }],
        }),
      ).toBe(false);
      expect(
        parses({ keep: [], personas: [{ ...persona, [extra]: ["x"] }] }),
      ).toBe(false);
    }
    expect(
      parses({
        keep: [],
        personas: [
          {
            ...persona,
            spec: { ...spec, experienceYears: { max: 9, min: 1, notes: "x" } },
          },
        ],
      }),
    ).toBe(false);
  });

  it("holds companies and personas to refs, never ids", () => {
    for (const ref of ["t1", "t12", "t999"]) {
      expect(
        autonomousSourcingRolePersonaWriterCompanyRefPattern.test(ref),
      ).toBe(true);
    }
    for (const ref of ["t", "t0", "t1000", "T1", "p1", "t1 ", "t01"]) {
      expect(
        autonomousSourcingRolePersonaWriterCompanyRefPattern.test(ref),
      ).toBe(false);
    }
    for (const ref of ["p1", "p9", "p30", "p99"]) {
      expect(
        autonomousSourcingRolePersonaWriterPersonaRefPattern.test(ref),
      ).toBe(true);
    }
    for (const ref of ["p", "p0", "p100", "P1", "t1", "p1 ", "p01"]) {
      expect(
        autonomousSourcingRolePersonaWriterPersonaRefPattern.test(ref),
      ).toBe(false);
    }
    expect(
      parses({
        keep: [],
        personas: [
          {
            ...persona,
            spec: {
              ...spec,
              currentEmployers: ["b68118bf-023e-42e9-9a16-4018e7c23f26"],
            },
          },
        ],
      }),
    ).toBe(false);
    expect(
      parses({ keep: ["b68118bf-023e-42e9-9a16-4018e7c23f26"], personas: [] }),
    ).toBe(false);
  });

  it("holds the counts and lengths to the ceilings", () => {
    const limits = autonomousSourcingRolePersonaWriterLimits;
    expect(limits.personasMaximum).toBe(30);
    expect(limits.employersMaximum).toBe(50);
    expect(parses({ keep: [], personas: Array(31).fill(persona) })).toBe(false);
    expect(parses({ keep: [], personas: Array(30).fill(persona) })).toBe(true);
    expect(
      parses({
        keep: [],
        personas: [
          {
            ...persona,
            spec: {
              ...spec,
              currentEmployers: Array.from({ length: 51 }, () => "t1"),
            },
          },
        ],
      }),
    ).toBe(false);
    expect(
      parses({
        keep: [],
        personas: [{ ...persona, label: "x".repeat(81) }],
      }),
    ).toBe(false);
    expect(
      parses({
        keep: [],
        personas: [{ ...persona, rationale: "x".repeat(301) }],
      }),
    ).toBe(false);
  });

  it("takes a nullable maximum for years and a nullable replaces", () => {
    expect(
      parses({
        keep: [],
        personas: [
          {
            ...persona,
            spec: { ...spec, experienceYears: { max: 12, min: 3 } },
          },
        ],
      }),
    ).toBe(true);
    expect(
      parses({
        keep: [],
        personas: [
          { ...persona, spec: { ...spec, experienceYears: { min: 3 } } },
        ],
      }),
    ).toBe(false);
    expect(
      parses({ keep: [], personas: [{ ...persona, replaces: undefined }] }),
    ).toBe(false);
  });
});

describe("persona writer JSON schema", () => {
  const schema = autonomousSourcingRolePersonaWriterJsonSchema;

  it("is strict at every object: nothing else allowed, every property required", () => {
    const nodes = objectNodes(schema);
    expect(nodes.length).toBe(4);
    for (const [path, node] of nodes) {
      expect(node.additionalProperties, path).toBe(false);
      expect([...(node.required as string[])].sort(), path).toEqual(
        Object.keys(node.properties as object).sort(),
      );
    }
  });

  it("uses anyOf for nullable values and never a type array", () => {
    expect(JSON.stringify(schema)).not.toMatch(/"type":\[/u);
    const personaSchema = (schema.properties.personas.items as JsonNode)
      .properties as Record<string, JsonNode>;
    expect(personaSchema.replaces!.anyOf).toEqual([
      {
        pattern: autonomousSourcingRolePersonaWriterPersonaRefPattern.source,
        type: "string",
      },
      { type: "null" },
    ]);
  });

  it("carries the same limits, patterns and enums as the Zod schema", () => {
    const limits = autonomousSourcingRolePersonaWriterLimits;
    const itemProperties = schema.properties.personas.items.properties;
    const specProperties = itemProperties.spec.properties;
    expect(schema.properties.keep.maxItems).toBe(limits.keepMaximum);
    expect(schema.properties.keep.items.pattern).toBe(
      autonomousSourcingRolePersonaWriterPersonaRefPattern.source,
    );
    expect(schema.properties.personas.maxItems).toBe(limits.personasMaximum);
    expect(itemProperties.label.maxLength).toBe(
      autonomousSourcingRolePersonaLimits.labelLength,
    );
    expect(itemProperties.rationale.maxLength).toBe(
      autonomousSourcingRolePersonaLimits.rationaleLength,
    );
    for (const key of ["currentEmployers", "pastEmployers"] as const) {
      expect(specProperties[key].maxItems).toBe(limits.employersMaximum);
      expect(specProperties[key].items.pattern).toBe(
        autonomousSourcingRolePersonaWriterCompanyRefPattern.source,
      );
    }
    expect(specProperties.titles.maxItems).toBe(
      autonomousSourcingRolePersonaLimits.titlesMaximum,
    );
    expect(specProperties.titles.items.maxLength).toBe(
      autonomousSourcingRolePersonaLimits.titleLength,
    );
    expect(specProperties.locations.maxItems).toBe(
      autonomousSourcingRolePersonaLimits.locationsMaximum,
    );
    expect(specProperties.locations.items.maxLength).toBe(
      autonomousSourcingRolePersonaLimits.locationLength,
    );
    expect(specProperties.educationLevel.enum).toEqual([
      ...autonomousSourcingRolePersonaEducationLevels,
    ]);
    expect(specProperties.employment.enum).toEqual([
      ...autonomousSourcingPersonaEmployments,
    ]);
  });

  it("names exactly the keys the Zod schema parses", () => {
    expect(Object.keys(schema.properties).sort()).toEqual(
      Object.keys(autonomousSourcingRolePersonaWriterAnswerSchema.shape).sort(),
    );
    const specKeys = Object.keys(
      schema.properties.personas.items.properties.spec.properties,
    ).sort();
    expect(specKeys).toEqual(Object.keys(spec).sort());
  });
});
