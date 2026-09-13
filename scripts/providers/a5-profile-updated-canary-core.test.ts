import assert from "node:assert/strict";
import test from "node:test";

import {
  a5ProfileUpdatedCanaryPlan,
  a5ProfileUpdatedDay,
  executeA5ProfileUpdatedCanary,
  summarizeA5ProfileUpdatedAnswer,
  type A5ProfileUpdatedSearchAnswer,
} from "./a5-profile-updated-canary-core.ts";

const observedAt = Date.parse("2026-09-12T12:00:00Z");
const observedDay = Math.floor(observedAt / 86_400_000);

function profile(updatedAt: string, starts: readonly string[]) {
  return {
    basic_profile: { name: "PRIVATE_NAME_SENTINEL" },
    crustdata_person_id: 777,
    experience: {
      employment_details: {
        current: starts.map((start) => ({
          name: "PRIVATE_COMPANY_SENTINEL",
          start_date: start,
        })),
        past: [{ end_date: "2019-05", start_date: "2017-01-01" }],
      },
    },
    metadata: { updated_at: updatedAt },
  };
}

function harness(answers: readonly A5ProfileUpdatedSearchAnswer[]) {
  let claimed = false;
  const requests: unknown[] = [];
  let index = 0;
  return {
    requests,
    dependencies: {
      claim: async () => {
        if (claimed) return false;
        claimed = true;
        return true;
      },
      now: () => observedAt,
      openAccount: async () => ({
        creditsRemaining: 300,
        readBalanceAfter: async () => 299.82,
        search: async (request: unknown) => {
          requests.push(request);
          const answer = answers[index];
          index += 1;
          if (answer === undefined) throw new Error("unexpected call");
          return answer;
        },
      }),
    },
  };
}

function authorized() {
  const plan = a5ProfileUpdatedCanaryPlan();
  return {
    authorizedRequestChecksum: plan.requestChecksum,
    expectedSourceChecksum: "a".repeat(64),
    sourceChecksum: "a".repeat(64),
  };
}

test("the plan pins two three-row Searches ordered by updated_at", () => {
  const plan = a5ProfileUpdatedCanaryPlan();
  assert.equal(plan.maximumCalls, 2);
  assert.equal(plan.maximumMilliCredits, 180);
  assert.deepEqual(
    plan.requests.map((request) => [request.limit, request.sorts[0]]),
    [
      [3, { field: "metadata.updated_at", order: "asc" }],
      [3, { field: "metadata.updated_at", order: "desc" }],
    ],
  );
  assert.equal(
    plan.requestChecksum,
    a5ProfileUpdatedCanaryPlan().requestChecksum,
  );
  assert.match(plan.requestChecksum, /^[0-9a-f]{64}$/u);
});

test("partial and date-time values read as their leading day", () => {
  assert.equal(a5ProfileUpdatedDay("2026-09-10T08:00:00Z"), 20_706);
  assert.equal(
    a5ProfileUpdatedDay("2026-09"),
    a5ProfileUpdatedDay("2026-09-01"),
  );
  assert.equal(a5ProfileUpdatedDay("2026"), a5ProfileUpdatedDay("2026-01-01"));
  assert.equal(a5ProfileUpdatedDay(null), null);
  assert.equal(a5ProfileUpdatedDay("not a date"), null);
});

test("the summary reports dates and counts only", () => {
  const summary = summarizeA5ProfileUpdatedAnswer(
    "asc",
    {
      profiles: [
        profile("2026-09-09T01:00:00", ["2021-03-01"]),
        profile("2026-09-10T01:00:00", ["2026-08-25"]),
      ],
    },
    60,
    observedDay,
  );
  assert.ok(summary !== null);
  assert.equal(summary.billing, "reconciled");
  assert.equal(summary.orderedAsRequested, true);
  assert.equal(summary.updatedAtMinimumDay, "2026-09-09");
  assert.equal(summary.updatedAtMaximumDay, "2026-09-10");
  assert.equal(summary.updatedAtMaximumAgeDays, 3);
  assert.equal(summary.employmentChangeWithin30DaysOfUpdate, 1);
  assert.equal(summary.minimumDaysFromEmploymentChangeToUpdate, 16);
  const serialized = JSON.stringify(summary);
  assert.ok(!serialized.includes("PRIVATE"));
  assert.ok(!serialized.includes("777"));
});

test("a refused authorization or retained journal makes no call", async () => {
  const refused = harness([]);
  const mismatch = await executeA5ProfileUpdatedCanary(
    { ...authorized(), authorizedRequestChecksum: "b".repeat(64) },
    refused.dependencies,
  );
  assert.equal(mismatch.outcome, "authorization_mismatch");
  assert.equal(refused.requests.length, 0);

  const retained = harness([]);
  await retained.dependencies.claim();
  const replay = await executeA5ProfileUpdatedCanary(
    authorized(),
    retained.dependencies,
  );
  assert.equal(replay.outcome, "attempt_already_retained");
  assert.equal(retained.requests.length, 0);
});

test("an account preflight refusal makes no paid call", async () => {
  const run = harness([]);
  const report = await executeA5ProfileUpdatedCanary(authorized(), {
    ...run.dependencies,
    openAccount: async () => {
      throw new Error("below reserve");
    },
  });
  assert.equal(report.outcome, "account_preflight_refused_no_paid_call");
  assert.equal(report.calls, 0);
});

test("old employment beside recent updated_at indicates a refresh time", async () => {
  const run = harness([
    {
      body: {
        profiles: [
          profile("2026-09-01T00:00:00", ["2019-01-01"]),
          profile("2026-09-02T00:00:00", ["2020-06"]),
          profile("2026-09-03T00:00:00", ["2018"]),
        ],
      },
      creditsUsedMilli: 90,
      dispatched: true,
      outcome: "accepted",
    },
    {
      body: {
        profiles: [
          profile("2026-09-11T00:00:00", ["2015-01-01"]),
          profile("2026-09-11T00:00:00", ["2022-02-01"]),
          profile("2026-09-10T00:00:00", ["2021-01-01"]),
        ],
      },
      creditsUsedMilli: 90,
      dispatched: true,
      outcome: "accepted",
    },
  ]);
  const report = await executeA5ProfileUpdatedCanary(
    authorized(),
    run.dependencies,
  );
  assert.equal(report.outcome, "operator_assessment_required");
  assert.equal(report.calls, 2);
  assert.ok("indication" in report);
  assert.equal(report.indication, "provider_refresh_time_indicated");
  assert.equal(report.creditsRemainingAfter, 299.82);
  assert.ok(!JSON.stringify(report).includes("PRIVATE"));
});

test("a failed first Search stops before the second", async () => {
  const run = harness([
    {
      creditsUsedMilli: 0,
      dispatched: true,
      httpStatus: 400,
      outcome: "failed",
    },
  ]);
  const report = await executeA5ProfileUpdatedCanary(
    authorized(),
    run.dependencies,
  );
  assert.equal(report.outcome, "search_did_not_complete");
  assert.equal(run.requests.length, 1);
  assert.ok("httpStatus" in report);
  assert.equal(report.httpStatus, 400);
});

test("an unreconciled bill blocks acceptance", async () => {
  const accepted = (credits: number): A5ProfileUpdatedSearchAnswer => ({
    body: { profiles: [profile("2026-09-10T00:00:00", ["2020-01-01"])] },
    creditsUsedMilli: credits,
    dispatched: true,
    outcome: "accepted",
  });
  const run = harness([accepted(30), accepted(60)]);
  const report = await executeA5ProfileUpdatedCanary(
    authorized(),
    run.dependencies,
  );
  assert.equal(report.outcome, "acceptance_blocked");
});
