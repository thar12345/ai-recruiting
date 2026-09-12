import assert from "node:assert/strict";
import test from "node:test";

import type { StrategyPoolProbePort } from "@provena/application";

import {
  a5FiltersV3CanaryPlan,
  executeA5FiltersV3Canary,
  type A5FiltersV3CanaryDependencies,
} from "./a5-filters-v3-canary-core.ts";

const sha = "a".repeat(40);

function harness(
  overrides: Partial<{
    credits: number | null;
    creditsMilli: number | null;
    searchStatus: number;
    searchJson: unknown;
  }> = {},
) {
  let claimed = false;
  const posts: Array<{ url: string; body: unknown }> = [];
  const probes: unknown[] = [];
  const credits = "credits" in overrides ? overrides.credits : 1_000;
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
        totalCount: 1234,
        usageOutcome: "known",
      };
    },
  };
  const dependencies: A5FiltersV3CanaryDependencies = {
    now: () => Date.parse("2026-09-11T00:00:00Z"),
    sleep: async () => undefined,
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    readCredits: async () => credits ?? null,
    post: async (url, body) => {
      posts.push({ url, body });
      if (url.endsWith("/autocomplete"))
        return {
          status: 200,
          creditsMilli: 0,
          json: {
            suggestions: [{ value: "Senior" }, { value: "Engineering" }],
          },
        };
      return {
        status: overrides.searchStatus ?? 200,
        creditsMilli: overrides.creditsMilli ?? 0,
        json: overrides.searchJson ?? {
          profiles: [
            {
              crustdata_person_id: 42,
              metadata: { updated_at: "2026-09-01T00:00:00Z" },
            },
            {
              crustdata_person_id: 7,
              metadata: { updated_at: "2026-08-01T00:00:00Z" },
            },
          ],
          total_count: 99,
        },
      };
    },
    createPoolProbe: async () => probe,
  };
  return { dependencies, posts, probes };
}

test("the reviewed packet is deterministic and compiled by the production V3 compiler", async () => {
  const first = await a5FiltersV3CanaryPlan();
  const second = await a5FiltersV3CanaryPlan();
  assert.equal(first.requestChecksum, second.requestChecksum);
  assert.match(first.caseId, /^[a-z_]+$/u);
  assert.equal(first.explain.length, 13);
  assert.equal(first.probes.length, 2);
  assert.equal(first.sortSample?.body.limit, 3);
  assert.deepEqual(first.sortSample?.body.sorts, [
    { field: "metadata.updated_at", order: "desc" },
    { field: "crustdata_person_id", order: "asc" },
  ]);
  assert.ok(
    first.explain.every(
      (item) => item.body.explain === true && item.body.limit === 1,
    ),
  );
});

test("the vocabulary follow-up is a free, separately journaled packet", async () => {
  const shapes = await a5FiltersV3CanaryPlan();
  const followUp = await a5FiltersV3CanaryPlan(
    "strategy_filters_vocabulary_follow_up",
  );
  assert.match(followUp.caseId, /^[a-z_]+$/u);
  assert.notEqual(followUp.requestChecksum, shapes.requestChecksum);
  assert.equal(followUp.probes.length, 0);
  assert.equal(followUp.sortSample, null);
  assert.equal(followUp.explain.length, 1);
  assert.ok(followUp.autocomplete.some((item) => item.query === "Manager"));
});

test("the mapping recheck probes the corrected vectors and removed labels only", async () => {
  const recheck = await a5FiltersV3CanaryPlan(
    "strategy_filters_mapping_recheck",
  );
  assert.match(recheck.caseId, /^[a-z_]+$/u);
  assert.equal(recheck.autocomplete.length, 0);
  assert.equal(recheck.sortSample, null);
  assert.equal(recheck.probes.length, 2);
  assert.equal(recheck.explain.length, 3);
  assert.ok(
    JSON.stringify(recheck.explain[0]?.body.filters).includes(
      '"experience.employment_details.end_date"',
    ),
  );
  assert.ok(!JSON.stringify(recheck.probes).includes("past.end_date"));
});

test("a mismatched authorization or retained attempt sends nothing", async () => {
  const plan = await a5FiltersV3CanaryPlan();
  const mismatch = harness();
  const refused = await executeA5FiltersV3Canary(
    {
      caseId: "strategy_filters_account_shapes",
      authorizedRequestChecksum: "b".repeat(64),
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    mismatch.dependencies,
  );
  assert.equal(refused.outcome, "authorization_mismatch");
  assert.equal(mismatch.posts.length, 0);

  const retained = harness();
  await retained.dependencies.claim({
    caseId: plan.caseId,
    requestChecksum: plan.requestChecksum,
    sourceSha: sha,
  });
  const repeat = await executeA5FiltersV3Canary(
    {
      caseId: "strategy_filters_account_shapes",
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    retained.dependencies,
  );
  assert.equal(repeat.outcome, "attempt_already_retained");
  assert.equal(retained.posts.length, 0);
});

test("a low balance stops before every potentially billed request", async () => {
  const plan = await a5FiltersV3CanaryPlan();
  const low = harness({ credits: 150 });
  const report = await executeA5FiltersV3Canary(
    {
      caseId: "strategy_filters_account_shapes",
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    low.dependencies,
  );
  assert.equal(report.outcome, "reserve_protected");
  assert.ok(low.posts.every(({ url }) => url.endsWith("/autocomplete")));
  assert.equal(low.probes.length, 0);
});

test("the report is an aggregate allowlist with ordering evidence only", async () => {
  const plan = await a5FiltersV3CanaryPlan();
  const run = harness();
  const report = await executeA5FiltersV3Canary(
    {
      caseId: "strategy_filters_account_shapes",
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    run.dependencies,
  );
  assert.equal(report.outcome, "operator_review_required");
  const serialized = JSON.stringify(report);
  assert.ok(!serialized.includes("PRIVATE_REQUEST_SENTINEL"));
  assert.ok(!serialized.includes("2026-09-01T00:00:00Z"));
  assert.ok(!serialized.includes('"crustdata_person_id":42'));
  const sorted = report.calls.find(
    (call) => call.id === "sort_sample_nyc_senior_ic",
  );
  assert.deepEqual(sorted?.updatedAtFormats, ["iso_datetime"]);
  assert.equal(sorted?.updatedAtNonIncreasing, true);
  assert.equal(run.probes.length, 2);
});

test("the follow-up narrows a supported-field validation list to history fields", async () => {
  const plan = await a5FiltersV3CanaryPlan(
    "strategy_filters_vocabulary_follow_up",
  );
  const run = harness({
    searchStatus: 400,
    searchJson: {
      error: {
        type: "invalid_request",
        message:
          "Unsupported filter field: 'x'. Supported fields: ['basic_profile.headline', 'experience.employment_details.end_date', 'recently_changed_jobs']",
      },
    },
  });
  const report = await executeA5FiltersV3Canary(
    {
      caseId: "strategy_filters_vocabulary_follow_up",
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    run.dependencies,
  );
  const explain = report.calls.find(
    (call) => call.id === "explain_supported_filter_fields",
  );
  assert.deepEqual(explain?.supportedFieldsMatching, [
    "experience.employment_details.end_date",
    "recently_changed_jobs",
  ]);
  assert.equal(run.probes.length, 0);
});

test("reported spend at the ceiling stops the remaining requests", async () => {
  const plan = await a5FiltersV3CanaryPlan();
  const expensive = harness({ creditsMilli: 3_000 });
  const report = await executeA5FiltersV3Canary(
    {
      caseId: "strategy_filters_account_shapes",
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    expensive.dependencies,
  );
  assert.equal(report.outcome, "budget_ceiling");
  assert.equal(expensive.probes.length, 0);
});
