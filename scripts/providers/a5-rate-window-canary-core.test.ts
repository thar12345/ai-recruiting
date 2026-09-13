import assert from "node:assert/strict";
import test from "node:test";

import type {
  ProfessionalSearchOutcome,
  ProfessionalSearchPort,
} from "@provena/application";

import {
  a5RateWindowCanaryPlan,
  executeA5RateWindowCanary,
  type A5RateWindowCanaryDependencies,
} from "./a5-rate-window-canary-core.ts";
import type { ObservedHttp } from "./a5-strategy-pacing-canary-core.ts";

const sourceSha = "a".repeat(40);
const caseId = "sourcing_search_rate_window" as const;

function http(remaining: number | null, status = 200): ObservedHttp {
  return {
    status,
    rateLimitLimit: 30,
    rateLimitRemaining: remaining,
    rateLimitReset: 60,
    retryAfter: null,
  };
}

function accepted(
  retryAfterMs: number | null,
  remaining: number | null,
): ProfessionalSearchOutcome {
  return {
    outcome: "accepted",
    dispatched: true,
    metadata: {
      creditsUsedMilli: 30,
      privateRequestId: "private-request-id",
      rateRemaining: remaining,
      retryAfterMs,
    },
    value: {
      profiles: [{ crustdata_person_id: 42, basic_profile: { name: "X" } }],
      totalCount: 1_234,
      nextCursor: "private-cursor",
      cursorState: "more_available",
      responseBytes: 128,
      responseChecksum: "b".repeat(64),
    },
  };
}

type Answer = Readonly<{
  http: ObservedHttp;
  outcome: ProfessionalSearchOutcome;
}>;

function harness(
  answers: readonly Answer[],
  options: Readonly<{
    credits?: readonly (number | null)[];
    claimed?: boolean;
  }> = {},
) {
  const credits = options.credits ?? [320, 319.94];
  let clock = Date.parse("2026-09-12T21:00:00.000Z");
  const counts = { accountReads: 0, searchFactories: 0, searches: 0 };
  const dependencies: A5RateWindowCanaryDependencies = {
    now: () => (clock += 100),
    claim: async () => options.claimed ?? true,
    readAccount: async () => ({
      credits: credits[counts.accountReads++] ?? null,
      http: [http(null)],
    }),
    createSearch: async (observe) => {
      counts.searchFactories += 1;
      const port: ProfessionalSearchPort = {
        provider: "crust",
        search: async () => {
          const answer = answers[counts.searches++];
          if (!answer) throw new Error("Unexpected Search.");
          observe(answer.http);
          return answer.outcome;
        },
      };
      return port;
    },
  };
  return { counts, dependencies };
}

const authorized = () => ({
  caseId,
  authorizedRequestChecksum: a5RateWindowCanaryPlan(caseId).requestChecksum,
  expectedSourceSha: sourceSha,
  sourceSha,
});

test("plans two identical one-row Searches within one credit", () => {
  const plan = a5RateWindowCanaryPlan(caseId);
  assert.equal(plan.searches, 2);
  assert.equal(plan.spacing, "back_to_back");
  assert.equal(plan.request.limit, 1);
  assert.equal(plan.estimatedMaximumMilliCredits, 60);
  assert.equal(plan.cumulativeMilliCreditCeiling, 1_000);
  assert.equal(plan.reserveCredits, 200);
  assert.equal(
    plan.requestChecksum,
    a5RateWindowCanaryPlan(caseId).requestChecksum,
  );
});

test("makes no request without the exact authorization or a fresh claim", async () => {
  const mismatch = harness([]);
  const refused = await executeA5RateWindowCanary(
    { ...authorized(), authorizedRequestChecksum: "c".repeat(64) },
    mismatch.dependencies,
  );
  assert.equal(refused.outcome, "authorization_mismatch");
  const retained = harness([], { claimed: false });
  const replay = await executeA5RateWindowCanary(
    authorized(),
    retained.dependencies,
  );
  assert.equal(replay.outcome, "attempt_already_retained");
  for (const f of [mismatch, retained])
    assert.deepEqual(f.counts, {
      accountReads: 0,
      searchFactories: 0,
      searches: 0,
    });
});

test("protects the acceptance reserve before any paid Search", async () => {
  const f = harness([], { credits: [199.99] });
  const report = await executeA5RateWindowCanary(authorized(), f.dependencies);
  assert.equal(report.outcome, "reserve_protected");
  assert.equal(report.accountCreditsBefore, 199.99);
  assert.equal(f.counts.searchFactories, 0);
});

test("records back-to-back Searches without a cooldown and keeps no profile data", async () => {
  const f = harness([
    { http: http(29), outcome: accepted(null, 29) },
    { http: http(28), outcome: accepted(null, 28) },
  ]);
  const report = await executeA5RateWindowCanary(authorized(), f.dependencies);
  assert.equal(report.outcome, "operator_review_required");
  assert.ok("calls" in report);
  assert.equal(report.accountCreditsBefore, 320);
  assert.equal(report.accountCreditsAfter, 319.94);
  assert.equal(report.spentMilli, 60);
  assert.equal(report.backToBackWithoutCooldown, true);
  assert.equal(f.counts.searches, 2);
  assert.doesNotMatch(
    JSON.stringify(report),
    /private-request-id|private-cursor|crustdata_person_id|"X"/u,
  );
});

test("flags an adapter cooldown on an open window and stops after a refusal", async () => {
  const cooldown = harness([
    { http: http(29), outcome: accepted(60_000, 29) },
    { http: http(28), outcome: accepted(null, 28) },
  ]);
  const flagged = await executeA5RateWindowCanary(
    authorized(),
    cooldown.dependencies,
  );
  assert.ok("backToBackWithoutCooldown" in flagged);
  assert.equal(flagged.backToBackWithoutCooldown, false);

  const refused = harness([
    {
      http: http(0, 429),
      outcome: {
        outcome: "failed",
        errorCode: "provider_rate_limited",
        dispatched: true,
        metadata: {
          creditsUsedMilli: null,
          privateRequestId: null,
          rateRemaining: 0,
          retryAfterMs: 60_000,
        },
      },
    },
  ]);
  const stopped = await executeA5RateWindowCanary(
    authorized(),
    refused.dependencies,
  );
  assert.ok("spentMilli" in stopped);
  assert.equal(stopped.backToBackWithoutCooldown, false);
  assert.equal(stopped.spentMilli, 30);
  assert.equal(refused.counts.searches, 1);
});
