import assert from "node:assert/strict";
import test from "node:test";

import type { StrategyPoolProbePort } from "@provena/application";

import {
  a5RoutesCanaryPlan,
  executeA5RoutesCanary,
  type A5RoutesCanaryDependencies,
} from "./a5-routes-canary-core.ts";

const sha = "a".repeat(40);

function harness(
  overrides: Partial<{ credits: number | null; searchStatus: number }> = {},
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
  const dependencies: A5RoutesCanaryDependencies = {
    now: () => Date.parse("2026-09-12T00:00:00Z"),
    sleep: async () => undefined,
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    readCredits: async () => credits ?? null,
    post: async (url, body) => {
      posts.push({ url, body });
      return {
        status: overrides.searchStatus ?? 200,
        creditsMilli: 90,
        json: {
          profiles: [
            {
              crustdata_person_id: 42,
              basic_profile: { name: "PRIVATE_NAME_SENTINEL" },
              experience: {
                employment_details: {
                  current: [
                    {
                      name: "PRIVATE_EMPLOYER_SENTINEL",
                      start_date: "2019-03-01",
                      years_at_company_raw: 7,
                    },
                  ],
                },
              },
            },
            {
              crustdata_person_id: 7,
              experience: {
                employment_details: {
                  current: [
                    { start_date: "2021-01-01", years_at_company_raw: 5 },
                  ],
                },
              },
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

test("the reviewed packet probes every compiled route and samples every route sort", async () => {
  const plan = await a5RoutesCanaryPlan();
  assert.equal(plan.probes.length, 3);
  assert.deepEqual(
    plan.probes.map((item) => item.routeSort),
    ["profile_updated", "company_tenure", "recently_changed_jobs"],
  );
  for (const item of plan.probes) {
    assert.equal(item.request.limit, 1);
    assert.equal(item.request.filters.conditions.length, 4);
  }
  assert.deepEqual(
    plan.samples.map((sample) => sample.body.sorts[0]?.field),
    [
      "recently_changed_jobs",
      "experience.employment_details.current.start_date",
      "experience.employment_details.current.start_date",
      "experience.employment_details.current.years_at_company_raw",
      "metadata.updated_at",
    ],
  );
  assert.ok(plan.samples.every((sample) => sample.body.limit <= 3));
  assert.ok(plan.estimatedMaximumMilliCredits <= 500);
  assert.equal(
    (await a5RoutesCanaryPlan()).requestChecksum,
    plan.requestChecksum,
  );
});

test("execution refuses a mismatched checksum before any request", async () => {
  const { dependencies, posts, probes } = harness();
  const report = await executeA5RoutesCanary(
    {
      caseId: "strategy_routes_account_shapes",
      authorizedRequestChecksum: "0".repeat(64),
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    dependencies,
  );
  assert.equal(report.outcome, "authorization_mismatch");
  assert.equal(posts.length + probes.length, 0);
});

test("execution protects the acceptance reserve before any paid request", async () => {
  const plan = await a5RoutesCanaryPlan();
  const { dependencies, posts, probes } = harness({ credits: 150 });
  const report = await executeA5RoutesCanary(
    {
      caseId: plan.caseId,
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    dependencies,
  );
  assert.equal(report.outcome, "reserve_protected");
  assert.equal(posts.length + probes.length, 0);
});

test("a completed run reports only closed shape evidence", async () => {
  const plan = await a5RoutesCanaryPlan();
  const { dependencies, posts, probes } = harness();
  const report = await executeA5RoutesCanary(
    {
      caseId: plan.caseId,
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    dependencies,
  );
  assert.equal(report.outcome, "operator_review_required");
  assert.equal(probes.length, 3);
  assert.equal(posts.length, 5);
  const serialized = JSON.stringify(report);
  for (const sentinel of [
    "PRIVATE_REQUEST_SENTINEL",
    "PRIVATE_NAME_SENTINEL",
    "PRIVATE_EMPLOYER_SENTINEL",
    "2019-03-01",
  ])
    assert.equal(serialized.includes(sentinel), false);
  const tenure = report.calls.find(
    (call) => call.id === "sort_company_tenure_desc",
  ) as {
    ordering: { current: { latestValueFollowsOrder: boolean | null } };
  };
  assert.equal(tenure.ordering.current.latestValueFollowsOrder, true);
  const started = report.calls.find(
    (call) => call.id === "sort_role_started_asc",
  ) as {
    ordering: { current: { earliestValueFollowsOrder: boolean | null } };
  };
  assert.equal(started.ordering.current.earliestValueFollowsOrder, true);
});

test("the sort recheck packet samples only the inventoried employment orders", async () => {
  const plan = await a5RoutesCanaryPlan("strategy_routes_sort_recheck");
  assert.deepEqual(
    plan.samples.map((sample) => sample.body.sorts[0].field),
    [
      "experience.employment_details.start_date",
      "experience.employment_details.start_date",
      "experience.employment_details.years_at_company_raw",
    ],
  );
  assert.ok(plan.samples.every((sample) => sample.body.limit === 3));
  assert.equal(plan.probes.length, 0);
});
