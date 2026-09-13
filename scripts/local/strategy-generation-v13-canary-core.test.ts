import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeStrategyCriteriaResolvability,
  companyCohortBoundsHeld,
  companyCohortChangedFields,
  executeStrategyGenerationV13Canary,
  reviewedStrategyGenerationV13Template,
  stableCohortPoolEvidence,
  strategyGenerationV13CanaryCase,
  strategyGenerationV13CanaryPlan,
} from "./strategy-generation-v13-canary-core.ts";
import { sha256Text } from "./strategy-generation-v9-canary-core.ts";

// The Search-resolvable phrasings the PRO-185 audit verified under classifier v3.
const auditPhrasings = Object.freeze([
  [
    "New York City metro location",
    "Currently located in the New York City metro area: New York, New Jersey or Connecticut.",
  ],
  [
    "New York City location or relocation",
    "Currently located in the New York City metro area, or willing to relocate to New York City.",
  ],
  [
    "Senior individual contributor level",
    "Current seniority level is Senior, Staff or Principal individual contributor.",
  ],
  [
    "Software engineer title",
    "Current job title is a software, backend, platform or data engineer title.",
  ],
  ["Engineering job function", "Current job function is Engineering."],
  [
    "Company headcount 11 to 500",
    "Current employer headcount is between 11 and 500 employees.",
  ],
  [
    "Operating employer",
    "Current employer company status is operating, not acquired or shut down.",
  ],
  ["Time in current role", "At least 12 months in the current role."],
  [
    "Company tenure",
    "Company tenure at the current employer is at least 24 months.",
  ],
  ["Professional experience", "At least 5 years of professional experience."],
  [
    "Frontend-only titles",
    "Every job title is a frontend or UI engineer title with no backend engineer title.",
  ],
  [
    "People management title",
    "Current title is Engineering Manager, Director, VP or Head of Engineering.",
  ],
] as const);

function criterion(
  label: string,
  description: string,
  effect: "hard_exclude" | "penalty" | "positive" = "positive",
) {
  return { description, effect, label };
}

function cohortFilters(overrides: Record<string, unknown> = {}) {
  return Object.freeze({
    schemaVersion: 3,
    hardConstraints: [{ id: "exclude_manager" }],
    root: { id: "routes", kind: "any", children: [] },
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
          companyNames: ["Northwind Ledger", "Tailspin Payments"],
          headcountGrowth: null,
          headcountTotal: null,
          industries: [],
          lastFundraiseBeforeMonths: null,
          ...overrides,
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

test("the v13 canary rebuilds the pinned template and plans two calls", () => {
  assert.equal(
    sha256Text(reviewedStrategyGenerationV13Template()),
    strategyGenerationV13CanaryCase.templateHash,
  );
  const plan = strategyGenerationV13CanaryPlan();
  assert.equal(plan.maximumProviderCalls, 2);
  assert.equal(plan.promptVersion, 13);
  assert.equal(plan.criterionClassifier, "strategy-criterion-evidence-v3");
});

test("every Search-resolvable phrasing the prompt names resolves under classifier v3", () => {
  const template = reviewedStrategyGenerationV13Template();
  // The prompt names every description except the management title, which
  // v11 already enforces as a linked hard exclusion.
  for (const [, description] of auditPhrasings.slice(0, 11)) {
    assert.ok(template.includes(description), description);
  }
  const analysis = analyzeStrategyCriteriaResolvability({
    items: auditPhrasings.map(([label, description]) =>
      criterion(label, description),
    ),
  });
  assert.equal(analysis.weightedCount, auditPhrasings.length);
  assert.equal(analysis.resolvableCount, auditPhrasings.length);
  assert.deepEqual(analysis.failingChecks, []);
});

test("prose, combined facts and hard exclusions are counted apart", () => {
  const analysis = analyzeStrategyCriteriaResolvability({
    items: [
      criterion(
        "Senior individual contributor level",
        "Current seniority level is Senior, Staff or Principal individual contributor.",
      ),
      criterion("Production ownership", "Owns production services end to end."),
      criterion(
        "Small-team breadth",
        "Broad ownership at a small company.",
        "penalty",
      ),
      criterion(
        "Management exclusion",
        "Current title is Engineering Manager or Director.",
        "hard_exclude",
      ),
    ],
  });
  assert.equal(analysis.weightedCount, 3);
  assert.equal(analysis.resolvableCount, 1);
  assert.equal(analysis.proseOnlyCount, 1);
  assert.equal(analysis.mixedProseCount, 1);
  assert.deepEqual(analysis.failingChecks, [
    "search_resolvable_criteria_below_three",
    "location_criterion_not_resolvable",
  ]);
});

test("a regeneration that changes a cohort bound is detected by field name", () => {
  const before = cohortFilters({ acquisitionStatus: "acquired" });
  assert.equal(companyCohortBoundsHeld(before, before), true);
  const after = cohortFilters();
  assert.equal(companyCohortBoundsHeld(before, after), false);
  assert.deepEqual(companyCohortChangedFields(before, after), [
    "companyQuery.acquisitionStatus",
  ]);
  assert.ok(
    !JSON.stringify(companyCohortChangedFields(before, after)).includes(
      "Northwind",
    ),
    "company names never leave the diagnostics",
  );
  assert.equal(
    companyCohortBoundsHeld({ schemaVersion: 3, routes: [] }, after),
    null,
  );
});

test("pool evidence carries each cohort route's exact cohort as an upper bound", () => {
  const filters = cohortFilters({
    headcountTotal: { maximum: 500, minimum: 11 },
  });
  const { evidence, source } = stableCohortPoolEvidence(filters);
  assert.equal(source, "measured_routes");
  assert.deepEqual(evidence.hardConstraints, filters.hardConstraints);
  assert.deepEqual(
    evidence.routes.map((route) => [route.kind, route.band]),
    [
      ["filtered", "too_broad"],
      ["ranked", "within_range"],
      ["company_cohort", "too_broad"],
    ],
  );
  const cohort = evidence.routes[2]!;
  assert.deepEqual(cohort.companyCohort, {
    companyQuery: filters.routes[2]!.companyQuery,
    employment: "recently_left",
    leftWithinMonths: 12,
  });
  assert.equal(evidence.routes[0]!.companyCohort, undefined);
});

test("a hash pin mismatch makes no provider call", async () => {
  let created = false;
  const report = await executeStrategyGenerationV13Canary({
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
