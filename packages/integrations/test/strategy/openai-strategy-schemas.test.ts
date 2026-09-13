import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  canonicalStrategyJson,
  strategyBooleanFieldsV3,
  strategyCompanyStatusVocabularyV3,
  strategyEnumSetFieldsV3,
  strategyFunctionVocabularyV3,
  strategyIntegerBoundFieldsV3,
  strategyRecencyFieldsV3,
  strategyRouteSortsV3,
  strategySeniorityVocabularyV3,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  reviewedStrategyAfterStateSchema,
  strategyExpansionOpenAIJsonSchema,
  strategyExpansionOpenAIJsonSchemaV3,
  strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
  strategyExpansionOpenAIJsonSchemaV3CompactCohortRoutes,
  strategyExpansionOpenAIJsonSchemaV3Routes,
  strategyFeedbackReviewOpenAIJsonSchema,
  strategyFeedbackReviewOpenAIJsonSchemaV3,
  strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes,
  strategyFeedbackReviewOpenAIJsonSchemaV3Routes,
  strategyGenerationOpenAIJsonSchemaV3CohortRoutes,
  strategyAgentOpenAIJsonSchema,
  strategyAgentOpenAIJsonSchemaV1,
  strategyAgentOpenAIJsonSchemaV2,
  strategyAgentOpenAIJsonSchemaV3,
  strategyAgentOpenAIJsonSchemaV3Routes,
  strategyGenerationOpenAIJsonSchema,
  strategyGenerationOpenAIJsonSchemaV1,
  strategyGenerationOpenAIJsonSchemaV2,
  strategyGenerationOpenAIJsonSchemaV3,
  strategyGenerationOpenAIJsonSchemaV3Routes,
  withoutNullStrategyRoutes,
  withoutNullStrategyRoutesAt,
} from "../../src/strategy/openai-strategy-schemas.js";

type SchemaDefinitions = Record<string, Record<string, unknown>>;

function definitionsOf(schema: Record<string, unknown>): SchemaDefinitions {
  return schema.$defs as SchemaDefinitions;
}

/** Remove only the Filters-version and leaf vocabulary that V3 may change. */
function withoutFiltersVocabulary(schema: Record<string, unknown>) {
  const definitions = { ...definitionsOf(schema) };
  for (const name of [
    "employment_leaf",
    "filter_leaf",
    "filters",
    "filters_schema_version_v2",
    "filters_schema_version_v3",
  ]) {
    delete definitions[name];
  }
  return { ...schema, $defs: definitions };
}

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

const reviewedSchemas = [
  ["expansion", strategyExpansionOpenAIJsonSchema],
  ["expansion V3", strategyExpansionOpenAIJsonSchemaV3],
  ["feedback review", strategyFeedbackReviewOpenAIJsonSchema],
  ["feedback review V3", strategyFeedbackReviewOpenAIJsonSchemaV3],
  ["generation V1", strategyGenerationOpenAIJsonSchemaV1],
  ["generation V2", strategyGenerationOpenAIJsonSchemaV2],
  ["generation V3", strategyGenerationOpenAIJsonSchemaV3],
  ["agent V1", strategyAgentOpenAIJsonSchemaV1],
  ["agent V2", strategyAgentOpenAIJsonSchemaV2],
  ["agent V3", strategyAgentOpenAIJsonSchemaV3],
  ["expansion V3 routes", strategyExpansionOpenAIJsonSchemaV3Routes],
  ["feedback review V3 routes", strategyFeedbackReviewOpenAIJsonSchemaV3Routes],
  ["generation V3 routes", strategyGenerationOpenAIJsonSchemaV3Routes],
  ["agent V3 routes", strategyAgentOpenAIJsonSchemaV3Routes],
  [
    "expansion V3 company-first routes",
    strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
  ],
  [
    "feedback review V3 company-first routes",
    strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes,
  ],
] as const;

describe("route-aware Filters V3 schemas", () => {
  it("add only a nullable route list and a route definition to each V3 schema", () => {
    for (const [v3, routes] of [
      [
        strategyGenerationOpenAIJsonSchemaV3,
        strategyGenerationOpenAIJsonSchemaV3Routes,
      ],
      [strategyAgentOpenAIJsonSchemaV3, strategyAgentOpenAIJsonSchemaV3Routes],
      [
        strategyExpansionOpenAIJsonSchemaV3,
        strategyExpansionOpenAIJsonSchemaV3Routes,
      ],
      [
        strategyFeedbackReviewOpenAIJsonSchemaV3,
        strategyFeedbackReviewOpenAIJsonSchemaV3Routes,
      ],
    ] as const) {
      const v3Definitions = definitionsOf(v3);
      const routeDefinitions = definitionsOf(routes);
      const {
        filters: routeFilters,
        route,
        ...otherRouteDefinitions
      } = routeDefinitions;
      const { filters: v3Filters, ...otherV3Definitions } = v3Definitions;
      expect(otherRouteDefinitions).toEqual(otherV3Definitions);
      expect({ ...routes, $defs: {} }).toEqual({ ...v3, $defs: {} });
      const routeProperties = routeFilters!.properties as Record<
        string,
        unknown
      >;
      const { routes: routeList, ...otherFilterProperties } = routeProperties;
      expect(otherFilterProperties).toEqual(v3Filters!.properties);
      expect(routeFilters!.required).toEqual([
        "hardConstraints",
        "root",
        "routes",
        "schemaVersion",
      ]);
      expect(routeList).toEqual({
        anyOf: [
          {
            items: { $ref: "#/$defs/route" },
            maxItems: 4,
            minItems: 1,
            type: "array",
          },
          { type: "null" },
        ],
      });
      expect(route).toEqual({
        additionalProperties: false,
        properties: {
          childId: { $ref: "#/$defs/key" },
          intent: { type: "string" },
          kind: { enum: ["filtered"], type: "string" },
          share: { maximum: 100, minimum: 10, type: "integer" },
          sort: { enum: [...strategyRouteSortsV3], type: "string" },
        },
        required: ["childId", "intent", "kind", "share", "sort"],
        type: "object",
      });
      expect(maximumObjectDepth(routes, false)).toBeLessThanOrEqual(10);
      expect(maximumObjectDepth(routes, true)).toBeLessThanOrEqual(10);
    }
  });

  it("maps a null route list to an absent key without touching other values", () => {
    const filters = { root: { id: "root" }, routes: null, schemaVersion: 3 };
    expect(withoutNullStrategyRoutes(filters)).toEqual({
      root: { id: "root" },
      schemaVersion: 3,
    });
    const named = { ...filters, routes: [{ childId: "a" }] };
    expect(withoutNullStrategyRoutes(named)).toBe(named);
    expect(
      withoutNullStrategyRoutesAt({ content: { filters } }, [
        "content",
        "filters",
      ]),
    ).toEqual({
      content: { filters: { root: { id: "root" }, schemaVersion: 3 } },
    });
    const noProposal = { proposal: null };
    expect(
      withoutNullStrategyRoutesAt(noProposal, ["proposal", "filters"]),
    ).toEqual(noProposal);
  });

  it("selects an after-state schema only from the pinned canonical hash", async () => {
    const hash = (schema: unknown) =>
      createHash("sha256").update(canonicalStrategyJson(schema)).digest("hex");
    const schemas = {
      v2: strategyExpansionOpenAIJsonSchema,
      v3: strategyExpansionOpenAIJsonSchemaV3,
      v3CohortRoutes: strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
      v3CompactCohortRoutes:
        strategyExpansionOpenAIJsonSchemaV3CompactCohortRoutes,
      v3Routes: strategyExpansionOpenAIJsonSchemaV3Routes,
    };
    await expect(
      reviewedStrategyAfterStateSchema(3, hash(schemas.v3Routes), schemas),
    ).resolves.toBe(schemas.v3Routes);
    await expect(
      reviewedStrategyAfterStateSchema(
        3,
        hash(schemas.v3CompactCohortRoutes),
        schemas,
      ),
    ).resolves.toBe(schemas.v3CompactCohortRoutes);
    await expect(
      reviewedStrategyAfterStateSchema(
        2,
        hash(schemas.v3CompactCohortRoutes),
        schemas,
      ),
    ).resolves.toBeNull();
    await expect(
      reviewedStrategyAfterStateSchema(
        3,
        hash(schemas.v3CohortRoutes),
        schemas,
      ),
    ).resolves.toBe(schemas.v3CohortRoutes);
    await expect(
      reviewedStrategyAfterStateSchema(
        2,
        hash(schemas.v3CohortRoutes),
        schemas,
      ),
    ).resolves.toBeNull();
    await expect(
      reviewedStrategyAfterStateSchema(3, hash(schemas.v3), schemas),
    ).resolves.toBe(schemas.v3);
    await expect(
      reviewedStrategyAfterStateSchema(2, hash(schemas.v2), schemas),
    ).resolves.toBe(schemas.v2);
    await expect(
      reviewedStrategyAfterStateSchema(2, hash(schemas.v3Routes), schemas),
    ).resolves.toBeNull();
    await expect(
      reviewedStrategyAfterStateSchema(1, hash(schemas.v2), schemas),
    ).resolves.toBeNull();
  });
});

describe("company-first proposal schemas", () => {
  it("add only the generation schema's route kinds and cohort query to each V4 proposal schema", async () => {
    const hash = (schema: unknown) =>
      createHash("sha256").update(canonicalStrategyJson(schema)).digest("hex");
    const generationDefinitions = definitionsOf(
      strategyGenerationOpenAIJsonSchemaV3CohortRoutes,
    );
    for (const [routes, cohortRoutes, pinnedHash] of [
      [
        strategyExpansionOpenAIJsonSchemaV3Routes,
        strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
        "388707b44c82190d9171c5560208425ab0fbff5b430d491e36ada9bacf377637",
      ],
      [
        strategyFeedbackReviewOpenAIJsonSchemaV3Routes,
        strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes,
        "8c441e9197f965a20b8b6b3a282719210cf2f9e686bb87ff20206faa9ea9c83b",
      ],
    ] as const) {
      const {
        company_cohort_query: companyCohortQuery,
        route,
        ...otherCohortDefinitions
      } = definitionsOf(cohortRoutes);
      const otherRouteDefinitions = { ...definitionsOf(routes) };
      delete otherRouteDefinitions.route;
      expect(otherCohortDefinitions).toEqual(otherRouteDefinitions);
      expect({ ...cohortRoutes, $defs: {} }).toEqual({ ...routes, $defs: {} });
      expect(route).toEqual(generationDefinitions.route);
      expect(companyCohortQuery).toEqual(
        generationDefinitions.company_cohort_query,
      );
      expect((route!.anyOf as unknown[]).length).toBe(3);
      expect(JSON.stringify(cohortRoutes)).not.toContain("crustdata");
      expect(hash(cohortRoutes)).toBe(pinnedHash);
      expect(maximumObjectDepth(cohortRoutes, false)).toBeLessThanOrEqual(10);
      expect(maximumObjectDepth(cohortRoutes, true)).toBeLessThanOrEqual(10);
    }
  });
});

describe("reviewed OpenAI Strategy schemas", () => {
  it.each(reviewedSchemas)(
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
    ["V3", strategyAgentOpenAIJsonSchemaV3],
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

  it("changes only Filters vocabulary between the V2 and V3 schemas", () => {
    for (const [v2, v3] of [
      [
        strategyGenerationOpenAIJsonSchemaV2,
        strategyGenerationOpenAIJsonSchemaV3,
      ],
      [strategyAgentOpenAIJsonSchemaV2, strategyAgentOpenAIJsonSchemaV3],
      [strategyExpansionOpenAIJsonSchema, strategyExpansionOpenAIJsonSchemaV3],
      [
        strategyFeedbackReviewOpenAIJsonSchema,
        strategyFeedbackReviewOpenAIJsonSchemaV3,
      ],
    ] as const) {
      expect(withoutFiltersVocabulary(v3)).toEqual(
        withoutFiltersVocabulary(v2),
      );
      const v3Definitions = definitionsOf(v3);
      expect(v3Definitions.filters_schema_version_v3).toEqual({
        enum: [3],
        type: "integer",
      });
      expect(v3Definitions).not.toHaveProperty("filters_schema_version_v2");
      expect(v3Definitions.filters).toEqual({
        ...definitionsOf(v2).filters,
        properties: {
          ...(definitionsOf(v2).filters!.properties as Record<string, unknown>),
          schemaVersion: { $ref: "#/$defs/filters_schema_version_v3" },
        },
      });
      const v2Leaves = JSON.stringify([
        definitionsOf(v2).filter_leaf,
        definitionsOf(v2).employment_leaf,
      ]);
      const v3Leaves = JSON.stringify([
        v3Definitions.filter_leaf,
        v3Definitions.employment_leaf,
      ]);
      for (const field of [
        ...strategyEnumSetFieldsV3,
        ...strategyIntegerBoundFieldsV3,
        ...strategyRecencyFieldsV3,
        ...strategyBooleanFieldsV3,
        "education_field_of_study",
      ]) {
        expect(v3Leaves).toContain(`"${field}"`);
      }
      for (const kind of ["enum_set", "recency_months"]) {
        expect(v3Leaves).toContain(`"${kind}"`);
        expect(v2Leaves).not.toContain(`"${kind}"`);
      }
      for (const label of [
        ...strategySeniorityVocabularyV3,
        ...strategyFunctionVocabularyV3,
        ...strategyCompanyStatusVocabularyV3,
      ]) {
        expect(v3Leaves).toContain(JSON.stringify(label));
        expect(v2Leaves).not.toContain(JSON.stringify(label));
      }
    }
  });

  it("keeps V1 and V2 byte-identical to the schemas they already pinned", () => {
    expect(strategyExpansionOpenAIJsonSchemaV3).not.toBe(
      strategyExpansionOpenAIJsonSchema,
    );
    expect(JSON.stringify(strategyGenerationOpenAIJsonSchemaV2)).not.toContain(
      "filters_schema_version_v3",
    );
    expect(JSON.stringify(strategyAgentOpenAIJsonSchemaV2)).not.toContain(
      "filters_schema_version_v3",
    );
  });

  it("stays within the provider's ten-level schema depth limit", () => {
    for (const schema of [
      strategyExpansionOpenAIJsonSchema,
      strategyExpansionOpenAIJsonSchemaV3,
      strategyFeedbackReviewOpenAIJsonSchema,
      strategyFeedbackReviewOpenAIJsonSchemaV3,
      strategyGenerationOpenAIJsonSchemaV3,
      strategyAgentOpenAIJsonSchemaV3,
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

  it.each(reviewedSchemas)(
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
