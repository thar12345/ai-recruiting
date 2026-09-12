import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeStrategyGenerationCanaryFilters,
  diagnoseStrategyGenerationFilters,
  diagnoseStrategyGenerationHardLeafPartition,
  executeStrategyGenerationCanary,
  reviewedStrategyGenerationV8Template,
  reviewedStrategyGenerationV9Template,
  sha256Text,
  strategyGenerationCanaryCases,
  strategyGenerationCanaryPlan,
} from "./strategy-generation-v9-canary-core.ts";

const boundedV3Filters = Object.freeze({
  schemaVersion: 3,
  root: {
    id: "routes",
    kind: "any",
    children: [
      {
        id: "software_engineer",
        kind: "text",
        field: "current_title",
        match: "all_words",
        polarity: "include",
        value: "software engineer",
      },
      {
        id: "backend_job",
        kind: "same_employment",
        scope: "current",
        predicate: {
          id: "backend_predicate",
          kind: "all",
          children: [
            {
              id: "backend_title",
              kind: "set",
              field: "current_title",
              polarity: "include",
              values: ["Backend Engineer"],
            },
            {
              id: "senior_level",
              kind: "enum_set",
              field: "current_seniority",
              values: ["Senior"],
            },
          ],
        },
      },
    ],
  },
  hardConstraints: [
    {
      id: "nyc_area",
      kind: "set",
      field: "person_region",
      polarity: "include",
      values: ["New York"],
    },
    {
      id: "no_founder",
      kind: "text",
      field: "headline",
      match: "phrase",
      polarity: "exclude",
      value: "Founder",
    },
    {
      id: "no_cto",
      kind: "text",
      field: "current_title",
      match: "phrase",
      polarity: "exclude",
      value: "CTO",
    },
    {
      id: "no_manager",
      kind: "text",
      field: "current_title",
      match: "phrase",
      polarity: "exclude",
      value: "Engineering Manager",
    },
  ],
});

test("the plan is deterministic and names both reviewed prompts", () => {
  assert.deepEqual(
    strategyGenerationCanaryPlan(),
    strategyGenerationCanaryPlan(),
  );
  assert.deepEqual(
    strategyGenerationCanaryPlan().cases.map((item) => item.promptVersion),
    [9, 8],
  );
  assert.equal(strategyGenerationCanaryPlan().maximumProviderCalls, 2);
});

test("rebuilt templates reproduce the immutable prompt-row hashes", () => {
  const [v9, v8] = strategyGenerationCanaryCases;
  assert.equal(
    sha256Text(reviewedStrategyGenerationV9Template()),
    v9.templateHash,
  );
  assert.equal(
    sha256Text(reviewedStrategyGenerationV8Template()),
    v8.templateHash,
  );
});

test("a schema pin mismatch refuses before selecting a generator", async () => {
  let selections = 0;
  const report = await executeStrategyGenerationCanary({
    createGenerator: async () => {
      selections += 1;
      throw new Error("PRIVATE_GENERATOR_SENTINEL");
    },
    now: () => Date.parse("2026-09-11T12:00:00Z"),
    outputSchemas: { v2: { type: "object" }, v3: { type: "object" } },
  });
  assert.equal(report.outcome, "hash_pin_mismatch");
  assert.equal(report.providerCalls, 0);
  assert.equal(selections, 0);
  assert.equal(JSON.stringify(report).includes("SENTINEL"), false);
});

test("a bounded NYC individual-contributor V3 Strategy passes every check", () => {
  const analysis = analyzeStrategyGenerationCanaryFilters(3, boundedV3Filters);
  assert.deepEqual(analysis.failingChecks, []);
  assert.equal(analysis.routeCount, 2);
  assert.equal(analysis.routesWithCurrentTitleAnchor, 2);
  assert.deepEqual(analysis.v3LeafFieldsUsed, ["current_seniority"]);
  assert.equal(JSON.stringify(analysis).includes("Backend Engineer"), false);
});

test("missing boundaries, anchors and exclusions become closed failure tokens", () => {
  const unbounded = analyzeStrategyGenerationCanaryFilters(3, {
    ...boundedV3Filters,
    root: {
      id: "routes",
      kind: "any",
      children: [
        boundedV3Filters.root.children[0],
        {
          id: "past_engineer",
          kind: "text",
          field: "past_title",
          match: "all_words",
          polarity: "include",
          value: "software engineer",
        },
      ],
    },
    hardConstraints: [],
  });
  assert.deepEqual(unbounded.failingChecks, [
    "location_boundary_missing",
    "current_title_anchor_missing",
    "founder_exclusion_missing",
    "executive_exclusion_missing",
    "management_exclusion_missing",
  ]);
  const v2 = analyzeStrategyGenerationCanaryFilters(2, boundedV3Filters);
  assert.deepEqual(v2.failingChecks, [
    "filters_schema_version_mismatch",
    "v3_leaf_in_v2_output",
  ]);
  assert.deepEqual(
    analyzeStrategyGenerationCanaryFilters(3, null).failingChecks,
    ["filters_shape_invalid"],
  );
});

test("the hard-leaf partition diagnosis reports closed counts only", () => {
  const diagnosis = diagnoseStrategyGenerationHardLeafPartition({
    content: {
      filters: {
        ...boundedV3Filters,
        hardConstraints: [
          ...boundedV3Filters.hardConstraints,
          {
            id: "current_hard",
            kind: "same_employment_hard",
            scope: "current",
            hardLeafIds: ["hard_title", "ghost_leaf"],
            predicate: {
              id: "hard_predicate",
              kind: "all",
              children: [
                {
                  id: "hard_title",
                  kind: "text",
                  field: "current_title",
                  match: "phrase",
                  polarity: "exclude",
                  value: "PRIVATE_LITERAL_SENTINEL",
                },
              ],
            },
          },
        ],
      },
      criteria: {
        schemaVersion: 1,
        items: [
          { effect: "positive", hardConstraintFilterIds: [] },
          {
            effect: "hard_exclude",
            hardConstraintFilterIds: ["nyc_area", "no_founder", "unknown_id"],
          },
          { effect: "penalty", hardConstraintFilterIds: ["no_cto"] },
        ],
      },
    },
  });
  assert.deepEqual(diagnosis, {
    duplicateReferenceCount: 0,
    expectedHardLeafCount: 6,
    flatHardConstraintFields: [
      "current_title:exclude",
      "headline:exclude",
      "person_region:include",
    ],
    hardExcludeCriteriaWithoutReferences: 0,
    nonHardExcludeCriteriaWithReferences: 1,
    referencedHardLeafCount: 3,
    sameEmploymentHardClauseCount: 1,
    sameEmploymentHardLeafIdsMissingFromPredicate: 1,
    unknownReferenceCount: 1,
    unknownReferenceTargets: ["absent"],
    unreferencedHardLeafCount: 3,
  });
  assert.equal(JSON.stringify(diagnosis).includes("SENTINEL"), false);
  assert.equal(diagnoseStrategyGenerationHardLeafPartition(null), null);
});

test("an invalid Filters output is diagnosed by closed path and leaf tokens only", () => {
  const diagnosis = diagnoseStrategyGenerationFilters(3, {
    content: {
      filters: {
        schemaVersion: 3,
        root: {
          id: "routes",
          kind: "all",
          children: [
            {
              id: "level",
              kind: "enum_set",
              field: "current_seniority",
              values: ["PRIVATE_LABEL_SENTINEL"],
            },
          ],
        },
        hardConstraints: [],
      },
    },
  });
  assert.notEqual(diagnosis, null);
  assert.equal(diagnosis?.leafKind, "enum_set");
  assert.equal(diagnosis?.leafField, "current_seniority");
  assert.equal(JSON.stringify(diagnosis).includes("SENTINEL"), false);
  assert.equal(
    diagnoseStrategyGenerationFilters(3, {
      content: { filters: boundedV3Filters },
    }),
    null,
  );
});
