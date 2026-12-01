import { contextBrainCompanySections } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  contextBrainCompositionJsonSchema,
  contextBrainCompositionOutputSchema,
  contextBrainCompositionSchemaVersion,
} from "../src/index.js";

type Schema = Readonly<Record<string, unknown>>;

/** The keywords the persisted schema uses, interpreted as a strict-output validator would. */
function conforms(schema: Schema, value: unknown): boolean {
  const types = ([] as unknown[]).concat(schema.type);
  const typeOk = types.some((type) => {
    if (type === "null") return value === null;
    if (type === "string") return typeof value === "string";
    if (type === "boolean") return typeof value === "boolean";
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
    text: "Northwind closed a Series C in March 2026.",
    factRefs: ["f1"],
    webRefs: ["w2"],
    previousRef: null,
    contradictsPrevious: false,
    ...overrides,
  };
}

function section(overrides: Record<string, unknown> = {}) {
  return {
    section: "stage_and_funding",
    coverage: "covered",
    items: [item()],
    ...overrides,
  };
}

const accepted: readonly unknown[] = [
  { sections: [section()], conflicts: [] },
  {
    sections: [
      section({ section: "what_they_do", coverage: "not_covered", items: [] }),
    ],
    conflicts: [],
  },
  {
    sections: [
      section({
        items: [
          item({ previousRef: "p12", contradictsPrevious: true }),
          item({ factRefs: [], webRefs: ["w1"] }),
        ],
      }),
    ],
    conflicts: [{ section: "stage_and_funding", refs: ["f1", "w2"] }],
  },
  {
    sections: contextBrainCompanySections.map((name) =>
      section({ section: name }),
    ),
    conflicts: [],
  },
  {
    sections: [section({ items: Array.from({ length: 25 }, () => item()) })],
    conflicts: Array.from({ length: 50 }, () => ({
      section: "what_they_do",
      refs: ["f1", "f2"],
    })),
  },
  {
    sections: [section({ items: [item({ text: "t".repeat(1500) })] })],
    conflicts: [],
  },
];

const refused: readonly [string, unknown][] = [
  ["not an object", []],
  ["a missing conflicts key", { sections: [section()] }],
  ["a missing sections key", { conflicts: [] }],
  [
    "an extra top-level key",
    { sections: [section()], conflicts: [], note: "x" },
  ],
  ["no sections", { sections: [], conflicts: [] }],
  [
    "nine sections",
    {
      sections: Array.from({ length: 9 }, () => section()),
      conflicts: [],
    },
  ],
  [
    "a Role section",
    { sections: [section({ section: "must_have" })], conflicts: [] },
  ],
  [
    "an unknown coverage",
    { sections: [section({ coverage: "partly" })], conflicts: [] },
  ],
  [
    "twenty-six items",
    {
      sections: [section({ items: Array.from({ length: 26 }, () => item()) })],
      conflicts: [],
    },
  ],
  [
    "an extra item key",
    {
      sections: [section({ items: [item({ confidence: 1 })] })],
      conflicts: [],
    },
  ],
  [
    "a missing item key",
    {
      sections: [
        section({
          items: [
            Object.fromEntries(
              Object.entries(item()).filter(([key]) => key !== "previousRef"),
            ),
          ],
        }),
      ],
      conflicts: [],
    },
  ],
  [
    "empty text",
    { sections: [section({ items: [item({ text: "" })] })], conflicts: [] },
  ],
  [
    "long text",
    {
      sections: [section({ items: [item({ text: "t".repeat(1501) })] })],
      conflicts: [],
    },
  ],
  [
    "a web reference among the fact references",
    {
      sections: [section({ items: [item({ factRefs: ["w1"] })] })],
      conflicts: [],
    },
  ],
  [
    "a fact reference among the web references",
    {
      sections: [section({ items: [item({ webRefs: ["f1"] })] })],
      conflicts: [],
    },
  ],
  [
    "a reference with a leading zero",
    {
      sections: [section({ items: [item({ factRefs: ["f01"] })] })],
      conflicts: [],
    },
  ],
  [
    "eleven fact references",
    {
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
      conflicts: [],
    },
  ],
  [
    "a previous reference of the wrong form",
    {
      sections: [section({ items: [item({ previousRef: "f1" })] })],
      conflicts: [],
    },
  ],
  [
    "a non-boolean contradiction flag",
    {
      sections: [section({ items: [item({ contradictsPrevious: "yes" })] })],
      conflicts: [],
    },
  ],
  [
    "a conflict with one reference",
    {
      sections: [section()],
      conflicts: [{ section: "what_they_do", refs: ["f1"] }],
    },
  ],
  [
    "a conflict with three references",
    {
      sections: [section()],
      conflicts: [{ section: "what_they_do", refs: ["f1", "f2", "w1"] }],
    },
  ],
  [
    "a conflict citing a previous reference",
    {
      sections: [section()],
      conflicts: [{ section: "what_they_do", refs: ["f1", "p1"] }],
    },
  ],
  [
    "fifty-one conflicts",
    {
      sections: [section()],
      conflicts: Array.from({ length: 51 }, () => ({
        section: "what_they_do",
        refs: ["f1", "f2"],
      })),
    },
  ],
  [
    "an extra conflict key",
    {
      sections: [section()],
      conflicts: [{ section: "what_they_do", refs: ["f1", "f2"], why: "x" }],
    },
  ],
];

describe("context brain composition output", () => {
  it("is version 1", () => {
    expect(contextBrainCompositionSchemaVersion).toBe(1);
  });

  it.each(accepted.map((value, index) => [index, value] as const))(
    "accepts fixture %i in both the Zod schema and the persisted JSON Schema",
    (_index, value) => {
      expect(contextBrainCompositionOutputSchema.safeParse(value).success).toBe(
        true,
      );
      expect(conforms(contextBrainCompositionJsonSchema, value)).toBe(true);
    },
  );

  it.each(refused)(
    "refuses %s in both the Zod schema and the persisted JSON Schema",
    (_name, value) => {
      expect(contextBrainCompositionOutputSchema.safeParse(value).success).toBe(
        false,
      );
      expect(conforms(contextBrainCompositionJsonSchema, value)).toBe(false);
    },
  );

  it("names exactly the Company sections the domain lists", () => {
    const sectionSchema =
      contextBrainCompositionJsonSchema.properties.sections.items;
    expect(sectionSchema.properties.section.enum).toEqual(
      contextBrainCompanySections,
    );
    expect(
      contextBrainCompositionJsonSchema.properties.conflicts.items.properties
        .section.enum,
    ).toEqual(contextBrainCompanySections);
  });

  it("is a strict-output shape: every property required, nothing open, one nullable string", () => {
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
    walk(contextBrainCompositionJsonSchema, "$");
    const nullable: string[] = [];
    (function collect(schema: Schema, path: string): void {
      if (Array.isArray(schema.type)) nullable.push(path);
      for (const [key, child] of Object.entries(
        (schema.properties ?? {}) as Record<string, Schema>,
      ))
        collect(child, `${path}.${key}`);
      if (schema.items !== undefined)
        collect(schema.items as Schema, `${path}[]`);
    })(contextBrainCompositionJsonSchema, "$");
    expect(nullable).toEqual(["$.sections[].items[].previousRef"]);
  });
});
