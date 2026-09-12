import assert from "node:assert/strict";
import test from "node:test";

import type {
  StrategyAutocompletePort,
  StrategyPoolProbePort,
} from "@provena/application";

import {
  a5StrategyPacingCanaryPlan,
  executeA5StrategyPacingCanary,
  observeHttp,
  type A5StrategyPacingCanaryDependencies,
  type ObservedHttp,
} from "./a5-strategy-pacing-canary-core.ts";

const sha = "a".repeat(40);

function harness(
  overrides: Partial<{
    credits: number | null;
    autocompleteRetryAfterMs: number | null;
  }> = {},
) {
  let clock = Date.parse("2026-09-12T12:00:00Z");
  let claimed = false;
  const probes: unknown[] = [];
  const checks: string[] = [];
  const sleeps: number[] = [];
  const credits = "credits" in overrides ? overrides.credits : 300;
  const http: ObservedHttp = observeHttp(
    200,
    new Headers({ "x-ratelimit-reset": "60", "x-request-id": "PRIVATE" }),
  );
  const dependencies: A5StrategyPacingCanaryDependencies = {
    now: () => clock,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      clock += milliseconds;
    },
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    readCredits: async () => credits ?? null,
    createPoolProbe: async (observe) =>
      ({
        probe: async (request) => {
          probes.push(request);
          observe(http);
          clock += 400;
          return {
            creditsUsedMilli: 30,
            providerDispatched: true,
            providerErrorCode: null,
            providerOutcome: "accepted",
            providerRequestId: "PRIVATE_REQUEST_SENTINEL",
            retryAfterMs: 60_000,
            totalCount: 17_950,
            usageOutcome: "known",
          };
        },
      }) satisfies StrategyPoolProbePort,
    createAutocomplete: async (observe) =>
      ({
        check: async ({ requestedValue }) => {
          checks.push(requestedValue);
          observe(http);
          clock += 200;
          return {
            creditsUsedMilli: 0,
            outcome: "answered",
            retryAfterMs:
              "autocompleteRetryAfterMs" in overrides
                ? (overrides.autocompleteRetryAfterMs ?? null)
                : 60_000,
            suggestions: [requestedValue, "PRIVATE_SUGGESTION_SENTINEL"],
          };
        },
      }) satisfies StrategyAutocompletePort,
  };
  return { checks, dependencies, probes, sleeps };
}

test("keeps each case's request checksum stable and credential-free", async () => {
  const probes = await a5StrategyPacingCanaryPlan(
    "strategy_pacing_route_probes",
  );
  const again = await a5StrategyPacingCanaryPlan(
    "strategy_pacing_route_probes",
  );
  assert.equal(probes.requestChecksum, again.requestChecksum);
  assert.ok("probes" in probes);
  assert.equal(probes.probes.length, 3);
  assert.equal(probes.estimatedMaximumMilliCredits, 90);
  const autocomplete = await a5StrategyPacingCanaryPlan(
    "strategy_pacing_region_autocomplete",
  );
  assert.notEqual(autocomplete.requestChecksum, probes.requestChecksum);
  assert.equal(autocomplete.estimatedMaximumMilliCredits, 0);
  // The executed packets stay reproducible; each recheck is its own packet.
  assert.equal(
    probes.requestChecksum,
    "f0573f1067c36f07c74334810674cfd2cae3bb06992e883707eb5d16b53b522a",
  );
  assert.equal(
    autocomplete.requestChecksum,
    "8b7aa9ff3be4bed277e9617e44b826880c0860d7df4fdc0e023def3526982b79",
  );
  const probesRecheck = await a5StrategyPacingCanaryPlan(
    "strategy_pacing_route_probes_recheck",
  );
  const autocompleteRecheck = await a5StrategyPacingCanaryPlan(
    "strategy_pacing_region_autocomplete_recheck",
  );
  assert.notEqual(probesRecheck.requestChecksum, probes.requestChecksum);
  assert.notEqual(
    autocompleteRecheck.requestChecksum,
    autocomplete.requestChecksum,
  );
});

test("makes no request without the exact authorization", async () => {
  const { dependencies, probes } = harness();
  const report = await executeA5StrategyPacingCanary(
    {
      caseId: "strategy_pacing_route_probes",
      authorizedRequestChecksum: "b".repeat(64),
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    dependencies,
  );
  assert.equal(report.outcome, "authorization_mismatch");
  assert.equal(probes.length, 0);
});

test("protects the credit reserve before any probe", async () => {
  const { dependencies, probes } = harness({ credits: 150 });
  const plan = await a5StrategyPacingCanaryPlan("strategy_pacing_route_probes");
  const report = await executeA5StrategyPacingCanary(
    {
      caseId: plan.caseId,
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    dependencies,
  );
  assert.equal(report.outcome, "reserve_protected");
  assert.equal(probes.length, 0);
});

test("probes the three routes back to back and records pacing without identifiers", async () => {
  const { dependencies, probes, sleeps } = harness();
  const plan = await a5StrategyPacingCanaryPlan("strategy_pacing_route_probes");
  const report = await executeA5StrategyPacingCanary(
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
  assert.deepEqual(sleeps, []);
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("PRIVATE"), false);
  assert.match(serialized, /"rateLimitReset":60/u);
  assert.match(serialized, /"gapAfterPreviousMs":0/u);
});

test("waits out reported autocomplete cooldowns and rechecks once inside the last one", async () => {
  const { checks, dependencies, sleeps } = harness();
  const plan = await a5StrategyPacingCanaryPlan(
    "strategy_pacing_region_autocomplete",
  );
  const report = await executeA5StrategyPacingCanary(
    {
      caseId: plan.caseId,
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sha,
      sourceSha: sha,
    },
    dependencies,
  );
  assert.equal(report.outcome, "operator_review_required");
  assert.ok("response" in report);
  assert.deepEqual(report.response, {
    outcome: "complete",
    checkedCount: 3,
    remainingCount: 0,
    retryAfterSeconds: null,
  });
  assert.deepEqual(sleeps, [60_500, 60_500]);
  // Three checks inside the action, then one recheck inside the cooldown.
  assert.equal(checks.length, 4);
  assert.equal(JSON.stringify(report).includes("PRIVATE"), false);
  assert.equal(JSON.stringify(report).includes("New Jersey"), false);
});
