import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeProposedQualityCriteria,
  reviewedStrategyAgentV11Template,
  strategyAgentV11CanaryCase,
  strategyAgentV11CanaryPlan,
} from "./strategy-agent-v11-canary-core.ts";
import { sha256Text } from "./strategy-generation-v9-canary-core.ts";
import {
  analyzeProfileStatedCriteria,
  executeStrategyGenerationV15Canary,
  reviewedStrategyGenerationV15Template,
  strategyCriterionIsProfileStated,
  strategyGenerationV15CanaryCase,
  strategyGenerationV15CanaryPlan,
} from "./strategy-generation-v15-canary-core.ts";

function criterion(
  id: string,
  effect: "positive" | "penalty" | "hard_exclude",
  label: string,
  description = label,
) {
  return {
    description,
    effect,
    hardConstraintFilterIds: [],
    id,
    label,
    magnitude: effect === "hard_exclude" ? null : 2,
    ordinal: 0,
    weightLabel: effect === "hard_exclude" ? null : "medium",
  };
}

test("the v15 and agent v11 canaries rebuild their pinned templates", () => {
  assert.equal(
    sha256Text(reviewedStrategyGenerationV15Template()),
    strategyGenerationV15CanaryCase.templateHash,
  );
  assert.equal(
    sha256Text(reviewedStrategyAgentV11Template()),
    strategyAgentV11CanaryCase.templateHash,
  );
  assert.equal(strategyGenerationV15CanaryPlan().maximumProviderCalls, 3);
  assert.equal(strategyAgentV11CanaryPlan().maximumProviderCalls, 3);
});

test("a quality criterion is not profile-stated; a skills or size fact is", () => {
  assert.equal(
    strategyCriterionIsProfileStated({
      description: "Owns work end to end on a small team.",
      label: "Small team ownership",
    }),
    false,
  );
  assert.equal(
    strategyCriterionIsProfileStated({
      description:
        "Role descriptions describe building web crawlers or scrapers.",
      label: "Web data collection",
    }),
    true,
  );
  assert.equal(
    strategyCriterionIsProfileStated({
      description: "Worked at a company of 200 or fewer employees.",
      label: "Early company",
    }),
    true,
  );
});

test("an industry or payments-domain criterion names a stated company or role fact", () => {
  assert.equal(
    strategyCriterionIsProfileStated({
      description: "Worked in the infrastructure software industry.",
      label: "Infrastructure company background",
    }),
    true,
  );
  assert.equal(
    strategyCriterionIsProfileStated({
      description: "Built payments or fintech products.",
      label: "Payments background",
    }),
    true,
  );
  assert.equal(
    strategyCriterionIsProfileStated({
      description: "Takes ownership and collaborates well.",
      label: "Collaborative ownership",
    }),
    false,
  );
});

test("profile-stated analysis counts Search-resolvable and enrichable criteria", () => {
  const analysis = analyzeProfileStatedCriteria({
    items: [
      criterion("nyc", "positive", "Located in the NYC metro"),
      criterion("senior", "positive", "Senior seniority level"),
      criterion("title", "positive", "Software engineer title"),
      criterion("skills", "positive", "Lists Python or Go in skills"),
      criterion("quality", "positive", "Thrives with ambiguity"),
      criterion("manager", "hard_exclude", "People managers"),
    ],
  });
  assert.equal(analysis.weightedCount, 5);
  assert.equal(analysis.searchResolvableCount, 3);
  assert.equal(analysis.enrichableCount, 4);
  assert.equal(analysis.positiveQualityOnlyCount, 1);
  assert.deepEqual(analysis.failingChecks, [
    "positive_criterion_not_profile_stated",
  ]);
});

test("a proposal that adds a quality-only positive criterion is named", () => {
  const base = {
    criteria: {
      items: [criterion("title", "positive", "Software engineer title")],
      schemaVersion: 1,
    },
    filters: {},
  } as never;
  const proposed = {
    criteria: {
      items: [
        criterion("title", "positive", "Software engineer title"),
        criterion("small_team", "positive", "Thrives on a small team"),
      ],
      schemaVersion: 1,
    },
    filters: {},
  } as never;
  assert.deepEqual(analyzeProposedQualityCriteria(base, proposed), {
    changedPositiveCount: 1,
    failingChecks: ["quality_only_positive_criterion"],
    qualityOnlyCount: 1,
  });
});

test("a pin mismatch makes no provider call", async () => {
  let created = 0;
  const report = await executeStrategyGenerationV15Canary({
    createGenerator: async () => {
      created += 1;
      throw new Error("unreachable");
    },
    now: () => Date.parse("2026-09-13T00:00:00Z"),
    outputSchema: { changed: true },
  });
  assert.equal(report.outcome, "hash_pin_mismatch");
  assert.equal(report.providerCalls, 0);
  assert.equal(created, 0);
});
