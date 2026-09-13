import assert from "node:assert/strict";
import test from "node:test";

import type {
  CompanyCohortSearchPort,
  StrategyPoolProbePort,
} from "@provena/application";

import {
  a5CohortPersonProbeCanaryPlan,
  executeA5CohortPersonProbeCanary,
  wireLeafFields,
  type A5CohortPersonProbeCanaryDependencies,
} from "./a5-cohort-person-probe-canary-core.ts";

const sha = "a".repeat(40);

function harness(
  overrides: Partial<{ credits: number | null; companies: number }> = {},
) {
  let claimed = false;
  const probes: unknown[] = [];
  const companySearches: unknown[] = [];
  const credits = "credits" in overrides ? overrides.credits : 1_000;
  const companies = overrides.companies ?? 3;
  const companySearch: CompanyCohortSearchPort = {
    provider: "crust",
    searchCompanyCohort: async (request) => {
      companySearches.push(request);
      return {
        dispatched: true,
        metadata: {
          creditsUsedMilli: companies * 30,
          privateRequestId: "PRIVATE_COMPANY_REQUEST_SENTINEL",
          rateRemaining: 10,
          retryAfterMs: null,
        },
        outcome: "accepted",
        value: {
          observations: Array.from({ length: companies }, (_, index) => ({
            acquisitionStatus: null,
            companyName: "PRIVATE_COMPANY_NAME_SENTINEL",
            headcountGrowth12mBp: null,
            headcountGrowth1mBp: null,
            headcountGrowth3mBp: null,
            headcountGrowth6mBp: null,
            headcountTotal: 900,
            lastFundingRoundType: null,
            lastFundraiseOn: null,
            providerCompanyId: 7_770_001 + index,
          })),
          responseBytes: 900,
          responseChecksum: "c".repeat(64),
          totalCount: companies,
        },
      };
    },
  };
  const probe: StrategyPoolProbePort = {
    probe: async (request) => {
      probes.push(request);
      return {
        creditsUsedMilli: 30,
        providerDispatched: true,
        providerErrorCode: null,
        providerOutcome: "accepted",
        providerRequestId: "PRIVATE_REQUEST_SENTINEL",
        retryAfterMs: null,
        totalCount: probes.length === 1 ? 0 : 57,
        usageOutcome: "known",
      };
    },
  };
  const dependencies: A5CohortPersonProbeCanaryDependencies = {
    now: () => Date.parse("2026-09-13T00:00:00Z"),
    sleep: async () => undefined,
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    readCredits: async () => credits ?? null,
    createCompanySearch: async () => companySearch,
    createPoolProbe: async () => probe,
  };
  return { companySearches, dependencies, probes };
}

test("the plan is bounded to one small Company Search and two limit-1 probes", async () => {
  const plan = await a5CohortPersonProbeCanaryPlan();
  assert.equal(plan.companySearchRequest.limit, 3);
  assert.equal(plan.templates.length, 2);
  assert.equal(plan.estimatedMaximumMilliCredits, 150);
  assert.ok(
    plan.estimatedMaximumMilliCredits <= plan.cumulativeMilliCreditCeiling,
  );
  assert.match(plan.requestChecksum, /^[0-9a-f]{64}$/u);
  const [narrow, broad] = plan.templates;
  assert.ok(
    (wireLeafFields(narrow!.wireFilter)[
      "experience.employment_details.current.function_category"
    ] ?? 0) >= 1 ||
      Object.keys(wireLeafFields(narrow!.wireFilter)).some((field) =>
        field.includes("function"),
      ),
  );
  assert.ok(
    !Object.keys(wireLeafFields(broad!.wireFilter)).some((field) =>
      field.includes("function"),
    ),
  );
});

test("probes the template with the cohort condition last and redacts every identity", async () => {
  const plan = await a5CohortPersonProbeCanaryPlan();
  const { dependencies, probes } = harness();
  const report = await executeA5CohortPersonProbeCanary(
    { authorizedRequestChecksum: plan.requestChecksum, sourceSha: sha },
    dependencies,
  );
  assert.equal(report.outcome, "operator_review_required");
  assert.equal(probes.length, 2);
  for (const request of probes) {
    const conditions = (request as { filters: { conditions: unknown[] } })
      .filters.conditions;
    assert.match(JSON.stringify(conditions.at(-1)), /past\.company_id/u);
    assert.equal((request as { limit: number }).limit, 1);
  }
  assert.equal(report.reportedMilliCredits, 90 + 60);
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(
    serialized,
    /PRIVATE_|7770001|brex|plaid|ramp|Software Engineer/u,
  );
});

test("refuses a mismatched checksum, a repeat and a protected reserve without a call", async () => {
  const plan = await a5CohortPersonProbeCanaryPlan();
  const mismatch = harness();
  assert.equal(
    (
      await executeA5CohortPersonProbeCanary(
        { authorizedRequestChecksum: "0".repeat(64), sourceSha: sha },
        mismatch.dependencies,
      )
    ).outcome,
    "authorization_mismatch",
  );
  assert.equal(mismatch.companySearches.length, 0);

  const reserve = harness({ credits: 150 });
  const protectedReport = await executeA5CohortPersonProbeCanary(
    { authorizedRequestChecksum: plan.requestChecksum, sourceSha: sha },
    reserve.dependencies,
  );
  assert.equal(protectedReport.outcome, "reserve_protected");
  assert.equal(reserve.companySearches.length, 0);
  assert.equal(
    (
      await executeA5CohortPersonProbeCanary(
        { authorizedRequestChecksum: plan.requestChecksum, sourceSha: sha },
        reserve.dependencies,
      )
    ).outcome,
    "attempt_already_retained",
  );

  const empty = harness({ companies: 0 });
  const emptyReport = await executeA5CohortPersonProbeCanary(
    { authorizedRequestChecksum: plan.requestChecksum, sourceSha: sha },
    empty.dependencies,
  );
  assert.equal(emptyReport.outcome, "cohort_empty");
  assert.equal(empty.probes.length, 0);
});
