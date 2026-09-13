import assert from "node:assert/strict";
import test from "node:test";

import type {
  EmployerFactsOutcome,
  EmployerFactsPort,
} from "@provena/application";
import type { EmployerFactEnrichObservation } from "@provena/contracts";

import {
  a5EmployerFactsPacingCanaryPlan,
  executeA5EmployerFactsPacingCanary,
  type A5EmployerFactsPacingCanaryDependencies,
} from "./a5-employer-facts-pacing-canary-core.ts";
import type { ObservedHttp } from "./a5-strategy-pacing-canary-core.ts";

const sourceSha = "a".repeat(40);
const caseId = "employer_facts_enrich_back_to_back" as const;
const companyIds = [424242, 434343] as const;

const parseEnrich = (input: unknown) => ({
  ok: true,
  value: { fields: ["basic_info"], request: input },
});

function http(remaining: number | null, status = 200): ObservedHttp {
  return {
    status,
    rateLimitLimit: 15,
    rateLimitRemaining: remaining,
    rateLimitReset: 60,
    retryAfter: null,
  };
}

function observation(providerCompanyId: number): EmployerFactEnrichObservation {
  return {
    acquisitionStatus: null,
    companyName: "Synthetic Employer",
    fundingRounds: null,
    headcountGrowth12mBp: null,
    headcountGrowth1mBp: null,
    headcountGrowth3mBp: null,
    headcountGrowth6mBp: null,
    headcountTotal: 42,
    jobOpeningsCount: null,
    jobOpeningsGrowth12mBp: null,
    jobOpeningsGrowth3mBp: null,
    lastFundingRoundType: null,
    lastFundraiseOn: null,
    newsTitles: null,
    providerCompanyId,
  };
}

type Answer = Readonly<{
  http: ObservedHttp;
  outcome: (
    providerCompanyId: number,
  ) => EmployerFactsOutcome<EmployerFactEnrichObservation>;
}>;

function accepted(retryAfterMs: number | null): Answer["outcome"] {
  return (providerCompanyId) => ({
    outcome: "accepted",
    dispatched: true,
    metadata: {
      creditsUsedMilli: 2000,
      privateRequestId: "private-request-id",
      rateRemaining: 14,
      retryAfterMs,
    },
    value: {
      observations: [observation(providerCompanyId)],
      responseBytes: 128,
      responseChecksum: "b".repeat(64),
    },
  });
}

function harness(
  answers: readonly Answer[],
  options: Readonly<{
    credits?: readonly (number | null)[];
    claimed?: boolean;
  }> = {},
) {
  const credits = options.credits ?? [233.5, 229.5];
  let clock = Date.parse("2026-09-13T01:00:00.000Z");
  const counts = { accountReads: 0, enrichCalls: 0, factories: 0 };
  const dependencies: A5EmployerFactsPacingCanaryDependencies = {
    now: () => (clock += 100),
    claim: async () => options.claimed ?? true,
    readAccount: async () => ({
      credits: credits[counts.accountReads++] ?? null,
      http: [http(null)],
    }),
    createEmployerFacts: async (observe) => {
      counts.factories += 1;
      const port: EmployerFactsPort = {
        provider: "crust",
        searchCompanies: async () => {
          throw new Error("Unexpected Company Search.");
        },
        enrichCompany: async (request) => {
          const answer = answers[counts.enrichCalls++];
          if (!answer) throw new Error("Unexpected Company Enrich.");
          observe(answer.http);
          return answer.outcome(request.providerCompanyId);
        },
      };
      return port;
    },
  };
  return { counts, dependencies };
}

const authorized = () => ({
  caseId,
  providerCompanyIds: companyIds,
  authorizedRequestChecksum:
    a5EmployerFactsPacingCanaryPlan(caseId, companyIds, parseEnrich)
      ?.requestChecksum ?? "",
  expectedSourceSha: sourceSha,
  sourceSha,
});

test("plans exactly two distinct Company Enrich requests within five credits", () => {
  const plan = a5EmployerFactsPacingCanaryPlan(caseId, companyIds, parseEnrich);
  assert.ok(plan);
  assert.equal(plan.calls, 2);
  assert.equal(plan.spacing, "back_to_back");
  assert.equal(plan.estimatedMaximumMilliCredits, 4000);
  assert.equal(plan.cumulativeMilliCreditCeiling, 5000);
  assert.equal(plan.reserveCredits, 200);
  assert.equal(a5EmployerFactsPacingCanaryPlan(caseId, [1], parseEnrich), null);
  assert.equal(
    a5EmployerFactsPacingCanaryPlan(caseId, [7, 7], parseEnrich),
    null,
  );
  assert.equal(
    a5EmployerFactsPacingCanaryPlan(caseId, companyIds, () => ({ ok: false })),
    null,
  );
});

test("makes no request without the exact authorization or a fresh claim", async () => {
  const mismatch = harness([]);
  const refused = await executeA5EmployerFactsPacingCanary(
    { ...authorized(), authorizedRequestChecksum: "c".repeat(64) },
    parseEnrich,
    mismatch.dependencies,
  );
  assert.equal(refused.outcome, "authorization_mismatch");
  const retained = harness([], { claimed: false });
  const replay = await executeA5EmployerFactsPacingCanary(
    authorized(),
    parseEnrich,
    retained.dependencies,
  );
  assert.equal(replay.outcome, "attempt_already_retained");
  for (const f of [mismatch, retained])
    assert.deepEqual(f.counts, {
      accountReads: 0,
      enrichCalls: 0,
      factories: 0,
    });
});

test("protects the acceptance reserve before any paid call", async () => {
  const f = harness([], { credits: [203.99] });
  const report = await executeA5EmployerFactsPacingCanary(
    authorized(),
    parseEnrich,
    f.dependencies,
  );
  assert.equal(report.outcome, "reserve_protected");
  assert.equal(f.counts.factories, 0);
});

test("records two back-to-back calls without a cooldown and keeps no company data", async () => {
  const f = harness([
    { http: http(14), outcome: accepted(null) },
    { http: http(13), outcome: accepted(null) },
  ]);
  const report = await executeA5EmployerFactsPacingCanary(
    authorized(),
    parseEnrich,
    f.dependencies,
  );
  assert.equal(report.outcome, "operator_review_required");
  assert.ok("calls" in report);
  assert.equal(report.spentMilli, 4000);
  assert.equal(report.backToBackWithoutCooldown, true);
  assert.equal(report.resolvesWithoutDeferral, true);
  assert.equal(report.nextAdmissionWaitMs, 4000);
  assert.equal(f.counts.enrichCalls, 2);
  assert.doesNotMatch(
    JSON.stringify(report),
    /private-request-id|Synthetic Employer|424242|434343/u,
  );
});

test("flags a reported cooldown and stops after a refused call", async () => {
  const cooldown = harness([
    { http: http(14), outcome: accepted(60_000) },
    { http: http(13), outcome: accepted(null) },
  ]);
  const flagged = await executeA5EmployerFactsPacingCanary(
    authorized(),
    parseEnrich,
    cooldown.dependencies,
  );
  assert.ok("backToBackWithoutCooldown" in flagged);
  assert.equal(flagged.backToBackWithoutCooldown, false);
  assert.equal(flagged.nextAdmissionWaitMs, 60_000);
  assert.equal(flagged.resolvesWithoutDeferral, false);

  const refused = harness([
    {
      http: http(0, 429),
      outcome: () => ({
        outcome: "failed",
        errorCode: "provider_rate_limited",
        dispatched: true,
        metadata: {
          creditsUsedMilli: null,
          privateRequestId: null,
          rateRemaining: 0,
          retryAfterMs: 60_000,
        },
      }),
    },
  ]);
  const stopped = await executeA5EmployerFactsPacingCanary(
    authorized(),
    parseEnrich,
    refused.dependencies,
  );
  assert.ok("spentMilli" in stopped);
  assert.equal(stopped.backToBackWithoutCooldown, false);
  assert.equal(refused.counts.enrichCalls, 1);
});
