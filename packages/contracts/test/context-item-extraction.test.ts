import {
  contextBrainCompanySections,
  contextBrainRoleSections,
  contextFactSubjects,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  contextItemExtractionJsonSchema,
  contextItemExtractionOutputSchema,
  contextItemExtractionSchemaVersion,
  contextItemExtractionSectionNames,
} from "../src/index.js";

type Schema = Readonly<Record<string, unknown>>;

/** The keywords the persisted schema uses, interpreted as a strict-output validator would. */
function conforms(schema: Schema, value: unknown): boolean {
  const types = ([] as unknown[]).concat(schema.type);
  const typeOk = types.some((type) => {
    if (type === "null") return value === null;
    if (type === "string") return typeof value === "string";
    if (type === "integer") return Number.isInteger(value);
    if (type === "array") return Array.isArray(value);
    if (type === "object")
      return (
        typeof value === "object" && value !== null && !Array.isArray(value)
      );
    return false;
  });
  if (!typeOk) return false;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (typeof value === "string") {
    const length = [...value].length;
    if (typeof schema.minLength === "number" && length < schema.minLength)
      return false;
    if (typeof schema.maxLength === "number" && length > schema.maxLength)
      return false;
  }
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum)
      return false;
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems)
      return false;
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems)
      return false;
    if (schema.items !== undefined)
      return value.every((item) => conforms(schema.items as Schema, item));
  }
  if (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    schema.properties !== undefined
  ) {
    const properties = schema.properties as Record<string, Schema>;
    const record = value as Record<string, unknown>;
    if (!(schema.required as string[]).every((key) => key in record))
      return false;
    return Object.entries(record).every(
      ([key, child]) =>
        key in properties && conforms(properties[key] as Schema, child),
    );
  }
  return true;
}

function fact(overrides: Record<string, unknown> = {}) {
  return {
    scope: "company",
    roleRef: null,
    section: "what_they_do",
    subject: "organisation",
    statement: "They sell freight software to carriers.",
    quotes: [{ segment: 1, text: "freight software for carriers" }],
    ...overrides,
  };
}

const accepted: readonly unknown[] = [
  { facts: [] },
  { facts: [fact()] },
  {
    facts: [
      fact({
        scope: "role",
        roleRef: "role_1",
        section: "must_have",
        subject: "leadership",
        quotes: [
          { segment: 2, text: "two backend engineers" },
          { segment: 9, text: "x" },
          { segment: 9, text: "y" },
        ],
      }),
    ],
  },
  { facts: Array.from({ length: 60 }, () => fact()) },
  { facts: [fact({ statement: "s".repeat(400) })] },
];

const refused: readonly [string, unknown][] = [
  ["not an object", []],
  ["a missing facts key", {}],
  ["an extra top-level key", { facts: [], note: "hello" }],
  ["more than 60 facts", { facts: Array.from({ length: 61 }, () => fact()) }],
  ["an extra fact key", { facts: [fact({ confidence: 0.9 })] }],
  [
    "a missing fact key",
    {
      facts: [
        Object.fromEntries(
          Object.entries(fact()).filter(([key]) => key !== "subject"),
        ),
      ],
    },
  ],
  ["an unknown scope", { facts: [fact({ scope: "team" })] }],
  ["an unknown section", { facts: [fact({ section: "pricing" })] }],
  ["an unknown subject", { facts: [fact({ subject: "candidate" })] }],
  ["an empty statement", { facts: [fact({ statement: "" })] }],
  ["a long statement", { facts: [fact({ statement: "s".repeat(401) })] }],
  ["no quotes", { facts: [fact({ quotes: [] })] }],
  [
    "four quotes",
    {
      facts: [
        fact({
          quotes: Array.from({ length: 4 }, (_, index) => ({
            segment: index + 1,
            text: "quote",
          })),
        }),
      ],
    },
  ],
  [
    "a segment below one",
    { facts: [fact({ quotes: [{ segment: 0, text: "quote" }] })] },
  ],
  [
    "a fractional segment",
    { facts: [fact({ quotes: [{ segment: 1.5, text: "quote" }] })] },
  ],
  ["an empty quote", { facts: [fact({ quotes: [{ segment: 1, text: "" }] })] }],
  [
    "a long quote",
    { facts: [fact({ quotes: [{ segment: 1, text: "q".repeat(601) }] })] },
  ],
  [
    "an extra quote key",
    {
      facts: [fact({ quotes: [{ segment: 1, text: "quote", offset: 4 }] })],
    },
  ],
  ["a numeric role reference", { facts: [fact({ roleRef: 3 })] }],
];

describe("context item extraction output", () => {
  it("is version 1", () => {
    expect(contextItemExtractionSchemaVersion).toBe(1);
  });

  it("names the Company sections then the Role sections", () => {
    expect(contextItemExtractionSectionNames).toEqual([
      ...contextBrainCompanySections,
      ...contextBrainRoleSections,
    ]);
    expect(new Set(contextItemExtractionSectionNames).size).toBe(17);
  });

  it.each(accepted.map((value, index) => [index, value] as const))(
    "accepts fixture %i in both the Zod schema and the persisted JSON Schema",
    (_index, value) => {
      expect(contextItemExtractionOutputSchema.safeParse(value).success).toBe(
        true,
      );
      expect(conforms(contextItemExtractionJsonSchema, value)).toBe(true);
    },
  );

  it.each(refused)(
    "refuses %s in both the Zod schema and the persisted JSON Schema",
    (_name, value) => {
      expect(contextItemExtractionOutputSchema.safeParse(value).success).toBe(
        false,
      );
      expect(conforms(contextItemExtractionJsonSchema, value)).toBe(false);
    },
  );

  it("takes its vocabulary from the domain", () => {
    const factSchema = contextItemExtractionJsonSchema.properties.facts.items;
    expect(factSchema.properties.section.enum).toEqual(
      contextItemExtractionSectionNames,
    );
    expect(factSchema.properties.subject.enum).toEqual(contextFactSubjects);
  });

  it("is a strict-output shape: every property required, nothing open, no nullable array", () => {
    function walk(schema: Schema, path: string): void {
      if (schema.type === "object") {
        const properties = Object.keys(schema.properties as object);
        expect(schema.additionalProperties, path).toBe(false);
        expect([...(schema.required as string[])].sort(), path).toEqual(
          properties.sort(),
        );
        for (const [key, child] of Object.entries(
          schema.properties as Record<string, Schema>,
        ))
          walk(child, `${path}.${key}`);
      }
      if (schema.type === "array") walk(schema.items as Schema, `${path}[]`);
      if (Array.isArray(schema.type)) {
        expect(schema.type, path).not.toContain("array");
        expect(schema.type, path).not.toContain("object");
      }
    }
    walk(contextItemExtractionJsonSchema, "$");
    const nullable: string[] = [];
    (function collect(schema: Schema, path: string): void {
      if (Array.isArray(schema.type)) nullable.push(path);
      for (const [key, child] of Object.entries(
        (schema.properties ?? {}) as Record<string, Schema>,
      ))
        collect(child, `${path}.${key}`);
      if (schema.items !== undefined)
        collect(schema.items as Schema, `${path}[]`);
    })(contextItemExtractionJsonSchema, "$");
    expect(nullable).toEqual(["$.facts[].roleRef"]);
  });
});
