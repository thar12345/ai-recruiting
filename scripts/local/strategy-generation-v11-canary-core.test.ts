import assert from "node:assert/strict";
import test from "node:test";

import {
  diagnoseStrategyGenerationRegeneration,
  syntheticPoolEvidence,
} from "./strategy-generation-v10-canary-core.ts";
import {
  analyzeStrategyGenerationRankedRoutes,
  executeStrategyGenerationV11Canary,
  filtersForRouteDiagnosis,
  hardConstraintsUnchanged,
  reviewedStrategyGenerationV11Template,
  strategyGenerationV11CanaryCase,
  strategyGenerationV11CanaryPlan,
} from "./strategy-generation-v11-canary-core.ts";
import { sha256Text } from "./strategy-generation-v9-canary-core.ts";

const title = (id: string, value: string) => ({
  id,
  kind: "set",
  field: "current_title",
  polarity: "include",
  values: [value],
});

const exclusion = (id: string, value: string) => ({
  id,
  kind: "text",
  field: "current_title",
  match: "phrase",
  polarity: "exclude",
  value,
});

const rankedFilters = Object.freeze({
  schemaVersion: 3,
  root: {
    id: "routes",
    kind: "any",
    children: [
      title("core_ic", "Software Engineer"),
      title("movers", "Backend Engineer"),
      title("relocation", "PRIVATE_TITLE_SENTINEL"),
    ],
  },
  hardConstraints: [
    exclusion("no_founder", "Founder"),
    exclusion("no_chief", "Chief"),
    exclusion("no_ceo", "CEO"),
    exclusion("no_cto", "CTO"),
    exclusion("no_vp", "VP"),
    exclusion("no_president", "President"),
    exclusion("no_head", "Head of"),
    exclusion("no_manager", "Manager"),
    exclusion("no_director", "Director"),
  ],
  routes: [
    {
      childId: "core_ic",
      intent: "Core NYC ICs",
      kind: "ranked",
      query: "PRIVATE_QUERY_SENTINEL backend distributed systems",
      share: 40,
    },
    {
      childId: "movers",
      intent: "Active movers",
      kind: "filtered",
      share: 40,
      sort: "recently_changed_jobs",
    },
    {
      childId: "relocation",
      intent: "Relocation-willing with NYC ties",
      kind: "filtered",
      share: 20,
      sort: "profile_updated",
    },
  ],
});

test("the plan is deterministic and makes at most two provider calls", () => {
  assert.deepEqual(
    strategyGenerationV11CanaryPlan(),
    strategyGenerationV11CanaryPlan(),
  );
  assert.equal(strategyGenerationV11CanaryPlan().maximumProviderCalls, 2);
  assert.equal(strategyGenerationV11CanaryPlan().promptVersion, 11);
});

test("the rebuilt template reproduces the immutable prompt-row hash", () => {
  assert.equal(
    sha256Text(reviewedStrategyGenerationV11Template()),
    strategyGenerationV11CanaryCase.templateHash,
  );
});

test("a schema pin mismatch refuses before selecting a generator", async () => {
  let selections = 0;
  const report = await executeStrategyGenerationV11Canary({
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

test("ranked analysis accepts the v11 requirements and emits closed tokens only", () => {
  const analysis = analyzeStrategyGenerationRankedRoutes(rankedFilters);
  assert.deepEqual(analysis.failingChecks, []);
  assert.equal(analysis.rankedRouteCount, 1);
  assert.deepEqual(analysis.filteredSorts, [
    "recently_changed_jobs",
    "profile_updated",
  ]);
  assert.deepEqual(analysis.rankedQueryWordCounts, [4]);
  assert.equal(JSON.stringify(analysis).includes("SENTINEL"), false);
});

test("ranked analysis names every missing v11 requirement", () => {
  const analysis = analyzeStrategyGenerationRankedRoutes({
    ...rankedFilters,
    hardConstraints: [exclusion("no_founder", "Founder")],
    routes: [
      {
        ...rankedFilters.routes[1],
        childId: "core_ic",
        sort: "profile_updated",
      },
      { ...rankedFilters.routes[1], sort: "profile_updated" },
      {
        ...rankedFilters.routes[2],
        intent: "Staff engineers",
        sort: "profile_updated",
      },
    ],
  });
  assert.deepEqual(analysis.failingChecks, [
    "ranked_route_missing",
    "filtered_route_sorts_identical",
    "executive_exclusion_family_incomplete",
    "management_exclusion_family_incomplete",
    "relocation_route_missing",
  ]);
});

test("regeneration diagnosis tolerates ranked routes without an order", () => {
  const diagnosis = diagnoseStrategyGenerationRegeneration(
    filtersForRouteDiagnosis(rankedFilters),
    syntheticPoolEvidence(rankedFilters).evidence,
    filtersForRouteDiagnosis(rankedFilters),
  );
  assert.equal(diagnosis.hardConstraintCountKept, true);
  assert.equal(diagnosis.routeIdsAndIntentsKept, true);
  assert.equal(diagnosis.tooBroadRouteChanged, false);
  assert.equal(JSON.stringify(diagnosis).includes("SENTINEL"), false);
});

test("hard constraints are unchanged only when they are byte for byte equal", () => {
  assert.equal(hardConstraintsUnchanged(rankedFilters, rankedFilters), true);
  assert.equal(
    hardConstraintsUnchanged(rankedFilters, {
      ...rankedFilters,
      hardConstraints: rankedFilters.hardConstraints.slice(1),
    }),
    false,
  );
  assert.equal(hardConstraintsUnchanged(null, rankedFilters), null);
});
