import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  a5ProfileCanaryPlanV1,
  a5SearchCanaryPlanV1,
  a5StrategyFiltersV3CanaryPlanV1,
  parseA5CrustProbeArguments,
  runA5CrustProbe,
  type A5CrustProbeDependencies,
} from "./a5-crustdata-probe-core.ts";

const forbidden = () => {
  throw new Error("Unexpected external effect");
};
const inert: A5CrustProbeDependencies = {
  createDiscovery: forbidden,
  loadConfig: forbidden,
  now: () => 0,
};

test("preview and both paid plans read no credential and make no request", async () => {
  const preview = await runA5CrustProbe({ phase: "preview" }, inert);
  assert.equal(preview.report.code, "preview_no_requests");
  assert.equal(preview.report.credentialRead, false);
  assert.equal(preview.report.paidRequestCount, 0);

  const search = await runA5CrustProbe({ phase: "search_canary_plan" }, inert);
  assert.equal(search.report.code, "search_canary_requires_authorization");
  assert.equal(search.report.paidRequestCount, 0);
  assert.deepEqual(search.report.details, a5SearchCanaryPlanV1);
  assert.deepEqual(a5SearchCanaryPlanV1, {
    endpoint: "/person/search",
    apiVersion: "2025-11-01",
    maximumRequests: 1,
    maximumReturnedProfiles: 5,
    estimatedMaximumMilliCredits: 150,
    automaticPagination: false,
    automaticReplacement: false,
    authorizationRequiredBeforeExecution: true,
  });

  const profile = await runA5CrustProbe(
    { phase: "profile_canary_plan" },
    inert,
  );
  assert.equal(profile.report.code, "profile_canary_blocked");
  assert.equal(profile.exitCode, 2);
  assert.deepEqual(profile.report.details, a5ProfileCanaryPlanV1);
  assert.equal(a5ProfileCanaryPlanV1.maximumRequests, 0);
});

test("the Filters V3 canary is a frozen, credential-free preview plan", async () => {
  const result = await runA5CrustProbe(
    { phase: "strategy_filters_v3_canary_plan" },
    inert,
  );
  assert.equal(result.exitCode, 0);
  assert.equal(
    result.report.code,
    "strategy_filters_v3_canary_requires_authorization",
  );
  assert.equal(result.report.credentialRead, false);
  assert.equal(result.report.paidRequestCount, 0);
  assert.equal(result.report.details, a5StrategyFiltersV3CanaryPlanV1);

  const plan = a5StrategyFiltersV3CanaryPlanV1;
  assert.equal(Object.isFrozen(plan.requests[0]!.body), true);
  assert.equal(plan.authorizationRequiredBeforeExecution, true);
  assert.equal(plan.stopOnReportedCredits, true);
  assert.equal(plan.requests.length, plan.maximumRequests);
  const serialized = JSON.stringify(result.report);
  assert.equal(/bearer|api[-_]?key|secret/iu.test(serialized), false);
  for (const request of plan.requests) {
    assert.equal(
      Object.keys(request.headers).some(
        (name) => name.toLowerCase() === "authorization",
      ),
      false,
    );
  }

  const autocomplete = plan.requests.flatMap(({ body, url }) =>
    "query" in body ? [{ body, url }] : [],
  );
  for (const { url } of autocomplete)
    assert.equal(url.endsWith("/person/search/autocomplete"), true);
  assert.deepEqual(
    autocomplete.map(({ body }) => [body.field, body.query, body.limit]),
    [
      ["experience.employment_details.current.seniority_level", "Senior", 10],
      ["experience.employment_details.current.seniority_level", "Manager", 10],
      [
        "experience.employment_details.current.function_category",
        "Engineering",
        10,
      ],
      [
        "experience.employment_details.current.function_category",
        "Support",
        10,
      ],
    ],
  );
  const explain = plan.requests.flatMap(({ body, url }) =>
    "explain" in body ? [{ body, url }] : [],
  );
  for (const { url } of explain)
    assert.equal(url.endsWith("/person/search"), true);
  assert.deepEqual(
    explain.map(({ body }) => body),
    [
      {
        explain: true,
        fields: ["crustdata_person_id"],
        filters: {
          field: "metadata.updated_at",
          type: "=>",
          value: "2026-03-11",
        },
        limit: 1,
      },
      {
        explain: true,
        fields: ["crustdata_person_id"],
        filters: {
          field: "experience.employment_details.current.title",
          type: "is_null",
          value: null,
        },
        limit: 1,
      },
    ],
  );
  assert.equal(
    explain.reduce((total, { body }) => total + body.limit, 0),
    plan.maximumReturnedProfiles,
  );
  for (const request of plan.requests) {
    assert.equal(request.method, "POST");
    assert.equal(request.headers["x-api-version"], "2025-11-01");
    assert.equal(
      request.url.startsWith("https://api.crustdata.com/person/"),
      true,
    );
  }
});

test("free mode uses the existing account discovery port and sanitizes receipts", async () => {
  const apiKeys: string[] = [];
  const result = await runA5CrustProbe(
    { phase: "free_discovery" },
    {
      loadConfig: () => ({ apiKey: "synthetic-secret-value" }),
      createDiscovery: (apiKey) => {
        apiKeys.push(apiKey);
        return {
          provider: "crust",
          discover: async () => ({
            outcome: "available" as const,
            value: {
              inventory: {
                apiVersion: "2025-11-01",
                tokenLimitRpm: 120,
                endpoints: {
                  search: {
                    capability: "search",
                    path: "/person/search",
                    access: "granted",
                    effectiveRateLimitRpm: 30,
                    fields: [
                      { field: "basic_profile.name", availability: "enabled" },
                    ],
                  },
                  profileEnrich: {
                    capability: "profile_enrich",
                    path: "/person/enrich",
                    access: "denied",
                    effectiveRateLimitRpm: null,
                    fields: [],
                  },
                  contactEnrichment: {
                    capability: "contact_enrichment",
                    path: "/person/contact/enrich",
                    access: "unknown",
                    effectiveRateLimitRpm: null,
                    fields: [],
                  },
                },
              },
              creditsRemaining: 350,
            },
            receipts: [
              {
                endpoint: "permissions" as const,
                httpStatus: 200,
                metadata: {
                  creditsUsed: 0,
                  requestId: "synthetic-private-request-id",
                  retryAfterMs: null,
                  rateRemaining: 299,
                },
              },
            ],
          }),
        };
      },
      now: () => 0,
    },
  );
  assert.deepEqual(apiKeys, ["synthetic-secret-value"]);
  assert.equal(result.report.code, "free_capability_discovery_complete");
  const output = JSON.stringify(result.report);
  assert.equal(output.includes("synthetic-secret-value"), false);
  assert.equal(output.includes("synthetic-private-request-id"), false);
  assert.match(output, /requestIdPresent/);
  assert.match(output, /"access":"granted"/);
  assert.match(output, /"access":"denied"/);
  assert.match(output, /"access":"unknown"/);
  assert.match(output, /"balance":"known"/);
  assert.match(output, /"planningMcpAccountAssociation":"unproved"/);
  assert.equal(output.includes("350"), false);
  assert.equal(result.report.paidRequestCount, 0);
});

test("arguments expose no arbitrary URL, field, key or price override", () => {
  assert.deepEqual(parseA5CrustProbeArguments([]), { phase: "preview" });
  assert.deepEqual(parseA5CrustProbeArguments(["--free-discovery"]), {
    phase: "free_discovery",
  });
  assert.deepEqual(parseA5CrustProbeArguments(["--search-canary-plan"]), {
    phase: "search_canary_plan",
  });
  assert.deepEqual(parseA5CrustProbeArguments(["--profile-canary-plan"]), {
    phase: "profile_canary_plan",
  });
  assert.deepEqual(
    parseA5CrustProbeArguments(["--strategy-filters-v3-canary-plan"]),
    { phase: "strategy_filters_v3_canary_plan" },
  );
  for (const args of [
    ["--url", "https://example.test"],
    ["--field", "contact"],
    ["--api-key", "secret"],
    ["--max-credits", "100"],
    ["--free-discovery", "--search-canary-plan"],
    ["--strategy-filters-v3-canary-plan", "--free-discovery"],
    ["--strategy-filters-v3-canary-plan", "--query", "CEO"],
  ])
    assert.equal(parseA5CrustProbeArguments(args), null);
});

test("manual entry point defaults to a no-read/no-request preview", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      fileURLToPath(new URL("./a5-crustdata-probe.ts", import.meta.url)),
      "--dry-run",
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { NODE_OPTIONS: "" },
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /preview_no_requests/);
  assert.match(result.stdout, /"credentialRead": false/);
  assert.match(result.stdout, /"paidRequestCount": 0/);
});

test("manual entry point prints the Filters V3 plan without reading a credential", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      fileURLToPath(new URL("./a5-crustdata-probe.ts", import.meta.url)),
      "--strategy-filters-v3-canary-plan",
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { NODE_OPTIONS: "" },
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(
    result.stdout,
    /strategy_filters_v3_canary_requires_authorization/,
  );
  assert.match(result.stdout, /"credentialRead": false/);
  assert.match(result.stdout, /"paidRequestCount": 0/);
  assert.match(result.stdout, /"type": "is_null"/);
});
