import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeStrategyGenerationCanaryRoutes,
  diagnoseStrategyGenerationRegeneration,
  executeStrategyGenerationV10Canary,
  reviewedStrategyGenerationV10Template,
  strategyGenerationV10CanaryCase,
  strategyGenerationV10CanaryPlan,
  syntheticPoolEvidence,
} from "./strategy-generation-v10-canary-core.ts";
import { sha256Text } from "./strategy-generation-v9-canary-core.ts";

const title = (id: string, value: string) => ({
  id,
  kind: "set",
  field: "current_title",
  polarity: "include",
  values: [value],
});

const routedFilters = Object.freeze({
  schemaVersion: 3,
  root: {
    id: "routes",
    kind: "any",
    children: [
      title("core_ic", "Software Engineer"),
      title("movers", "Backend Engineer"),
      title("staff", "Staff Software Engineer"),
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
  ],
  routes: [
    {
      childId: "core_ic",
      intent: "Core NYC ICs",
      kind: "filtered",
      share: 50,
      sort: "profile_updated",
    },
    {
      childId: "movers",
      intent: "Active movers",
      kind: "filtered",
      share: 30,
      sort: "recently_changed_jobs",
    },
    {
      childId: "staff",
      intent: "PRIVATE_INTENT_SENTINEL",
      kind: "filtered",
      share: 20,
      sort: "company_tenure",
    },
  ],
});

test("the plan is deterministic and makes at most two provider calls", () => {
  assert.deepEqual(
    strategyGenerationV10CanaryPlan(),
    strategyGenerationV10CanaryPlan(),
  );
  assert.equal(strategyGenerationV10CanaryPlan().maximumProviderCalls, 2);
  assert.equal(strategyGenerationV10CanaryPlan().promptVersion, 10);
});

test("the rebuilt template reproduces the immutable prompt-row hash", () => {
  assert.equal(
    sha256Text(reviewedStrategyGenerationV10Template()),
    strategyGenerationV10CanaryCase.templateHash,
  );
});

test("a schema pin mismatch refuses before selecting a generator", async () => {
  let selections = 0;
  const report = await executeStrategyGenerationV10Canary({
    createGenerator: async () => {
      selections += 1;
      throw new Error("PRIVATE_GENERATOR_SENTINEL");
    },
    now: () => Date.parse("2026-09-12T12:00:00Z"),
    outputSchema: { type: "object" },
  });
  assert.equal(report.outcome, "hash_pin_mismatch");
  assert.equal(report.providerCalls, 0);
  assert.equal(selections, 0);
  assert.equal(JSON.stringify(report).includes("SENTINEL"), false);
});

test("route analysis accepts a partition and reports closed tokens only", () => {
  const analysis = analyzeStrategyGenerationCanaryRoutes(routedFilters);
  assert.deepEqual(analysis.failingChecks, []);
  assert.equal(analysis.routeCount, 3);
  assert.deepEqual(analysis.routeShares, [50, 30, 20]);
  assert.equal(JSON.stringify(analysis).includes("SENTINEL"), false);
  assert.deepEqual(
    analyzeStrategyGenerationCanaryRoutes({
      ...routedFilters,
      routes: [routedFilters.routes[0], routedFilters.routes[1]],
    }).failingChecks,
    ["routes_do_not_partition", "route_shares_invalid"],
  );
  assert.deepEqual(
    analyzeStrategyGenerationCanaryRoutes({ ...routedFilters, routes: null })
      .failingChecks,
    ["route_count_outside_two_to_four"],
  );
});

test("pool evidence marks the first route too broad and the last too narrow", () => {
  const { evidence, source } = syntheticPoolEvidence(routedFilters);
  assert.equal(source, "case_a_routes");
  assert.deepEqual(
    evidence.routes.map((route) => [route.routeId, route.band]),
    [
      ["core_ic", "too_broad"],
      ["movers", "within_range"],
      ["staff", "too_narrow"],
    ],
  );
  assert.equal(syntheticPoolEvidence(null).source, "synthetic_routes");
});

test("regeneration diagnosis compares routes by id, intent and hard constraint count", () => {
  const { evidence } = syntheticPoolEvidence(routedFilters);
  const next = {
    ...routedFilters,
    root: {
      ...routedFilters.root,
      children: [
        {
          id: "core_ic",
          kind: "all",
          children: [
            title("core_title", "Software Engineer"),
            {
              id: "senior",
              kind: "enum_set",
              field: "current_seniority",
              values: ["Senior"],
            },
          ],
        },
        routedFilters.root.children[1],
        {
          id: "staff",
          kind: "set",
          field: "current_title",
          polarity: "include",
          values: ["Staff Software Engineer", "Principal Software Engineer"],
        },
      ],
    },
  };
  assert.deepEqual(
    diagnoseStrategyGenerationRegeneration(routedFilters, evidence, next),
    {
      hardConstraintCountKept: true,
      routeIdsAndIntentsKept: true,
      tooBroadRouteChanged: true,
      tooBroadRouteLeafDelta: 1,
      tooNarrowRouteChanged: true,
      tooNarrowRouteLeafDelta: 0,
      withinRangeRoutesUnchanged: true,
    },
  );
  const renamed = {
    ...next,
    hardConstraints: [],
    routes: next.routes.map((route) =>
      route.childId === "movers" ? { ...route, intent: "Renamed" } : route,
    ),
  };
  const diagnosis = diagnoseStrategyGenerationRegeneration(
    routedFilters,
    evidence,
    renamed,
  );
  assert.equal(diagnosis.hardConstraintCountKept, false);
  assert.equal(diagnosis.routeIdsAndIntentsKept, false);
});
