import assert from "node:assert/strict";
import test from "node:test";

import type { StrategyAgent } from "@provena/application";
import { strategyAgentRefusalTopics } from "@provena/contracts";
import {
  normalizeStrategyContentV3,
  type StrategyContentV3,
} from "@provena/domain";

import {
  analyzeAgentProposalContent,
  buildStrategyAgentV10CanaryInput,
  diagnoseAgentSources,
  executeStrategyAgentV10Canary,
  reviewedStrategyAgentV10Template,
  reviewedStrategyAgentV9Template,
  runStrategyAgentV10CanaryTurn,
  strategyAgentV10CanaryCase,
  strategyAgentV10CanaryCases,
  strategyAgentV10CanaryPlan,
} from "./strategy-agent-v10-canary-core.ts";
import { sha256Text } from "./strategy-generation-v9-canary-core.ts";

const now = Date.parse("2026-09-13T00:00:00.000Z");

function syntheticInput() {
  return buildStrategyAgentV10CanaryInput(
    { outputSchema: {}, template: "Use only the supplied facts." },
    strategyAgentV10CanaryCases[0]!.memberMessage,
    now,
  );
}

function normalized(raw: unknown): StrategyContentV3 {
  const result = normalizeStrategyContentV3(raw);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

type MutableContent = {
  criteria: { items: Record<string, unknown>[] };
  filters: { root: { children: { children: unknown[]; id: string }[] } };
};

function copy(content: unknown): MutableContent {
  return JSON.parse(JSON.stringify(content)) as MutableContent;
}

test("the v10 canary rebuilds the pinned v9 and v10 agent templates", () => {
  assert.equal(
    sha256Text(reviewedStrategyAgentV9Template()),
    strategyAgentV10CanaryCase.previousTemplateHash,
  );
  assert.equal(
    sha256Text(reviewedStrategyAgentV10Template()),
    strategyAgentV10CanaryCase.templateHash,
  );
  assert.equal(strategyAgentV10CanaryPlan().maximumProviderCalls, 2);
});

test("the synthetic input passes the application's agent input validation", async () => {
  const input = await syntheticInput();
  const refusal: StrategyAgent = Object.freeze({
    respond: async () => ({
      inputTokenCount: 1,
      outcome: "succeeded" as const,
      output: {
        kind: "out_of_scope_refusal",
        message: "That request is outside this Strategy.",
        proposal: null,
        schemaVersion: 1,
        sources: [],
        topic: strategyAgentRefusalTopics[0],
      },
      outputTokenCount: 1,
      providerResponseId: null,
      usageMeasurementStatus: "reported" as const,
    }),
  });
  const run = await runStrategyAgentV10CanaryTurn(input, refusal);
  assert.equal(run.failure?.errorCode, undefined);
  assert.equal(run.result.outcome, "completed");
});

test("a years-of-experience leaf in the cohort child is named by field", async () => {
  const input = await syntheticInput();
  const raw = copy(input.strategy.content);
  raw.filters.root.children
    .find((child) => child.id === "competitor_alumni")!
    .children.push({
      comparison: "gte",
      field: "years_of_experience",
      id: "cohort_experience",
      kind: "integer_bound",
      value: 5,
    });
  const analysis = await analyzeAgentProposalContent(input, normalized(raw));
  assert.deepEqual(analysis.failingChecks, ["company_cohort_child_not_broad"]);
  assert.deepEqual(analysis.cohortChildren.forbiddenFields, [
    "years_of_experience",
  ]);
  assert.deepEqual(analysis.changeKinds, ["company_cohort_child_changed"]);
});

test("shortening positives keeps coverage and confirmation keeps its sources", async () => {
  const input = await syntheticInput();
  const raw = copy(input.strategy.content);
  raw.criteria.items = raw.criteria.items
    .filter(
      (item) =>
        item.id !== "backend_background" && item.id !== "kubernetes_events",
    )
    .map((item, ordinal) => ({ ...item, ordinal }));
  const analysis = await analyzeAgentProposalContent(input, normalized(raw));
  assert.deepEqual(analysis.failingChecks, []);
  assert.equal(analysis.coverage.kept, 5);
  assert.equal(analysis.coverage.ordinalShifted, 5);
  assert.equal(
    analysis.confirmedCoverage.covered,
    analysis.confirmedCoverage.required,
  );
  assert.deepEqual(analysis.confirmedCoverage.observations, []);
});

test("dropping the penalty criterion fails coverage", async () => {
  const input = await syntheticInput();
  const raw = copy(input.strategy.content);
  raw.criteria.items = raw.criteria.items.filter(
    (item) => item.id !== "frontend_only",
  );
  const analysis = await analyzeAgentProposalContent(input, normalized(raw));
  assert.deepEqual(analysis.failingChecks, ["coverage_criterion_dropped"]);
  assert.deepEqual(analysis.confirmedCoverage.observations, [
    "anti_pattern_reattributed_on_confirmation",
  ]);
});

test("a route child cited as a Strategy item is refused and diagnosed", async () => {
  const input = await syntheticInput();
  const output = {
    kind: "grounded_explanation",
    message: "The company-first route already targets backend engineers.",
    proposal: null,
    schemaVersion: 1,
    sources: [
      {
        claimKey: "route",
        block: "filters",
        itemKey: "competitor_alumni",
        sourceKind: "strategy_item",
        versionNumber: 1,
      },
      {
        claimKey: "role",
        sourceKey: input.roleBrain.items[0]!.sourceKey,
        sourceKind: "role_brain_item",
      },
    ],
  };
  const agent: StrategyAgent = Object.freeze({
    respond: async () => ({
      inputTokenCount: 1,
      outcome: "succeeded" as const,
      output,
      outputTokenCount: 1,
      providerResponseId: null,
      usageMeasurementStatus: "reported" as const,
    }),
  });
  const run = await runStrategyAgentV10CanaryTurn(input, agent);
  assert.equal(run.failure?.errorCode, "strategy_sources_invalid");
  const diagnosis = diagnoseAgentSources(input, output);
  assert.ok(diagnosis.parsed);
  assert.deepEqual(diagnosis.refCounts, {
    "message:role_brain_item:valid": 1,
    "message:strategy_item:route_child": 1,
  });
  assert.equal(JSON.stringify(diagnosis).includes("competitor_alumni"), false);
});

test("a hash pin mismatch makes no provider call", async () => {
  let created = false;
  const report = await executeStrategyAgentV10Canary({
    createAgent: async () => {
      created = true;
      throw new Error("unreachable");
    },
    now: () => now,
    outputSchema: { type: "object" },
  });
  assert.equal(report.outcome, "hash_pin_mismatch");
  assert.equal(report.providerCalls, 0);
  assert.equal(created, false);
});
