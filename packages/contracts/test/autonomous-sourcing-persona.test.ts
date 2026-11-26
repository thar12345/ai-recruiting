import { describe, expect, it } from "vitest";

import {
  autonomousSourcingPersonaAgentJsonSchema,
  autonomousSourcingPersonaAgentOutputSchema,
  autonomousSourcingPersonaProtectedAttributeFindings,
  autonomousSourcingSearchDropReasons,
  autonomousSourcingSearchFailureReasons,
  autonomousSourcingSearchQueryMentionsProtectedAttribute,
  autonomousSourcingStoredPersonaSchema,
} from "../src/index.ts";

const validOutput = {
  education: null,
  employment: null,
  experienceYears: { max: 12, min: 5 },
  locations: ["London"],
  minTenureMonths: null,
  rationale: "Senior engineers who run payment systems at scale.",
  titles: ["Staff Engineer", "Engineering Manager"],
};

const storedPersona = {
  company: {
    providerCompanyId: "exa-company-1",
    targetCompanyId: "11111111-1111-4111-8111-111111111111",
  },
  education: null,
  employment: "current",
  experienceYears: { max: null, min: 5 },
  locations: [],
  minTenureMonths: 12,
  rationale: "Senior engineers who run payment systems at scale.",
  schemaVersion: 1,
  sourceGroup: "mentioned",
  titles: ["Staff Engineer"],
};

function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([entry]) => entry !== key),
  );
}

function parses(value: unknown) {
  return autonomousSourcingPersonaAgentOutputSchema.safeParse(value).success;
}

describe("persona agent output", () => {
  it("accepts a complete persona, with the defaults left null", () => {
    expect(parses(validOutput)).toBe(true);
    expect(
      parses({
        ...validOutput,
        education: "A degree in computer science",
        employment: "either",
        experienceYears: { max: null, min: 0 },
        locations: [],
        minTenureMonths: 0,
      }),
    ).toBe(true);
  });

  it("refuses an extra or a missing key", () => {
    expect(parses({ ...validOutput, age: 30 })).toBe(false);
    expect(parses({ ...validOutput, sourceGroup: "mentioned" })).toBe(false);
    for (const key of Object.keys(validOutput)) {
      expect(parses(without(validOutput, key))).toBe(false);
    }
    expect(
      parses({ ...validOutput, experienceYears: { max: 12, min: 5, x: 1 } }),
    ).toBe(false);
  });

  it("refuses no titles, nine titles and duplicate titles", () => {
    expect(parses({ ...validOutput, titles: [] })).toBe(false);
    expect(
      parses({
        ...validOutput,
        titles: Array.from({ length: 9 }, (_, index) => `Title ${index}`),
      }),
    ).toBe(false);
    expect(
      parses({
        ...validOutput,
        titles: Array.from({ length: 8 }, (_, index) => `Title ${index}`),
      }),
    ).toBe(true);
    expect(
      parses({ ...validOutput, titles: ["Staff Engineer", "staff engineer"] }),
    ).toBe(false);
  });

  it("refuses six locations and a blank or padded string", () => {
    expect(
      parses({
        ...validOutput,
        locations: Array.from({ length: 6 }, (_, index) => `City ${index}`),
      }),
    ).toBe(false);
    expect(parses({ ...validOutput, titles: [" Staff Engineer"] })).toBe(false);
    expect(parses({ ...validOutput, titles: [""] })).toBe(false);
    expect(parses({ ...validOutput, locations: ["A|B"] })).toBe(false);
    expect(parses({ ...validOutput, titles: ["x".repeat(101)] })).toBe(false);
  });

  it("refuses an experience range that ends before it starts", () => {
    expect(
      parses({ ...validOutput, experienceYears: { max: 4, min: 5 } }),
    ).toBe(false);
    expect(
      parses({ ...validOutput, experienceYears: { max: 5, min: 5 } }),
    ).toBe(true);
    expect(
      parses({ ...validOutput, experienceYears: { max: 51, min: 5 } }),
    ).toBe(false);
    expect(
      parses({ ...validOutput, experienceYears: { max: null, min: 1.5 } }),
    ).toBe(false);
  });

  it("refuses a calendar year in a title, a location or the education", () => {
    expect(
      parses({ ...validOutput, education: "Graduated in 2012 from a college" }),
    ).toBe(false);
    expect(parses({ ...validOutput, titles: ["Engineer since 2010"] })).toBe(
      false,
    );
    expect(parses({ ...validOutput, locations: ["London 2012"] })).toBe(false);
    expect(
      parses({ ...validOutput, titles: ["Engineer, 10 years of experience"] }),
    ).toBe(true);
  });

  it("refuses a rationale with a line break, or an empty or long one", () => {
    expect(parses({ ...validOutput, rationale: "Line one.\nLine two." })).toBe(
      false,
    );
    expect(parses({ ...validOutput, rationale: "" })).toBe(false);
    expect(parses({ ...validOutput, rationale: " padded " })).toBe(false);
    expect(parses({ ...validOutput, rationale: "a".repeat(301) })).toBe(false);
    expect(parses({ ...validOutput, rationale: "a".repeat(300) })).toBe(true);
  });

  it("refuses an employment, a tenure or a type outside the closed shape", () => {
    expect(parses({ ...validOutput, employment: "retired" })).toBe(false);
    expect(parses({ ...validOutput, minTenureMonths: 121 })).toBe(false);
    expect(parses({ ...validOutput, minTenureMonths: -1 })).toBe(false);
    expect(parses({ ...validOutput, minTenureMonths: 12.5 })).toBe(false);
    expect(parses({ ...validOutput, titles: "Staff Engineer" })).toBe(false);
  });
});

type JsonSchemaNode = Readonly<{
  type?: string | readonly string[];
  enum?: readonly unknown[];
  properties?: Readonly<Record<string, JsonSchemaNode>>;
  required?: readonly string[];
  additionalProperties?: boolean;
  items?: JsonSchemaNode;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
}>;

/** The keywords the persona schema uses, enough to compare it with Zod. */
function satisfies(schema: JsonSchemaNode, value: unknown): boolean {
  const types = schema.type === undefined ? [] : [schema.type].flat();
  const actual =
    value === null
      ? "null"
      : Array.isArray(value)
        ? "array"
        : Number.isInteger(value)
          ? "integer"
          : typeof value;
  if (types.length > 0 && !types.includes(actual)) return false;
  if (schema.enum !== undefined && !schema.enum.includes(value)) return false;
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      return false;
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      return false;
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return false;
    if (schema.maximum !== undefined && value > schema.maximum) return false;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      return false;
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      return false;
    }
    if (schema.items !== undefined) {
      const items = schema.items;
      if (!value.every((item) => satisfies(items, item))) return false;
    }
  }
  if (actual === "object" && schema.properties !== undefined) {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in record)) return false;
    }
    for (const [key, entry] of Object.entries(record)) {
      const property = schema.properties[key];
      if (property === undefined) {
        if (schema.additionalProperties === false) return false;
      } else if (!satisfies(property, entry)) {
        return false;
      }
    }
  }
  return true;
}

function strictObjects(node: JsonSchemaNode): readonly JsonSchemaNode[] {
  const nested = Object.values(node.properties ?? {}).flatMap((child) => [
    ...strictObjects(child),
    ...(child.items === undefined ? [] : strictObjects(child.items)),
  ]);
  return node.properties === undefined ? nested : [node, ...nested];
}

describe("persona agent JSON schema", () => {
  const schema = autonomousSourcingPersonaAgentJsonSchema as JsonSchemaNode;

  it("is strict: every object is closed and lists every key as required", () => {
    const objects = strictObjects(schema);
    expect(objects).toHaveLength(2);
    for (const node of objects) {
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required ?? [])].sort()).toEqual(
        Object.keys(node.properties ?? {}).sort(),
      );
    }
  });

  it("agrees with Zod on valid and invalid output", () => {
    const fixtures: readonly unknown[] = [
      validOutput,
      { ...validOutput, employment: "former", minTenureMonths: 0 },
      { ...validOutput, education: "A degree", locations: [] },
      { ...validOutput, experienceYears: { max: null, min: 3 } },
      { ...validOutput, age: 30 },
      { ...validOutput, titles: [] },
      { ...validOutput, locations: ["a", "b", "c", "d", "e", "f"] },
      { ...validOutput, employment: "retired" },
      { ...validOutput, minTenureMonths: 121 },
      { ...validOutput, rationale: "" },
      { ...validOutput, rationale: "a".repeat(301) },
      { ...validOutput, experienceYears: { max: 5, min: 51 } },
      { ...validOutput, experienceYears: { min: 1 } },
      { employment: null },
    ];
    for (const fixture of fixtures) {
      expect(satisfies(schema, fixture), JSON.stringify(fixture)).toBe(
        parses(fixture),
      );
    }
  });
});

describe("stored persona", () => {
  it("accepts exactly the stored keys", () => {
    expect(
      autonomousSourcingStoredPersonaSchema.safeParse(storedPersona).success,
    ).toBe(true);
  });

  it("accepts the source group of every company the engine lists, and no other", () => {
    for (const sourceGroup of [
      "mentioned",
      "member",
      "recommended",
      "market",
    ]) {
      expect(
        autonomousSourcingStoredPersonaSchema.safeParse({
          ...storedPersona,
          sourceGroup,
        }).success,
      ).toBe(true);
    }
    expect(
      autonomousSourcingStoredPersonaSchema.safeParse({
        ...storedPersona,
        sourceGroup: "other",
      }).success,
    ).toBe(false);
  });

  it("refuses an unknown or missing key and a wrong schema version", () => {
    expect(
      autonomousSourcingStoredPersonaSchema.safeParse({
        ...storedPersona,
        extra: true,
      }).success,
    ).toBe(false);
    expect(
      autonomousSourcingStoredPersonaSchema.safeParse({
        ...storedPersona,
        schemaVersion: 2,
      }).success,
    ).toBe(false);
    expect(
      autonomousSourcingStoredPersonaSchema.safeParse(
        without(storedPersona, "sourceGroup"),
      ).success,
    ).toBe(false);
    expect(
      autonomousSourcingStoredPersonaSchema.safeParse({
        ...storedPersona,
        company: { providerCompanyId: "x", targetCompanyId: "not-a-uuid" },
      }).success,
    ).toBe(false);
  });
});

describe("persona protected attribute screen", () => {
  const clean = {
    education: null,
    locations: ["London"],
    rationale: "Senior engineers who run payment systems.",
    titles: ["Staff Engineer"],
  };

  it("finds nothing in a persona that asks for experience in years", () => {
    expect(
      autonomousSourcingPersonaProtectedAttributeFindings({
        ...clean,
        education: "10 years of experience in payments",
      }),
    ).toEqual([]);
  });

  it.each([
    ["female", "female"],
    ["under 30", "under 30"],
    ["young", "young"],
    ["Gen Z", "Gen Z"],
  ])("flags %s in each field with its path", (_name, text) => {
    expect(
      autonomousSourcingPersonaProtectedAttributeFindings({
        ...clean,
        titles: ["Staff Engineer", text],
      }),
    ).toEqual([{ path: "titles[1]" }]);
    expect(
      autonomousSourcingPersonaProtectedAttributeFindings({
        ...clean,
        locations: [text],
      }),
    ).toEqual([{ path: "locations[0]" }]);
    expect(
      autonomousSourcingPersonaProtectedAttributeFindings({
        ...clean,
        education: text,
      }),
    ).toEqual([{ path: "education" }]);
    expect(
      autonomousSourcingPersonaProtectedAttributeFindings({
        ...clean,
        rationale: `The ideal candidate is ${text}.`,
      }),
    ).toEqual([{ path: "rationale" }]);
  });

  it("reports every flagged place", () => {
    expect(
      autonomousSourcingPersonaProtectedAttributeFindings({
        education: "young graduates",
        locations: ["London"],
        rationale: "Women who lead teams.",
        titles: ["Male engineer"],
      }),
    ).toEqual([
      { path: "titles[0]" },
      { path: "education" },
      { path: "rationale" },
    ]);
  });
});

describe("the search query screen", () => {
  it("refuses a query that asks for an age, a generation or a gender", () => {
    for (const query of [
      "female staff engineers at Acme",
      "staff engineers under 30 at Acme",
      "Gen Z designers at Acme in London",
    ]) {
      expect(
        autonomousSourcingSearchQueryMentionsProtectedAttribute(query),
      ).toBe(true);
    }
  });

  it("lets a query that states years of experience or a company through", () => {
    for (const query of [
      "Staff Engineer or Engineering Manager at Acme Payments (acme.example) in London",
      "engineers with 10 years of experience at Acme",
    ]) {
      expect(
        autonomousSourcingSearchQueryMentionsProtectedAttribute(query),
      ).toBe(false);
    }
  });
});

describe("the search vocabularies", () => {
  it("keep the failure reasons and drop reasons closed and free of repeats", () => {
    expect(new Set(autonomousSourcingSearchFailureReasons).size).toBe(
      autonomousSourcingSearchFailureReasons.length,
    );
    expect(autonomousSourcingSearchFailureReasons).toContain("query_refused");
    expect(autonomousSourcingSearchFailureReasons).toContain(
      "search_interrupted",
    );
    expect(autonomousSourcingSearchDropReasons).toEqual([
      "quarantined",
      "employer",
      "title",
      "location",
      "experience",
      "tenure",
      "suppressed",
      "pipeline",
      "duplicate",
      "identityConflict",
      "redactedProfile",
    ]);
  });
});
