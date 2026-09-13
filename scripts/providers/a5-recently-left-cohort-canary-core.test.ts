import assert from "node:assert/strict";
import test from "node:test";

import type { CompanyCohortSearchPort } from "@provena/application";

import {
  a5RecentlyLeftCohortCanaryPlan,
  executeA5RecentlyLeftCohortCanary,
  redactedProviderMessage,
  type A5RecentlyLeftCohortCanaryDependencies,
} from "./a5-recently-left-cohort-canary-core.ts";

const sha = "a".repeat(40);

function harness(
  overrides: Partial<{ credits: number | null; companies: number }> = {},
) {
  let claimed = false;
  const posts: unknown[] = [];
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
            headcountTotal: 90,
            lastFundingRoundType: null,
            lastFundraiseOn: null,
            providerCompanyId: 7_770_003 - index,
          })),
          responseBytes: 900,
          responseChecksum: "c".repeat(64),
          totalCount: companies,
        },
      };
    },
  };
  const dependencies: A5RecentlyLeftCohortCanaryDependencies = {
    now: () => Date.parse("2026-09-13T00:00:00Z"),
    sleep: async () => undefined,
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    readCredits: async () => credits ?? null,
    createCompanySearch: async () => companySearch,
    post: async (_url, body) => {
      posts.push(body);
      const text = JSON.stringify(body);
      return text.includes("past.end_date")
        ? {
            status: 400,
            creditsMilli: null,
            json: {
              error: "Unsupported filter field: past.end_date (id 987654)",
            },
          }
        : {
            status: 200,
            creditsMilli: 30,
            json: { total_count: posts.length, profiles: [{ name: "SECRET" }] },
          };
    },
  };
  return { companySearches, dependencies, posts };
}

test("the preview packet is fixed and within the ticket budget", () => {
  const first = a5RecentlyLeftCohortCanaryPlan();
  const second = a5RecentlyLeftCohortCanaryPlan();
  assert.equal(first.requestChecksum, second.requestChecksum);
  assert.equal(first.companySearchRequest.limit, 6);
  assert.ok(first.estimatedMaximumMilliCredits <= 2_000);
  for (const item of first.counts) {
    assert.equal((item.request as { limit: number }).limit, 1);
  }
});

test("a balance below the acceptance reserve spends nothing", async () => {
  const { companySearches, dependencies, posts } = harness({ credits: 139.65 });
  const plan = a5RecentlyLeftCohortCanaryPlan();
  const report = await executeA5RecentlyLeftCohortCanary(
    { authorizedRequestChecksum: plan.requestChecksum, sourceSha: sha },
    dependencies,
  );
  assert.equal(report.outcome, "reserve_protected");
  assert.equal(companySearches.length, 0);
  assert.equal(posts.length, 0);
});

test("counts bind sorted cohort identities and keep only aggregates", async () => {
  const { dependencies, posts } = harness();
  const plan = a5RecentlyLeftCohortCanaryPlan();
  const report = await executeA5RecentlyLeftCohortCanary(
    { authorizedRequestChecksum: plan.requestChecksum, sourceSha: sha },
    dependencies,
  );
  assert.equal(report.outcome, "operator_review_required");
  assert.equal(posts.length, plan.counts.length);
  const serialized = JSON.stringify(report);
  for (const sentinel of ["PRIVATE", "SECRET", "7770001", "987654"])
    assert.equal(serialized.includes(sentinel), false);
  assert.ok(JSON.stringify(posts[0]).includes("[7770001,7770002,7770003]"));
  const refused = report.calls.find(
    (call) => call.id === "past_end_date_field",
  );
  assert.equal(refused?.httpStatus, 400);
  assert.equal(refused?.totalCount, null);
});

test("a replayed attempt and a changed checksum never call", async () => {
  const { dependencies, posts } = harness();
  const plan = a5RecentlyLeftCohortCanaryPlan();
  const mismatch = await executeA5RecentlyLeftCohortCanary(
    { authorizedRequestChecksum: "b".repeat(64), sourceSha: sha },
    dependencies,
  );
  assert.equal(mismatch.outcome, "authorization_mismatch");
  await executeA5RecentlyLeftCohortCanary(
    { authorizedRequestChecksum: plan.requestChecksum, sourceSha: sha },
    dependencies,
  );
  const calls = posts.length;
  const replay = await executeA5RecentlyLeftCohortCanary(
    { authorizedRequestChecksum: plan.requestChecksum, sourceSha: sha },
    dependencies,
  );
  assert.equal(replay.outcome, "attempt_already_retained");
  assert.equal(posts.length, calls);
});

test("provider prose is redacted of digits, URLs and addresses", () => {
  assert.equal(
    redactedProviderMessage({
      error: "Bad field 123 see https://x.test/a or ops@x.test",
    }),
    "Bad field <n> see <url> or <email>",
  );
});
