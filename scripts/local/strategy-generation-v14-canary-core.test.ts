import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeCompanyCohortChildren,
  analyzeCoverageKept,
  coveragePoolEvidence,
  diagnoseCorrelationGroup,
  diagnoseGrounding,
  executeStrategyGenerationV14Canary,
  reviewedStrategyGenerationV14Template,
  strategyGenerationV14CanaryCase,
  strategyGenerationV14CanaryPlan,
} from "./strategy-generation-v14-canary-core.ts";
import { sha256Text } from "./strategy-generation-v9-canary-core.ts";

function cohortFilters(cohortChild: unknown) {
  return Object.freeze({
    schemaVersion: 3,
    hardConstraints: [{ id: "exclude_manager" }],
    root: {
      id: "routes",
      kind: "any",
      children: [
        {
          id: "core_ic",
          kind: "text",
          field: "current_title",
          match: "all_words",
          polarity: "include",
          value: "software engineer",
        },
        cohortChild,
      ],
    },
    routes: [
      {
        childId: "core_ic",
        intent: "Core engineers",
        kind: "filtered",
        share: 40,
        sort: "profile_updated",
      },
      {
        childId: "ranked_ic",
        intent: "Payments engineers",
        kind: "ranked",
        query: "Software Engineer payments APIs",
        share: 30,
      },
      {
        childId: "competitor_alumni",
        companyQuery: {
          acquisitionStatus: null,
          companyDomains: [],
          companyLimit: 3,
          companyNames: ["Northwind Ledger"],
          headcountGrowth: null,
          headcountTotal: null,
          industries: [],
          lastFundraiseBeforeMonths: null,
        },
        employment: "recently_left",
        intent: "Left a competitor",
        kind: "company_cohort",
        leftWithinMonths: 12,
        share: 30,
        sort: "recently_changed_jobs",
      },
    ],
  });
}

const broadChild = {
  id: "competitor_alumni",
  kind: "all",
  children: [
    {
      id: "nyc",
      kind: "set",
      field: "person_region",
      polarity: "include",
      values: ["New York"],
    },
    {
      id: "cohort_title",
      kind: "text",
      field: "current_title",
      match: "all_words",
      polarity: "include",
      value: "software engineer",
    },
  ],
};

test("the v14 canary rebuilds the pinned template and plans three calls", () => {
  assert.equal(
    sha256Text(reviewedStrategyGenerationV14Template()),
    strategyGenerationV14CanaryCase.templateHash,
  );
  const plan = strategyGenerationV14CanaryPlan();
  assert.equal(plan.maximumProviderCalls, 3);
  assert.equal(plan.promptVersion, 14);
  assert.equal(plan.antiPatternCount, 4);
});

test("a cohort child with only location and one title family is broad", () => {
  const analysis = analyzeCompanyCohortChildren(cohortFilters(broadChild));
  assert.deepEqual(analysis.failingChecks, []);
  assert.equal(analysis.locationLeafCount, 1);
  assert.equal(analysis.titleIncludeLeafCount, 1);
});

test("a job function or seniority leaf in a cohort child is named by field", () => {
  const narrow = {
    ...broadChild,
    children: [
      ...broadChild.children,
      {
        id: "engineering",
        kind: "enum_set",
        field: "current_function",
        values: ["Engineering"],
      },
      {
        id: "senior",
        kind: "same_employment",
        scope: "current",
        predicate: {
          id: "senior_level",
          kind: "enum_set",
          field: "current_seniority",
          values: ["Senior"],
        },
      },
    ],
  };
  const analysis = analyzeCompanyCohortChildren(cohortFilters(narrow));
  assert.deepEqual(analysis.failingChecks, ["company_cohort_child_not_broad"]);
  assert.deepEqual(analysis.forbiddenFields, [
    "current_function",
    "current_seniority",
  ]);
});

test("pool evidence marks ranked and cohort routes too broad and carries coverage", () => {
  const coverage = [
    {
      criterion: {
        description: "Frontend-only background.",
        effect: "penalty" as const,
        hardConstraintFilterIds: [],
        id: "frontend_only",
        label: "Frontend only",
        magnitude: 2 as const,
        ordinal: 5,
        weightLabel: null,
      },
      sourceKeys: ["role_source_009"],
    },
  ];
  const { evidence, source } = coveragePoolEvidence(
    cohortFilters(broadChild),
    coverage,
  );
  assert.equal(source, "measured_routes");
  assert.deepEqual(
    evidence.routes.map((route) => [route.kind, route.band]),
    [
      ["filtered", "within_range"],
      ["ranked", "too_broad"],
      ["company_cohort", "too_broad"],
    ],
  );
  assert.deepEqual(evidence.coverageCriteria, coverage);
  const kept = analyzeCoverageKept(coverage, {
    content: {
      criteria: { items: [coverage[0]!.criterion], schemaVersion: 1 },
    },
    grounding: {
      entries: [
        {
          block: "criteria",
          itemKey: "frontend_only",
          sources: [{ sourceKey: "role_source_009" }],
        },
      ],
    },
  } as never);
  assert.deepEqual(kept.failingChecks, []);
  const dropped = analyzeCoverageKept(coverage, {
    content: { criteria: { items: [], schemaVersion: 1 } },
    grounding: { entries: [] },
  } as never);
  assert.deepEqual(dropped.failingChecks, ["coverage_criterion_dropped"]);
});

test("a refused grounding is diagnosed by closed path and counts", () => {
  const source = {
    contentChecksum: "a".repeat(64),
    sourceKind: "role_brain_item",
    sourceKey: "role_source_001",
  };
  const input = {
    companyBrain: { items: [] },
    roleBrain: {
      items: [
        {
          contentChecksum: "a".repeat(64),
          section: "anti_pattern",
          sourceKey: "role_source_001",
        },
      ],
    },
  } as never;
  const criterion = (id: string, effect: "positive" | "penalty") => ({
    description: `Synthetic ${id}.`,
    effect,
    hardConstraintFilterIds: [],
    id,
    label: id,
    magnitude: 2,
    ordinal: 0,
    weightLabel: "medium",
  });
  const output = {
    content: {
      criteria: {
        items: [
          criterion("backend", "positive"),
          criterion("frontend_only", "penalty"),
        ],
        schemaVersion: 1,
      },
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "current_title",
              id: "core_ic",
              kind: "set",
              polarity: "include",
              values: ["Software Engineer"],
            },
          ],
          id: "root",
          kind: "any",
        },
        schemaVersion: 3,
      },
    },
    grounding: {
      entries: [
        { block: "filters", itemKey: "core_ic", sources: [source] },
        { block: "criteria", itemKey: "backend", sources: [source, source] },
      ],
      schemaVersion: 1,
    },
    schemaVersion: 1,
  };
  const diagnosis = diagnoseGrounding(input, output);
  assert.equal(diagnosis?.contentValid, true);
  assert.ok(diagnosis?.contentValid);
  assert.equal(diagnosis.groundingValid, false);
  assert.equal(diagnosis.path, "grounding.entries");
  assert.deepEqual(diagnosis.missingByKind, { non_positive: 1 });
  assert.equal(diagnosis.duplicateSourceEntries, 1);
  assert.equal(JSON.stringify(diagnosis).includes("frontend_only"), false);
});

test("a correlation refusal names each child's include fields", () => {
  const output = {
    content: {
      filters: {
        root: {
          children: [
            {
              children: [
                {
                  field: "current_title",
                  id: "title",
                  kind: "set",
                  polarity: "include",
                  values: ["Software Engineer"],
                },
                {
                  children: [
                    {
                      field: "current_seniority",
                      id: "senior",
                      kind: "enum_set",
                      values: ["Senior"],
                    },
                  ],
                  id: "nested",
                  kind: "all",
                },
              ],
              id: "core",
              kind: "all",
            },
          ],
          id: "root",
          kind: "any",
        },
      },
    },
  };
  assert.deepEqual(
    diagnoseCorrelationGroup(output, "filters.root.children.0"),
    {
      groupKind: "all",
      children: [
        { kind: "set", includeFields: ["current_title"] },
        { kind: "all", includeFields: ["current_seniority"] },
      ],
    },
  );
});

test("a hash pin mismatch makes no provider call", async () => {
  let created = false;
  const report = await executeStrategyGenerationV14Canary({
    createGenerator: async () => {
      created = true;
      throw new Error("unreachable");
    },
    now: () => Date.parse("2026-09-13T00:00:00.000Z"),
    outputSchema: { type: "object" },
  });
  assert.equal(report.outcome, "hash_pin_mismatch");
  assert.equal(report.providerCalls, 0);
  assert.equal(created, false);
});
