import {
  contextBrainRoleSections,
  roleBrainSeniorityLevels,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  roleContextBrainCompositionJsonSchema,
  roleContextBrainCompositionOutputSchema,
  roleContextBrainCompositionSchemaVersion,
} from "../src/index.js";

type Schema = Readonly<Record<string, unknown>>;

/** The keywords the persisted schema uses, interpreted as a strict-output validator would. */
function conforms(schema: Schema, value: unknown): boolean {
  if (Array.isArray(schema.anyOf))
    return (schema.anyOf as Schema[]).some((option) => conforms(option, value));
  const types = ([] as unknown[]).concat(schema.type);
  const typeOk = types.some((type) => {
    if (type === "null") return value === null;
    if (type === "string") return typeof value === "string";
    if (type === "boolean") return typeof value === "boolean";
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
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum)
      return false;
    if (typeof schema.maximum === "number" && value > schema.maximum)
      return false;
  }
  if (typeof value === "string") {
    const length = [...value].length;
    if (typeof schema.minLength === "number" && length < schema.minLength)
      return false;
    if (typeof schema.maxLength === "number" && length > schema.maxLength)
      return false;
    if (
      typeof schema.pattern === "string" &&
      !new RegExp(schema.pattern, "u").test(value)
    )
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

function item(overrides: Record<string, unknown> = {}) {
  return {
    text: "Four or more years of experience.",
    factRefs: ["f1"],
    previousRef: null,
    contradictsPrevious: false,
    ...overrides,
  };
}

function section(overrides: Record<string, unknown> = {}) {
  return {
    section: "must_have",
    coverage: "covered",
    items: [item()],
    ...overrides,
  };
}

function band(overrides: Record<string, unknown> = {}) {
  return {
    levelMin: "senior",
    levelMax: "lead",
    yearsMin: 4,
    yearsMax: 10,
    factRefs: ["f1", "f2"],
    ...overrides,
  };
}

function output(overrides: Record<string, unknown> = {}) {
  return {
    sections: [section()],
    conflicts: [],
    seniorityBand: null,
    ...overrides,
  };
}

const accepted: readonly unknown[] = [
  output(),
  output({ seniorityBand: band() }),
  output({
    sections: [
      section({ section: "seniority", coverage: "not_covered", items: [] }),
    ],
  }),
  output({
    sections: [
      section({
        items: [
          item({ previousRef: "p12", contradictsPrevious: true }),
          item({ factRefs: ["f1", "f2", "f3"] }),
        ],
      }),
    ],
    conflicts: [{ section: "must_have", refs: ["f1", "f2"] }],
  }),
  output({
    sections: contextBrainRoleSections.map((name) =>
      section({ section: name }),
    ),
    seniorityBand: band({
      levelMin: "junior",
      levelMax: "executive",
      yearsMin: 0,
      yearsMax: 50,
    }),
  }),
  output({
    sections: [section({ items: Array.from({ length: 25 }, () => item()) })],
    conflicts: Array.from({ length: 50 }, () => ({
      section: "must_have",
      refs: ["f1", "f2"],
    })),
  }),
  output({
    sections: [section({ items: [item({ text: "t".repeat(1500) })] })],
  }),
];

const refused: readonly [string, unknown][] = [
  ["not an object", []],
  ["a missing seniorityBand key", { sections: [section()], conflicts: [] }],
  ["a missing conflicts key", { sections: [section()], seniorityBand: null }],
  ["an extra top-level key", output({ note: "x" })],
  ["no sections", output({ sections: [] })],
  [
    "ten sections",
    output({ sections: Array.from({ length: 10 }, () => section()) }),
  ],
  [
    "a Company section",
    output({ sections: [section({ section: "what_they_do" })] }),
  ],
  [
    "the plural selling_points section",
    output({ sections: [section({ section: "selling_points" })] }),
  ],
  [
    "an unknown coverage",
    output({ sections: [section({ coverage: "partly" })] }),
  ],
  [
    "twenty-six items",
    output({
      sections: [section({ items: Array.from({ length: 26 }, () => item()) })],
    }),
  ],
  [
    "an extra item key",
    output({ sections: [section({ items: [item({ webRefs: [] })] })] }),
  ],
  [
    "a missing item key",
    output({
      sections: [
        section({
          items: [
            Object.fromEntries(
              Object.entries(item()).filter(([key]) => key !== "previousRef"),
            ),
          ],
        }),
      ],
    }),
  ],
  [
    "empty text",
    output({ sections: [section({ items: [item({ text: "" })] })] }),
  ],
  [
    "long text",
    output({
      sections: [section({ items: [item({ text: "t".repeat(1501) })] })],
    }),
  ],
  [
    "an item citing no fact",
    output({ sections: [section({ items: [item({ factRefs: [] })] })] }),
  ],
  [
    "a web reference",
    output({ sections: [section({ items: [item({ factRefs: ["w1"] })] })] }),
  ],
  [
    "a reference with a leading zero",
    output({ sections: [section({ items: [item({ factRefs: ["f01"] })] })] }),
  ],
  [
    "eleven fact references",
    output({
      sections: [
        section({
          items: [
            item({
              factRefs: Array.from(
                { length: 11 },
                (_, index) => `f${index + 1}`,
              ),
            }),
          ],
        }),
      ],
    }),
  ],
  [
    "a previous reference of the wrong form",
    output({ sections: [section({ items: [item({ previousRef: "f1" })] })] }),
  ],
  [
    "a non-boolean contradiction flag",
    output({
      sections: [section({ items: [item({ contradictsPrevious: "yes" })] })],
    }),
  ],
  [
    "a conflict with one reference",
    output({ conflicts: [{ section: "must_have", refs: ["f1"] }] }),
  ],
  [
    "a conflict citing a previous reference",
    output({ conflicts: [{ section: "must_have", refs: ["f1", "p1"] }] }),
  ],
  [
    "fifty-one conflicts",
    output({
      conflicts: Array.from({ length: 51 }, () => ({
        section: "must_have",
        refs: ["f1", "f2"],
      })),
    }),
  ],
  ["a band that is not an object", output({ seniorityBand: "senior" })],
  [
    "a band with an unknown level",
    output({ seniorityBand: band({ levelMin: "staff" }) }),
  ],
  [
    "a band with years above fifty",
    output({ seniorityBand: band({ yearsMax: 51 }) }),
  ],
  [
    "a band with negative years",
    output({ seniorityBand: band({ yearsMin: -1 }) }),
  ],
  [
    "a band with fractional years",
    output({ seniorityBand: band({ yearsMin: 2.5 }) }),
  ],
  ["a band citing no fact", output({ seniorityBand: band({ factRefs: [] }) })],
  ["a band with an extra key", output({ seniorityBand: band({ note: "x" }) })],
  [
    "a band missing its references",
    output({
      seniorityBand: Object.fromEntries(
        Object.entries(band()).filter(([key]) => key !== "factRefs"),
      ),
    }),
  ],
];

describe("role context brain composition output", () => {
  it("is version 1", () => {
    expect(roleContextBrainCompositionSchemaVersion).toBe(1);
  });

  it.each(accepted.map((value, index) => [index, value] as const))(
    "accepts fixture %i in both the Zod schema and the persisted JSON Schema",
    (_index, value) => {
      expect(
        roleContextBrainCompositionOutputSchema.safeParse(value).success,
      ).toBe(true);
      expect(conforms(roleContextBrainCompositionJsonSchema, value)).toBe(true);
    },
  );

  it.each(refused)(
    "refuses %s in both the Zod schema and the persisted JSON Schema",
    (_name, value) => {
      expect(
        roleContextBrainCompositionOutputSchema.safeParse(value).success,
      ).toBe(false);
      expect(conforms(roleContextBrainCompositionJsonSchema, value)).toBe(
        false,
      );
    },
  );

  it("names exactly the Role sections and the seniority ladder the domain lists", () => {
    const properties = roleContextBrainCompositionJsonSchema.properties;
    expect(properties.sections.items.properties.section.enum).toEqual(
      contextBrainRoleSections,
    );
    expect(properties.conflicts.items.properties.section.enum).toEqual(
      contextBrainRoleSections,
    );
    const bandSchema = properties.seniorityBand.anyOf[0];
    expect(bandSchema.properties.levelMin.enum).toEqual(
      roleBrainSeniorityLevels,
    );
    expect(bandSchema.properties.levelMax.enum).toEqual(
      roleBrainSeniorityLevels,
    );
  });

  it("is a strict-output shape: every property required, nothing open, two nullable fields", () => {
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
      if (Array.isArray(schema.anyOf))
        (schema.anyOf as Schema[]).forEach((option, index) =>
          walk(option, `${path}|${index}`),
        );
      if (Array.isArray(schema.type)) {
        expect(schema.type, path).not.toContain("array");
        expect(schema.type, path).not.toContain("object");
      }
    }
    walk(roleContextBrainCompositionJsonSchema, "$");
    const nullable: string[] = [];
    (function collect(schema: Schema, path: string): void {
      if (Array.isArray(schema.type)) nullable.push(path);
      if (Array.isArray(schema.anyOf)) {
        if ((schema.anyOf as Schema[]).some((option) => option.type === "null"))
          nullable.push(path);
        (schema.anyOf as Schema[]).forEach((option) => {
          if (option.type === "object") collect(option, path);
        });
      }
      for (const [key, child] of Object.entries(
        (schema.properties ?? {}) as Record<string, Schema>,
      ))
        collect(child, `${path}.${key}`);
      if (schema.items !== undefined)
        collect(schema.items as Schema, `${path}[]`);
    })(roleContextBrainCompositionJsonSchema, "$");
    expect(nullable.sort()).toEqual([
      "$.sections[].items[].previousRef",
      "$.seniorityBand",
    ]);
  });
});
