import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type {
  CandidateScoringOutcome,
  CandidateScoringRequest,
} from "@provena/application";
import {
  a5ScoringCanaryPlan,
  executeA5ScoringCanary,
} from "./a5-scoring-canary-core.ts";

const migration = readFileSync(
  new URL(
    "../../supabase/migrations/20260909010000_activate_candidate_scoring.sql",
    import.meta.url,
  ),
  "utf8",
);
const plan = a5ScoringCanaryPlan(migration);
const command = {
  sourceSha: "a".repeat(40),
  expectedSourceSha: "a".repeat(40),
  authorizedRequestChecksum: plan.requestChecksum,
};
const known = {
  fieldId: "basic_profile.headline",
  valueJson: '"Platform Engineer"',
};
const unknown = { fieldId: "basic_profile.profile_summary", valueJson: null };
const accepted: CandidateScoringOutcome = {
  outcome: "succeeded",
  dispatched: true,
  inputTokenCount: 1000,
  outputTokenCount: 500,
  usageMeasurementStatus: "measured",
  providerResponseId: "PRIVATE_RESPONSE_SENTINEL",
  output: {
    schemaVersion: 1,
    assessments: [
      {
        criterionId: "platform_title",
        effect: "positive",
        magnitude: 1,
        fulfillment: 1,
        severity: 0,
        outcome: "matched",
        explanation: "The headline states Platform Engineer.",
        evidence: [known],
      },
      {
        criterionId: "systems_delivery",
        effect: "positive",
        magnitude: 1,
        fulfillment: 0,
        severity: 0,
        outcome: "unknown",
        explanation: "The professional summary is withheld.",
        evidence: [unknown],
      },
    ],
    reason: {
      criterionIds: ["platform_title", "systems_delivery"],
      evidence: [known, unknown],
      text: "Platform Engineer appears in the headline; limited evidence for systems delivery requires manual review.",
    },
  },
};
function harness(outcome = accepted, throws = false) {
  let claimed = false;
  let selections = 0;
  const requests: CandidateScoringRequest[] = [];
  return {
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    now: () => 0,
    createScorer: async () => {
      selections += 1;
      return {
        configured: true,
        provider: "openai" as const,
        score: async (request: CandidateScoringRequest) => {
          requests.push(request);
          if (throws) throw new Error("PRIVATE_RAW_SENTINEL");
          return outcome;
        },
      };
    },
    requests,
    selections: () => selections,
  };
}
test("previews the immutable production prompt and bounded synthetic sparse envelope", () => {
  assert.equal(plan.maximumMilliUsd, (64000 * 2 + 4000 * 12) / 1000);
  assert.equal(plan.request.prompt.id, "a5080000-0000-4000-8000-000000000001");
  assert.equal(plan.request.prompt.model, "gpt-5.6-terra");
  assert.ok(plan.request.completeEnvelopeUtf8ByteCount <= 64000);
  assert.ok(
    plan.input.professionalEvidence.some(
      (field) => field.availability === "not_entitled",
    ),
  );
  assert.doesNotMatch(
    plan.request.inputCanonicalJson,
    /linkedin|email|phone|first_name|last_name/iu,
  );
});
test("checks exact authorization before claiming or selecting any credential", async () => {
  const dependency = harness();
  assert.equal(
    (
      await executeA5ScoringCanary(
        plan,
        { ...command, authorizedRequestChecksum: "b".repeat(64) },
        dependency,
      )
    ).outcome,
    "authorization_mismatch",
  );
  assert.equal(dependency.selections(), 0);
});
test("executes once, checks real grounding and records aggregate sparse evidence and actual cost", async () => {
  const dependency = harness();
  const report = await executeA5ScoringCanary(plan, command, dependency);
  assert.equal(report.outcome, "operator_quality_review_required");
  assert.equal("actualMicroUsd" in report && report.actualMicroUsd, 8000);
  assert.deepEqual("aggregate" in report && report.aggregate, {
    score: "50.0000",
    tier: 2,
    evidenceCoverage: "0.5000",
    limitedEvidence: true,
  });
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_|Platform Engineer/u);
  assert.equal(
    (await executeA5ScoringCanary(plan, command, dependency)).outcome,
    "attempt_already_retained",
  );
  assert.equal(dependency.requests.length, 1);
});
test("missing usage retains unknown cost and blocks acceptance", async () => {
  const report = await executeA5ScoringCanary(
    plan,
    command,
    harness({
      ...accepted,
      inputTokenCount: null,
      outputTokenCount: null,
      usageMeasurementStatus: "unknown",
    }),
  );
  assert.equal(report.outcome, "acceptance_blocked");
  assert.equal("actualMicroUsd" in report && report.actualMicroUsd, null);
});
test("unmeasured dispatch cannot retry and emits no raw provider error", async () => {
  const dependency = harness(accepted, true);
  const report = await executeA5ScoringCanary(plan, command, dependency);
  assert.equal(report.outcome, "dispatch_unknown_keep_journal");
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_/u);
  assert.equal(
    (await executeA5ScoringCanary(plan, command, dependency)).outcome,
    "attempt_already_retained",
  );
});
test("an invented grounded claim and usage above the reviewed ceiling block acceptance", async () => {
  if (accepted.outcome !== "succeeded") throw new Error("fixture invalid");
  const report = await executeA5ScoringCanary(
    plan,
    command,
    harness({
      ...accepted,
      inputTokenCount: 64001,
      output: {
        ...accepted.output,
        reason: {
          ...accepted.output.reason,
          text: "PRIVATE_RAW_SENTINEL founded an invented company.",
        },
      },
    }),
  );
  assert.equal(report.outcome, "acceptance_blocked");
  assert.equal("usageWithinBound" in report && report.usageWithinBound, false);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_/u);
});
