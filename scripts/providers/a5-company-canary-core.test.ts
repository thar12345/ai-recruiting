import assert from "node:assert/strict";
import test from "node:test";

import type { EmployerFactsPort } from "@provena/application";

import {
  a5CompanyCanaryPlan,
  a5CompanyGrowthUnit,
  describeA5CompanyShape,
  executeA5CompanyCanary,
  type A5CompanyCanaryDependencies,
  type A5CompanyCanaryTarget,
} from "./a5-company-canary-core.ts";

const parsers = {
  search: (input: unknown) => ({
    ok: true,
    value: {
      filters: {
        field: "crustdata_company_id",
        type: "in",
        value: (input as { providerCompanyIds: number[] }).providerCompanyIds,
      },
      fields: ["crustdata_company_id"],
      limit: (input as { providerCompanyIds: number[] }).providerCompanyIds
        .length,
    },
  }),
  enrich: (input: unknown) => ({
    ok: true,
    value: {
      crustdata_company_ids: [
        (input as { providerCompanyId: number }).providerCompanyId,
      ],
      fields: ["basic_info"],
    },
  }),
};

const sha = "a".repeat(40);

test("growth units are judged against the provider series, not guessed", () => {
  // Openings 20 -> 11 over the window: -45%.
  assert.equal(a5CompanyGrowthUnit(-0.45, -0.45), "fraction");
  // Headcount 400 -> 402 over the window: 0.5%.
  assert.equal(a5CompanyGrowthUnit(0.5, 0.005), "percent");
  assert.equal(a5CompanyGrowthUnit(0, 0.001), "indeterminate");
  assert.equal(a5CompanyGrowthUnit(3, -0.4), "indeterminate");
  assert.equal(a5CompanyGrowthUnit(null, 0.2), "unavailable");
  assert.equal(a5CompanyGrowthUnit(0.2, null), "unavailable");
});

function json(body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", ...headers },
    status: 200,
  });
}

const endpoints = {
  api_version: "2025-11-01",
  token_limit_rpm: null,
  endpoints: [
    { path: "/person/search", status: "enabled", effective_rate_limit_rpm: 30 },
    {
      path: "/company/search",
      status: "enabled",
      effective_rate_limit_rpm: 30,
    },
    {
      path: "/company/enrich",
      status: "disabled",
      effective_rate_limit_rpm: 15,
    },
    {
      path: "/person/contact/enrich",
      status: "disabled",
      effective_rate_limit_rpm: null,
    },
  ],
};

function harness(credits: number) {
  let claimed = false;
  const requests: { url: string; authorization: string | null }[] = [];
  let keyLoads = 0;
  const fetchApi: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push({
      url,
      authorization: new Headers(init?.headers).get("authorization"),
    });
    if (url.endsWith("/account/endpoints")) return json(endpoints);
    if (url.endsWith("/account/credits")) return json({ account: { credits } });
    if (url.endsWith("/company/search"))
      return json(
        {
          companies: [
            {
              crustdata_company_id: 7,
              basic_info: {
                name: "PRIVATE_NAME_SENTINEL",
                website: "https://x.test",
              },
              headcount: { total: 40, growth_percent: { "12m": 12.5 } },
              funding: { last_round_type: "Series B" },
              employee_reviews: { text: "PRIVATE_REVIEW_SENTINEL" },
            },
          ],
          next_cursor: null,
        },
        {
          "x-credits-used": "0.03",
          "x-request-id": "PRIVATE_REQUEST_SENTINEL",
        },
      );
    throw new Error("unexpected request");
  };
  const port: EmployerFactsPort = {
    provider: "crust",
    searchCompanies: async (request, context) => {
      const response = await fetchApiRef.current(
        "https://api.crustdata.com/company/search",
        { method: "POST", headers: { authorization: "Bearer synthetic" } },
      );
      await response.json();
      return {
        outcome: "accepted",
        dispatched: true,
        metadata: {
          creditsUsedMilli: 30,
          privateRequestId: "PRIVATE_REQUEST_SENTINEL",
          rateRemaining: null,
          retryAfterMs: null,
        },
        value: {
          observations: request.providerCompanyIds.slice(0, 1).map((id) => ({
            acquisitionStatus: null,
            companyName: `Company ${context.correlationId.length}`,
            headcountGrowth12mBp: 1250,
            headcountGrowth1mBp: null,
            headcountGrowth3mBp: null,
            headcountGrowth6mBp: null,
            headcountTotal: 40,
            lastFundingRoundType: "series_b",
            lastFundraiseOn: null,
            providerCompanyId: id,
          })),
          responseBytes: 10,
          responseChecksum: "b".repeat(64),
        },
      };
    },
    enrichCompany: async () => {
      throw new Error("not used");
    },
  };
  const fetchApiRef: { current: typeof fetch } = { current: fetchApi };
  const dependencies: A5CompanyCanaryDependencies = {
    now: () => Date.parse("2026-09-11T00:00:00Z"),
    wait: async () => undefined,
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    loadApiKey: async () => {
      keyLoads += 1;
      return "SECRET_KEY_SENTINEL";
    },
    fetchApi,
    createEmployerFacts: ({ fetchApi: teed }) => {
      fetchApiRef.current = teed;
      return port;
    },
  };
  return {
    dependencies,
    requests,
    keyLoads: () => keyLoads,
    claimed: () => claimed,
  };
}

function command(target: A5CompanyCanaryTarget, sourceSha = sha) {
  const reviewed = a5CompanyCanaryPlan(target, parsers);
  assert.ok(reviewed);
  return {
    target,
    authorizedRequestChecksum: reviewed.requestChecksum,
    expectedSourceSha: sha,
    sourceSha,
  };
}

test("bounds every case before any credential or request", () => {
  assert.equal(
    a5CompanyCanaryPlan(
      { caseId: "company_search", providerCompanyIds: [1, 2, 3, 4] },
      parsers,
    ),
    null,
  );
  assert.equal(
    a5CompanyCanaryPlan(
      { caseId: "company_identify", domains: ["https://x.test"] },
      parsers,
    ),
    null,
  );
  assert.equal(
    a5CompanyCanaryPlan(
      { caseId: "company_search", providerCompanyIds: [1, 2, 3] },
      parsers,
    )?.maximumMilliCredits,
    90,
  );
  assert.equal(
    a5CompanyCanaryPlan(
      { caseId: "company_enrich", providerCompanyId: 1 },
      parsers,
    )?.maximumMilliCredits,
    2000,
  );
});

test("refuses a mismatched source before claiming or loading the key", async () => {
  const run = harness(1000);
  const report = await executeA5CompanyCanary(
    command(
      { caseId: "company_search", providerCompanyIds: [7] },
      "c".repeat(40),
    ),
    parsers,
    run.dependencies,
  );
  assert.equal(report.outcome, "authorization_mismatch");
  assert.equal(run.claimed(), false);
  assert.equal(run.keyLoads(), 0);
  assert.equal(run.requests.length, 0);
});

test("the account case projects only company endpoints and never the key", async () => {
  const run = harness(1000);
  const report = await executeA5CompanyCanary(
    command({ caseId: "company_account" }),
    parsers,
    run.dependencies,
  );
  assert.equal(report.outcome, "operator_shape_review_required");
  assert.equal(run.claimed(), false);
  assert.ok("account" in report && report.account);
  assert.deepEqual(
    report.account.companyEndpoints.map((entry) => [entry.path, entry.status]),
    [
      ["/company/enrich", "disabled"],
      ["/company/search", "enabled"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(report), /SECRET_KEY_SENTINEL|contact/u);
});

test("a paid case refuses below the acceptance reserve without dispatching", async () => {
  const run = harness(200);
  const report = await executeA5CompanyCanary(
    command({ caseId: "company_search", providerCompanyIds: [7] }),
    parsers,
    run.dependencies,
  );
  assert.equal(report.outcome, "account_preflight_refused");
  assert.equal("refusal" in report && report.refusal, "credits_below_reserve");
  assert.equal(
    run.requests.filter((request) => request.url.includes("/company/")).length,
    0,
  );
});

test("an ungranted endpoint refuses before a paid Enrich", async () => {
  const run = harness(1000);
  const report = await executeA5CompanyCanary(
    command({ caseId: "company_enrich", providerCompanyId: 7 }),
    parsers,
    run.dependencies,
  );
  assert.equal("refusal" in report && report.refusal, "endpoint_not_entitled");
});

test("one paid Search reports redacted shape, billing and cannot repeat", async () => {
  const run = harness(1000);
  const target = {
    caseId: "company_search",
    providerCompanyIds: [7, 8],
  } as const;
  const report = await executeA5CompanyCanary(
    command(target),
    parsers,
    run.dependencies,
  );
  assert.equal(report.outcome, "operator_shape_review_required");
  assert.ok("billing" in report);
  assert.equal(report.billing, "reconciled");
  assert.equal(report.observed, 1);
  assert.equal(report.calls, 3);
  assert.deepEqual(report.forbiddenSectionsReturned, [
    "companies[].employee_reviews",
  ]);
  assert.deepEqual(report.rawShape?.["companies[].funding.last_round_type"], [
    "enum_text:series_b",
  ]);
  assert.deepEqual(report.rawShape?.["companies[].basic_info.website"], [
    "url",
  ]);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_|SECRET_KEY_SENTINEL/u);
  const again = await executeA5CompanyCanary(
    command(target),
    parsers,
    run.dependencies,
  );
  assert.equal(again.outcome, "attempt_already_retained");
});

test("shape descriptions redact free text, dynamic keys and opaque sections", () => {
  const shape = describeA5CompanyShape({
    news: [
      { article_title: "PRIVATE_TITLE", article_publish_date: "2026-01-02" },
    ],
    headcount: { by_location: { "San Francisco": 3 } },
    people: [{ name: "PRIVATE_PERSON" }],
    revenue: { acquisition_status: "acquired" },
  });
  assert.deepEqual(shape["news[].article_title"], ["text"]);
  assert.deepEqual(shape["news[].article_publish_date"], ["date"]);
  assert.deepEqual(shape["headcount.by_location.<key>"], ["integer:le100"]);
  assert.deepEqual(shape["people[]"], ["object"]);
  assert.equal(shape["people[].name"], undefined);
  assert.deepEqual(shape["revenue.acquisition_status"], ["token:acquired"]);
  assert.doesNotMatch(JSON.stringify(shape), /PRIVATE_|San Francisco/u);
});
