import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeStrategyGenerationCompanyCohortRoutes,
  companyCohortRouteKept,
  executeStrategyGenerationV12Canary,
  reviewedStrategyGenerationV12Template,
  strategyGenerationV12CanaryCase,
  strategyGenerationV12CanaryPlan,
} from "./strategy-generation-v12-canary-core.ts";
import { sha256Text } from "./strategy-generation-v9-canary-core.ts";

const companyBrainTexts = Object.freeze([
  "Competes for payments API customers with Northwind Ledger and Tailspin Payments.",
  "Backend engineers often join from Fabrikam Payments after it was acquired.",
]);

function cohortFilters(companyQuery: Record<string, unknown>) {
  return Object.freeze({
    schemaVersion: 3,
    root: { id: "routes", kind: "any", children: [] },
    hardConstraints: [],
    routes: [
      {
        childId: "core_ic",
        intent: "Core engineers",
        kind: "filtered",
        share: 60,
        sort: "profile_updated",
      },
      {
        childId: "competitor_alumni",
        companyQuery: {
          acquisitionStatus: null,
          companyDomains: [],
          companyLimit: 3,
          companyNames: ["Northwind Ledger", "Tailspin Payments"],
          headcountGrowth: null,
          headcountTotal: null,
          industries: [],
          lastFundraiseBeforeMonths: null,
          ...companyQuery,
        },
        employment: "recently_left",
        intent: "Left a competitor",
        kind: "company_cohort",
        leftWithinMonths: 12,
        share: 40,
        sort: "recently_changed_jobs",
      },
    ],
  });
}

test("the v12 canary rebuilds the pinned company-first template", () => {
  assert.equal(
    sha256Text(reviewedStrategyGenerationV12Template()),
    strategyGenerationV12CanaryCase.templateHash,
  );
  const plan = strategyGenerationV12CanaryPlan();
  assert.equal(plan.maximumProviderCalls, 2);
  assert.equal(plan.promptVersion, 12);
});

test("a grounded company cohort route passes the closed-token review", () => {
  const analysis = analyzeStrategyGenerationCompanyCohortRoutes(
    cohortFilters({}),
    companyBrainTexts,
  );
  assert.deepEqual(analysis.failingChecks, []);
  assert.equal(analysis.cohortRouteCount, 1);
  assert.deepEqual(analysis.anchorCounts, {
    companyDomains: 0,
    companyNames: 2,
    industries: 0,
  });
  assert.equal(analysis.namesGrounded, true);
  assert.equal(analysis.providerIdentifierFree, true);
  assert.ok(
    !JSON.stringify(analysis).includes("Northwind"),
    "company names never leave the analysis",
  );
});

test("the review refuses ungrounded, identifier-bearing and unanchored cohorts", () => {
  assert.ok(
    analyzeStrategyGenerationCompanyCohortRoutes(
      cohortFilters({ companyNames: ["Globex Payments"] }),
      companyBrainTexts,
    ).failingChecks.includes("company_cohort_companies_ungrounded"),
  );
  assert.ok(
    analyzeStrategyGenerationCompanyCohortRoutes(
      cohortFilters({ companyNames: ["631361"] }),
      companyBrainTexts,
    ).failingChecks.includes("company_cohort_provider_identifier"),
  );
  assert.ok(
    analyzeStrategyGenerationCompanyCohortRoutes(
      cohortFilters({ companyNames: [] }),
      companyBrainTexts,
    ).failingChecks.includes("company_cohort_anchor_missing"),
  );
  assert.ok(
    analyzeStrategyGenerationCompanyCohortRoutes(
      cohortFilters({ companyLimit: 51 }),
      companyBrainTexts,
    ).failingChecks.includes("company_cohort_limit_invalid"),
  );
  assert.ok(
    analyzeStrategyGenerationCompanyCohortRoutes(
      { schemaVersion: 3, routes: [] },
      companyBrainTexts,
    ).failingChecks.includes("company_cohort_route_count_not_one"),
  );
});

test("a regeneration that drops the cohort route is detected", () => {
  const before = cohortFilters({});
  const after = { ...before, routes: [before.routes[0]] };
  assert.equal(companyCohortRouteKept(before, before), true);
  assert.equal(companyCohortRouteKept(before, after), false);
  assert.equal(companyCohortRouteKept({ routes: [] }, after), null);
});

test("a hash pin mismatch makes no provider call", async () => {
  let created = false;
  const report = await executeStrategyGenerationV12Canary({
    createGenerator: async () => {
      created = true;
      throw new Error("unreachable");
    },
    now: () => Date.parse("2026-09-12T00:00:00.000Z"),
    outputSchema: { type: "object" },
  });
  assert.equal(report.outcome, "hash_pin_mismatch");
  assert.equal(report.providerCalls, 0);
  assert.equal(created, false);
});
