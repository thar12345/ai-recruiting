import { describe, expect, it } from "vitest";

import {
  strategyAgentOpenAIJsonSchema,
  strategyGenerationOpenAIJsonSchema,
} from "../../src/strategy/openai-strategy-schemas.js";

function visitJson(
  value: unknown,
  visitor: (value: Record<string, unknown>) => void,
  seen = new Set<object>(),
): void {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((item) => visitJson(item, visitor, seen));
    return;
  }
  visitor(value as Record<string, unknown>);
  Object.values(value).forEach((item) => visitJson(item, visitor, seen));
}

function expectDeeplyFrozen(value: unknown, seen = new Set<object>()): void {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  seen.add(value);
  expect(Object.isFrozen(value)).toBe(true);
  Object.values(value).forEach((item) => expectDeeplyFrozen(item, seen));
}

function providerSchemaSize(schema: Record<string, unknown>) {
  let objectPropertyCount = 0;
  let structuralStringCodePointCount = 0;
  visitJson(schema, (node) => {
    if (node.type === "object" && node.properties !== undefined) {
      const names = Object.keys(node.properties as Record<string, unknown>);
      objectPropertyCount += names.length;
      structuralStringCodePointCount += names.reduce(
        (total, name) => total + [...name].length,
        0,
      );
    }
    if (node.$defs !== undefined) {
      structuralStringCodePointCount += Object.keys(
        node.$defs as Record<string, unknown>,
      ).reduce((total, name) => total + [...name].length, 0);
    }
    if (Array.isArray(node.enum)) {
      structuralStringCodePointCount += node.enum.reduce(
        (total: number, value: unknown) =>
          total + (typeof value === "string" ? [...value].length : 0),
        0,
      );
    }
    if (typeof node.const === "string") {
      structuralStringCodePointCount += [...node.const].length;
    }
  });
  return Object.freeze({
    objectPropertyCount,
    structuralStringCodePointCount,
  });
}

function maximumObjectDepth(
  schema: Record<string, unknown>,
  resolveReferences: boolean,
): number {
  const definitions = schema.$defs as Record<string, unknown>;
  const visit = (value: unknown, referencePath: Set<string>): number => {
    if (typeof value !== "object" || value === null) return 0;
    if (Array.isArray(value)) {
      return Math.max(0, ...value.map((item) => visit(item, referencePath)));
    }
    const node = value as Record<string, unknown>;
    if (typeof node.$ref === "string") {
      if (!resolveReferences) return 0;
      const prefix = "#/$defs/";
      const name = node.$ref.startsWith(prefix)
        ? node.$ref.slice(prefix.length)
        : "";
      if (name.length === 0 || referencePath.has(name)) return Infinity;
      const target = definitions[name];
      return visit(target, new Set([...referencePath, name]));
    }
    if (Array.isArray(node.anyOf)) {
      return Math.max(
        0,
        ...node.anyOf.map((item) => visit(item, referencePath)),
      );
    }
    if (node.type === "array") return visit(node.items, referencePath);
    if (node.type !== "object") return 0;
    const properties = Object.values(
      node.properties as Record<string, unknown>,
    );
    return (
      1 + Math.max(0, ...properties.map((item) => visit(item, referencePath)))
    );
  };
  return visit(schema, new Set());
}

describe("reviewed OpenAI Strategy schemas", () => {
  it.each([
    ["generation", strategyGenerationOpenAIJsonSchema],
    ["agent", strategyAgentOpenAIJsonSchema],
  ] as const)(
    "keeps the %s schema strict, provider-supported, and recursively immutable",
    (_name, schema) => {
      expect(schema).toMatchObject({
        additionalProperties: false,
        type: "object",
      });
      expect(schema).not.toHaveProperty("anyOf");

      visitJson(schema, (node) => {
        expect(node).not.toHaveProperty("uniqueItems");
        expect(node).not.toHaveProperty("minLength");
        expect(node).not.toHaveProperty("maxLength");
        if (node.type === "object" && node.properties !== undefined) {
          expect(node.additionalProperties).toBe(false);
          expect(node.required).toEqual(
            Object.keys(node.properties as Record<string, unknown>),
          );
        }
      });
      expectDeeplyFrozen(schema);
    },
  );

  it("wraps the four agent outcomes below a required result property", () => {
    const properties = strategyAgentOpenAIJsonSchema.properties as Record<
      string,
      unknown
    >;
    const result = properties.result as Record<string, unknown>;
    expect(strategyAgentOpenAIJsonSchema.required).toEqual(["result"]);
    expect(result.anyOf).toHaveLength(4);
  });

  it("stays within the provider's ten-level schema depth limit", () => {
    expect(
      maximumObjectDepth(strategyGenerationOpenAIJsonSchema, false),
    ).toBeLessThanOrEqual(10);
    expect(
      maximumObjectDepth(strategyAgentOpenAIJsonSchema, false),
    ).toBeLessThanOrEqual(10);

    // The finite definitions also encode the domain's combined document and
    // employment-predicate depth, so every describable instance remains bounded.
    expect(
      maximumObjectDepth(strategyGenerationOpenAIJsonSchema, true),
    ).toBeLessThanOrEqual(10);
    expect(
      maximumObjectDepth(strategyAgentOpenAIJsonSchema, true),
    ).toBeLessThanOrEqual(10);
  });

  it.each([
    ["generation", strategyGenerationOpenAIJsonSchema],
    ["agent", strategyAgentOpenAIJsonSchema],
  ] as const)(
    "keeps the %s schema below the provider size limits",
    (_name, schema) => {
      const measured = providerSchemaSize(schema);
      expect(measured.objectPropertyCount).toBeGreaterThan(0);
      expect(measured.objectPropertyCount).toBeLessThanOrEqual(5_000);
      expect(measured.structuralStringCodePointCount).toBeGreaterThan(0);
      expect(measured.structuralStringCodePointCount).toBeLessThanOrEqual(
        120_000,
      );
    },
  );
});
