import { describe, expect, it } from "vitest";

import {
  autonomousSourcingLearningAgentJsonSchema,
  autonomousSourcingLearningAgentLimits,
  autonomousSourcingLearningAgentOutputSchema,
  autonomousSourcingLearningDecisionRefPattern,
  autonomousSourcingLearningLineRefPattern,
  autonomousSourcingLearningPersonaRefPattern,
  autonomousSourcingPersonaLearningAgentJsonSchema,
  autonomousSourcingPersonaLearningAgentOutputSchema,
} from "../src/index.ts";

const validOutput = {
  examples: [{ decisionRef: "d1" }, { decisionRef: "d7" }],
  lines: [
    {
      basedOnLineRef: null,
      decisionRefs: ["d1", "d2", "d3"],
      text: "Candidates from agencies were rejected as the wrong company type.",
    },
    {
      basedOnLineRef: "l2",
      decisionRefs: ["d4", "d5", "d6"],
      text: "Approved candidates all led a payments team.",
    },
  ],
};

function parses(value: unknown): boolean {
  return autonomousSourcingLearningAgentOutputSchema.safeParse(value).success;
}

function line(overrides: Record<string, unknown> = {}) {
  return { ...validOutput.lines[0]!, ...overrides };
}

describe("learning agent output", () => {
  it("accepts lines and examples, and accepts none of either", () => {
    expect(parses(validOutput)).toBe(true);
    expect(parses({ examples: [], lines: [] })).toBe(true);
  });

  it("refuses an extra or a missing key at every level", () => {
    expect(parses({ ...validOutput, summary: "x" })).toBe(false);
    expect(parses({ lines: validOutput.lines })).toBe(false);
    expect(parses({ examples: validOutput.examples })).toBe(false);
    expect(parses({ ...validOutput, lines: [line({ confidence: 1 })] })).toBe(
      false,
    );
    for (const key of ["basedOnLineRef", "decisionRefs", "text"]) {
      const without = Object.fromEntries(
        Object.entries(line()).filter(([entry]) => entry !== key),
      );
      expect(parses({ ...validOutput, lines: [without] })).toBe(false);
    }
    expect(
      parses({ ...validOutput, examples: [{ decisionRef: "d1", kind: "x" }] }),
    ).toBe(false);
  });

  it("accepts a line that cites too few decisions: code drops it, the answer stands", () => {
    expect(
      parses({ ...validOutput, lines: [line({ decisionRefs: [] })] }),
    ).toBe(true);
    expect(
      parses({ ...validOutput, lines: [line({ decisionRefs: ["d1"] })] }),
    ).toBe(true);
  });

  it("holds the refs to their patterns", () => {
    for (const ref of ["d0", "d1", "d12", "d999"]) {
      expect(autonomousSourcingLearningDecisionRefPattern.test(ref)).toBe(true);
    }
    for (const ref of ["d", "d1000", "D1", "1", "d1 ", "l1", "d-1", "d1.5"]) {
      expect(autonomousSourcingLearningDecisionRefPattern.test(ref)).toBe(
        false,
      );
    }
    for (const ref of ["l1", "l12", "l99"]) {
      expect(autonomousSourcingLearningLineRefPattern.test(ref)).toBe(true);
    }
    for (const ref of ["l", "l100", "d1", "L1", "l1 "]) {
      expect(autonomousSourcingLearningLineRefPattern.test(ref)).toBe(false);
    }
    expect(
      parses({ ...validOutput, lines: [line({ decisionRefs: ["12"] })] }),
    ).toBe(false);
    expect(
      parses({ ...validOutput, lines: [line({ basedOnLineRef: "d1" })] }),
    ).toBe(false);
    expect(parses({ ...validOutput, examples: [{ decisionRef: "x1" }] })).toBe(
      false,
    );
  });

  it("counts the line text in code points, as the JSON Schema and the database do", () => {
    const astral = (length: number) => "\u{1F600}".repeat(length);
    const limit = autonomousSourcingLearningAgentLimits.lineTextLength;
    // The text is twice the limit in UTF-16 units and exactly the limit in code points.
    expect(astral(limit).length).toBe(limit * 2);
    expect(
      parses({ ...validOutput, lines: [line({ text: astral(limit) })] }),
    ).toBe(true);
    expect(
      parses({ ...validOutput, lines: [line({ text: astral(limit + 1) })] }),
    ).toBe(false);
    // 151 code points are 302 units, past the limit in units and within it in code points.
    expect(
      parses({ ...validOutput, lines: [line({ text: astral(151) })] }),
    ).toBe(true);
    // The persisted schema is unchanged: its maxLength is still the limit.
    expect(
      autonomousSourcingLearningAgentJsonSchema.properties.lines.items
        .properties.text.maxLength,
    ).toBe(limit);
  });

  it("bounds the text, the lines, the citations and the examples", () => {
    const limits = autonomousSourcingLearningAgentLimits;
    expect(limits.linesMaximum).toBe(15);
    expect(limits.examplesMaximum).toBe(10);
    expect(limits.lineTextLength).toBe(300);
    expect(limits.decisionRefsPerLineMaximum).toBe(20);
    expect(parses({ ...validOutput, lines: [line({ text: "" })] })).toBe(false);
    expect(
      parses({ ...validOutput, lines: [line({ text: "a".repeat(300) })] }),
    ).toBe(true);
    expect(
      parses({ ...validOutput, lines: [line({ text: "a".repeat(301) })] }),
    ).toBe(false);
    expect(
      parses({
        ...validOutput,
        lines: Array.from({ length: 15 }, () => line()),
      }),
    ).toBe(true);
    expect(
      parses({
        ...validOutput,
        lines: Array.from({ length: 16 }, () => line()),
      }),
    ).toBe(false);
    expect(
      parses({
        ...validOutput,
        lines: [
          line({
            decisionRefs: Array.from({ length: 21 }, (_, index) => `d${index}`),
          }),
        ],
      }),
    ).toBe(false);
    expect(
      parses({
        ...validOutput,
        examples: Array.from({ length: 11 }, (_, index) => ({
          decisionRef: `d${index}`,
        })),
      }),
    ).toBe(false);
  });
});

type JsonSchemaNode = Readonly<{
  anyOf?: readonly JsonSchemaNode[];
  type?: string | readonly string[];
  pattern?: string;
  properties?: Readonly<Record<string, JsonSchemaNode>>;
  required?: readonly string[];
  additionalProperties?: boolean;
  items?: JsonSchemaNode;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
}>;

/** The keywords this schema uses, enough to compare it with Zod. */
function satisfies(schema: JsonSchemaNode, value: unknown): boolean {
  if (schema.anyOf !== undefined) {
    return schema.anyOf.some((branch) => satisfies(branch, value));
  }
  const types = schema.type === undefined ? [] : [schema.type].flat();
  const actual =
    value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (types.length > 0 && !types.includes(actual)) return false;
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      return false;
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      return false;
    }
    if (
      schema.pattern !== undefined &&
      !new RegExp(schema.pattern, "u").test(value)
    ) {
      return false;
    }
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      return false;
    }
    const items = schema.items;
    if (items !== undefined && !value.every((item) => satisfies(items, item))) {
      return false;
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

describe("learning agent JSON schema", () => {
  const schema = autonomousSourcingLearningAgentJsonSchema as JsonSchemaNode;

  it("is strict: every object is closed and lists every key as required", () => {
    const objects = strictObjects(schema);
    expect(objects).toHaveLength(3);
    for (const node of objects) {
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required ?? [])].sort()).toEqual(
        Object.keys(node.properties ?? {}).sort(),
      );
    }
  });

  it("never uses a nullable array, which strict mode does not accept", () => {
    expect(JSON.stringify(schema)).not.toContain('"array","null"');
    expect(JSON.stringify(schema)).not.toContain('["array"');
  });

  it("agrees with Zod on valid and invalid output", () => {
    const fixtures: readonly unknown[] = [
      validOutput,
      { examples: [], lines: [] },
      { ...validOutput, lines: [line({ decisionRefs: [] })] },
      { ...validOutput, summary: "x" },
      { lines: validOutput.lines },
      { ...validOutput, lines: [line({ confidence: 1 })] },
      { ...validOutput, lines: [line({ text: "" })] },
      { ...validOutput, lines: [line({ text: "a".repeat(301) })] },
      { ...validOutput, lines: [line({ basedOnLineRef: "d1" })] },
      { ...validOutput, lines: [line({ basedOnLineRef: "l100" })] },
      { ...validOutput, lines: [line({ decisionRefs: ["12"] })] },
      { ...validOutput, lines: Array.from({ length: 16 }, () => line()) },
      {
        ...validOutput,
        lines: [
          line({
            decisionRefs: Array.from({ length: 21 }, (_, index) => `d${index}`),
          }),
        ],
      },
      { ...validOutput, examples: [{ decisionRef: "x1" }] },
      {
        ...validOutput,
        examples: Array.from({ length: 11 }, () => ({ decisionRef: "d1" })),
      },
      null,
      [],
      "text",
    ];
    for (const fixture of fixtures) {
      expect(satisfies(schema, fixture), JSON.stringify(fixture)).toBe(
        parses(fixture),
      );
    }
  });
});

const personaOutput = {
  lines: [
    {
      basedOnLineRef: null,
      decisionRefs: ["d1", "d2", "d3"],
      personaRef: "p1",
      text: "People found by this persona who only did agency work were rejected.",
    },
    {
      basedOnLineRef: "l2",
      decisionRefs: ["d4", "d5", "d6"],
      personaRef: null,
      text: "Approved candidates all led a payments team.",
    },
  ],
};

function parsesPersona(value: unknown): boolean {
  return autonomousSourcingPersonaLearningAgentOutputSchema.safeParse(value)
    .success;
}

function personaLine(overrides: Record<string, unknown> = {}) {
  return { ...personaOutput.lines[0]!, ...overrides };
}

describe("persona-aware learning agent output (prompt version 2)", () => {
  it("accepts lines with a persona ref or none, and no lines", () => {
    expect(parsesPersona(personaOutput)).toBe(true);
    expect(parsesPersona({ lines: [] })).toBe(true);
  });

  it("refuses an examples key: the database chooses the examples", () => {
    expect(parsesPersona({ ...personaOutput, examples: [] })).toBe(false);
    expect(parsesPersona({ ...personaOutput, summary: "x" })).toBe(false);
  });

  it("refuses an extra or a missing key in a line", () => {
    expect(parsesPersona({ lines: [personaLine({ confidence: 1 })] })).toBe(
      false,
    );
    for (const key of [
      "basedOnLineRef",
      "decisionRefs",
      "personaRef",
      "text",
    ]) {
      const without = Object.fromEntries(
        Object.entries(personaLine()).filter(([entry]) => entry !== key),
      );
      expect(parsesPersona({ lines: [without] })).toBe(false);
    }
  });

  it("holds the persona ref to its pattern", () => {
    for (const ref of ["p1", "p12", "p99"]) {
      expect(autonomousSourcingLearningPersonaRefPattern.test(ref)).toBe(true);
    }
    for (const ref of ["p", "p100", "P1", "q1", "d1", "p1 ", "p-1", "p0.5"]) {
      expect(autonomousSourcingLearningPersonaRefPattern.test(ref)).toBe(false);
    }
    expect(parsesPersona({ lines: [personaLine({ personaRef: "q1" })] })).toBe(
      false,
    );
    expect(parsesPersona({ lines: [personaLine({ personaRef: "d1" })] })).toBe(
      false,
    );
  });

  it("keeps version 1's bounds on the lines, the text and the citations", () => {
    expect(
      parsesPersona({
        lines: Array.from({ length: 15 }, () => personaLine()),
      }),
    ).toBe(true);
    expect(
      parsesPersona({
        lines: Array.from({ length: 16 }, () => personaLine()),
      }),
    ).toBe(false);
    expect(parsesPersona({ lines: [personaLine({ text: "" })] })).toBe(false);
    expect(
      parsesPersona({ lines: [personaLine({ text: "a".repeat(301) })] }),
    ).toBe(false);
    expect(
      parsesPersona({
        lines: [
          personaLine({
            decisionRefs: Array.from({ length: 21 }, (_, index) => `d${index}`),
          }),
        ],
      }),
    ).toBe(false);
    // A line that cites too few decisions is not an invalid answer: code drops it.
    expect(parsesPersona({ lines: [personaLine({ decisionRefs: [] })] })).toBe(
      true,
    );
  });
});

describe("persona-aware learning agent JSON schema", () => {
  const schema =
    autonomousSourcingPersonaLearningAgentJsonSchema as JsonSchemaNode;

  it("is strict: every object is closed and lists every key as required", () => {
    const objects = strictObjects(schema);
    expect(objects).toHaveLength(2);
    for (const node of objects) {
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required ?? [])].sort()).toEqual(
        Object.keys(node.properties ?? {}).sort(),
      );
    }
    expect(Object.keys(schema.properties ?? {})).toEqual(["lines"]);
  });

  it("never uses a nullable array, which strict mode does not accept", () => {
    expect(JSON.stringify(schema)).not.toContain('"array","null"');
    expect(JSON.stringify(schema)).not.toContain('["array"');
  });

  it("states the same limits and patterns as Zod", () => {
    const limits = autonomousSourcingLearningAgentLimits;
    const lines = schema.properties?.lines;
    expect(lines?.maxItems).toBe(limits.linesMaximum);
    const properties = lines?.items?.properties ?? {};
    expect(properties.text?.maxLength).toBe(limits.lineTextLength);
    expect(properties.text?.minLength).toBe(1);
    expect(properties.decisionRefs?.maxItems).toBe(
      limits.decisionRefsPerLineMaximum,
    );
    expect(properties.decisionRefs?.items?.pattern).toBe(
      autonomousSourcingLearningDecisionRefPattern.source,
    );
    expect(properties.personaRef?.anyOf?.[0]?.pattern).toBe(
      autonomousSourcingLearningPersonaRefPattern.source,
    );
    expect(properties.basedOnLineRef?.anyOf?.[0]?.pattern).toBe(
      autonomousSourcingLearningLineRefPattern.source,
    );
  });

  it("agrees with Zod on valid and invalid output", () => {
    const fixtures: readonly unknown[] = [
      personaOutput,
      { lines: [] },
      { lines: [personaLine({ decisionRefs: [] })] },
      { ...personaOutput, examples: [] },
      { ...personaOutput, summary: "x" },
      { lines: [personaLine({ confidence: 1 })] },
      { lines: [personaLine({ personaRef: "q1" })] },
      { lines: [personaLine({ personaRef: "p100" })] },
      { lines: [personaLine({ text: "" })] },
      { lines: [personaLine({ text: "a".repeat(301) })] },
      { lines: [personaLine({ basedOnLineRef: "d1" })] },
      { lines: Array.from({ length: 16 }, () => personaLine()) },
      null,
      [],
      "text",
    ];
    for (const fixture of fixtures) {
      expect(satisfies(schema, fixture), JSON.stringify(fixture)).toBe(
        parsesPersona(fixture),
      );
    }
  });
});
