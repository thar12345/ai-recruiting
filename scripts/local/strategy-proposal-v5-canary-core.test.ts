import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  analyzeStrategyProposalRoutes,
  buildStrategyExpansionV5CanaryInput,
  buildStrategyFeedbackReviewV5CanaryInput,
  executeStrategyProposalV5Canary,
  reviewedStrategyExpansionV5Template,
  reviewedStrategyFeedbackReviewV5Template,
  strategyProposalV5BaseContent,
  strategyProposalV5CanaryCases,
  strategyProposalV5CanaryPlan,
} from "./strategy-proposal-v5-canary-core.ts";
import {
  strategyExpansionProposalRoutesAreGrounded,
  strategyFeedbackReviewProposalRoutesAreGrounded,
} from "@provena/application";
import { validateStrategyExpansionProposal } from "@provena/domain";

const sha256 = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

test("the proposal canary rebuilds both pinned v5 templates", () => {
  assert.equal(
    sha256(reviewedStrategyExpansionV5Template()),
    strategyProposalV5CanaryCases.expansion.templateHash,
  );
  assert.equal(
    sha256(reviewedStrategyFeedbackReviewV5Template()),
    strategyProposalV5CanaryCases.feedbackReview.templateHash,
  );
  assert.equal(strategyProposalV5CanaryPlan().maximumProviderCalls, 2);
});

test("the synthetic base Strategy is valid with filtered, ranked and cohort routes", () => {
  const content = strategyProposalV5BaseContent();
  assert.deepEqual(
    content.filters.schemaVersion === 3
      ? content.filters.routes?.map((route) => route.kind)
      : null,
    ["filtered", "ranked", "company_cohort"],
  );
  const expansion = buildStrategyExpansionV5CanaryInput();
  assert.equal(
    strategyExpansionProposalRoutesAreGrounded(expansion, content),
    true,
  );
  assert.equal(
    strategyFeedbackReviewProposalRoutesAreGrounded(
      buildStrategyFeedbackReviewV5CanaryInput(),
      content,
    ),
    true,
  );
  // An unchanged complete after-state is a valid no-change expansion.
  const validation = validateStrategyExpansionProposal(expansion, {
    afterState: content,
    changedBlocks: [],
    reason: "Keep the current Strategy.",
    schemaVersion: 1,
    sourceReferences: [
      { sourceKey: "qualifiedCount", sourceKind: "aggregate" },
    ],
    warnings: [],
  });
  assert.equal(validation.kind, "no_change");
});

test("a dropped or re-kinded route and a doubly changed cohort are refused", () => {
  const base = strategyProposalV5BaseContent().filters;
  assert.deepEqual(analyzeStrategyProposalRoutes(base, base).failingChecks, []);
  const routes = base.schemaVersion === 3 ? (base.routes ?? []) : [];
  const withoutCohort = { ...base, routes: routes.slice(0, 2) };
  assert.ok(
    analyzeStrategyProposalRoutes(base, withoutCohort).failingChecks.includes(
      "company_cohort_route_dropped",
    ),
  );
  const doubled = {
    ...base,
    routes: routes.map((route) =>
      route.kind === "company_cohort"
        ? {
            ...route,
            companyQuery: { ...route.companyQuery, companyLimit: 5 },
            leftWithinMonths: 24,
          }
        : route,
    ),
  };
  const analysis = analyzeStrategyProposalRoutes(base, doubled);
  assert.deepEqual(analysis.cohortChangedFields, [
    "companyQuery.companyLimit",
    "leftWithinMonths",
  ]);
  assert.ok(
    analysis.failingChecks.includes(
      "company_cohort_changed_by_more_than_one_named_change",
    ),
  );
});

test("hash pin mismatches make no provider call", async () => {
  let created = 0;
  const report = await executeStrategyProposalV5Canary({
    createExpansionAgent: async () => {
      created += 1;
      throw new Error("unreachable");
    },
    createFeedbackReviewAgent: async () => {
      created += 1;
      throw new Error("unreachable");
    },
    expansionOutputSchema: { type: "object" },
    feedbackReviewOutputSchema: { type: "object" },
    now: () => Date.parse("2026-09-12T00:00:00.000Z"),
  });
  assert.equal(report.outcome, "hash_pin_mismatch");
  assert.equal(report.providerCalls, 0);
  assert.equal(created, 0);
});
