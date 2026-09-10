import { readFileSync } from "node:fs";
import { canonicalStrategyJson } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  strategyExpansionOpenAIJsonSchema,
  strategyFeedbackReviewOpenAIJsonSchema,
  strategyAgentOpenAIJsonSchema,
  strategyAgentOpenAIJsonSchemaV1,
  strategyAgentOpenAIJsonSchemaV2,
  strategyGenerationOpenAIJsonSchema,
  strategyGenerationOpenAIJsonSchemaV1,
  strategyGenerationOpenAIJsonSchemaV2,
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
    ["expansion", strategyExpansionOpenAIJsonSchema],
    ["feedback review", strategyFeedbackReviewOpenAIJsonSchema],
    ["generation V1", strategyGenerationOpenAIJsonSchemaV1],
    ["generation V2", strategyGenerationOpenAIJsonSchemaV2],
    ["agent V1", strategyAgentOpenAIJsonSchemaV1],
    ["agent V2", strategyAgentOpenAIJsonSchemaV2],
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
        expect(node).not.toHaveProperty("oneOf");
        expect(node).not.toHaveProperty("allOf");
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

  it.each([
    ["V1", strategyAgentOpenAIJsonSchemaV1],
    ["V2", strategyAgentOpenAIJsonSchemaV2],
  ] as const)(
    "wraps the four agent %s outcomes below a required result property",
    (_name, schema) => {
      const properties = schema.properties as Record<string, unknown>;
      const result = properties.result as Record<string, unknown>;
      expect(schema.required).toEqual(["result"]);
      expect(result.anyOf).toHaveLength(4);
    },
  );

  it("retains V1 aliases and changes only Filters V2 correlation structure", () => {
    expect(strategyGenerationOpenAIJsonSchema).toBe(
      strategyGenerationOpenAIJsonSchemaV1,
    );
    expect(strategyAgentOpenAIJsonSchema).toBe(strategyAgentOpenAIJsonSchemaV1);

    const generationV1Definitions =
      strategyGenerationOpenAIJsonSchemaV1.$defs as
        Record<string, Record<string, unknown>> | undefined;
    const generationV2Definitions =
      strategyGenerationOpenAIJsonSchemaV2.$defs as
        Record<string, Record<string, unknown>> | undefined;
    expect(generationV1Definitions?.filters).toMatchObject({
      properties: {
        schemaVersion: { $ref: "#/$defs/schema_version" },
      },
    });
    expect(generationV2Definitions?.filters).toMatchObject({
      properties: {
        schemaVersion: { $ref: "#/$defs/filters_schema_version_v2" },
      },
    });
    expect(
      JSON.stringify(generationV1Definitions?.employment_leaf),
    ).not.toContain("current_role_description");
    expect(JSON.stringify(generationV2Definitions?.employment_leaf)).toContain(
      "current_role_description",
    );
    expect(generationV2Definitions?.criteria).toEqual(
      generationV1Definitions?.criteria,
    );
  });

  it("stays within the provider's ten-level schema depth limit", () => {
    for (const schema of [
      strategyExpansionOpenAIJsonSchema,
      strategyFeedbackReviewOpenAIJsonSchema,
    ]) {
      expect(maximumObjectDepth(schema, false)).toBeLessThanOrEqual(10);
      expect(maximumObjectDepth(schema, true)).toBeLessThanOrEqual(10);
    }

    expect(
      maximumObjectDepth(strategyGenerationOpenAIJsonSchema, false),
    ).toBeLessThanOrEqual(10);
    expect(
      maximumObjectDepth(strategyGenerationOpenAIJsonSchemaV2, false),
    ).toBeLessThanOrEqual(10);
    expect(
      maximumObjectDepth(strategyAgentOpenAIJsonSchema, false),
    ).toBeLessThanOrEqual(10);
    expect(
      maximumObjectDepth(strategyAgentOpenAIJsonSchemaV2, false),
    ).toBeLessThanOrEqual(10);

    // The finite definitions also encode the domain's combined document and
    // employment-predicate depth, so every describable instance remains bounded.
    expect(
      maximumObjectDepth(strategyGenerationOpenAIJsonSchema, true),
    ).toBeLessThanOrEqual(10);
    expect(
      maximumObjectDepth(strategyGenerationOpenAIJsonSchemaV2, true),
    ).toBeLessThanOrEqual(10);
    expect(
      maximumObjectDepth(strategyAgentOpenAIJsonSchema, true),
    ).toBeLessThanOrEqual(10);
    expect(
      maximumObjectDepth(strategyAgentOpenAIJsonSchemaV2, true),
    ).toBeLessThanOrEqual(10);
  });

  it.each([
    ["expansion", strategyExpansionOpenAIJsonSchema],
    ["feedback review", strategyFeedbackReviewOpenAIJsonSchema],
    ["generation V1", strategyGenerationOpenAIJsonSchemaV1],
    ["generation V2", strategyGenerationOpenAIJsonSchemaV2],
    ["agent V1", strategyAgentOpenAIJsonSchemaV1],
    ["agent V2", strategyAgentOpenAIJsonSchemaV2],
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

it("pins the exact compact A5 wire schemas in inactive M15 prompt versions", () => {
  const migration = readFileSync(
    new URL(
      "../../../../supabase/migrations/20260909180000_sourcing_account_acceptance.sql",
      import.meta.url,
    ),
    "utf8",
  );
  for (const [prefix, schema] of [
    ["a512", strategyExpansionOpenAIJsonSchema],
    ["a513", strategyFeedbackReviewOpenAIJsonSchema],
  ] as const) {
    const start = migration.indexOf(
      `select '${prefix}0000-0000-4000-8000-000000000002'`,
    );
    const end = migration.indexOf(";", start);
    const statement = migration.slice(start, end);
    expect(statement).toContain(
      `prompt_template,'${canonicalStrategyJson(schema).replaceAll("'", "''")}'::jsonb`,
    );
    expect(statement).toContain("pg_catalog.transaction_timestamp(),null,null");
  }
});
