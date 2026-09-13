import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import type {
  CandidateScoringOutcome,
  CandidateScoringRequest,
} from "@provena/application";
import {
  a5ScoringCanaryPlan,
  a5ScoringV3CanaryPlan,
  a5ScoringV4CanaryPlan,
  a5ScoringV5CanaryPlan,
  executeA5ScoringCanary,
  executeA5ScoringV3Canary,
  executeA5ScoringV4Canary,
  executeA5ScoringV5Canary,
} from "./a5-scoring-canary-core.ts";

const migrationText = (name: string) =>
  readFileSync(
    new URL(`../../supabase/migrations/${name}`, import.meta.url),
    "utf8",
  );
const promptV2Migration = migrationText(
  "20260910201641_ground_candidate_scoring_evidence.sql",
);
const promptV3Migration = migrationText(
  "20260911151000_candidate_scoring_policy_v2.sql",
);
const v3Plan = a5ScoringV3CanaryPlan(
  "scorer_v3_engineer",
  promptV2Migration,
  promptV3Migration,
);

test("rebuilds inactive prompt v3 exactly and pins each criterion's evidence scope", () => {
  assert.equal(
    v3Plan.promptTemplateChecksum,
    "8cb2a4591f4de92785471e6008d28a121ee38440c3111903d6e463fb7f2d465e",
  );
  assert.equal(
    v3Plan.request.prompt.id,
    "a5080000-0000-4000-8000-000000000003",
  );
  assert.deepEqual(
    v3Plan.input.criteria.map((item) => [item.id, item.resolvableOnThisScope]),
    [
      ["nyc_area_or_relocation_fit", true],
      ["senior_software_engineer_title", true],
      ["current_role_tenure", true],
      ["production_software_ownership", false],
      ["distributed_systems_depth", false],
      ["founder_or_executive_title", true],
    ],
  );
  assert.ok(
    v3Plan.input.professionalEvidence.some(
      (field) =>
        field.fieldId === "basic_profile.derived_current_tenure_months",
    ),
  );
  assert.ok(v3Plan.request.completeEnvelopeUtf8ByteCount <= 64000);
  assert.doesNotMatch(
    v3Plan.request.inputCanonicalJson,
    /linkedin|Synthetic Profile|photo|email/iu,
  );
  assert.throws(
    () =>
      a5ScoringV3CanaryPlan(
        "scorer_v3_thin",
        promptV2Migration.replace("limited evidence", "sparse evidence"),
        promptV3Migration,
      ),
    /prompt unavailable/u,
  );
});

function v3Reference(fieldId: string) {
  const field = v3Plan.input.professionalEvidence.find(
    (item) => item.fieldId === fieldId,
  );
  if (field === undefined)
    throw new Error(`Missing synthetic field ${fieldId}`);
  return { fieldId, valueJson: field.valueJson };
}

function v3Output(prose: "matched" | "unknown") {
  const summary = v3Reference("basic_profile.profile_summary");
  const title = v3Reference("employment.current.0.title");
  const assessment = (
    criterionId: string,
    outcome: "matched" | "missed" | "unknown",
    evidence: readonly { fieldId: string; valueJson: string | null }[],
    effect: "positive" | "penalty" = "positive",
  ) => {
    const criterion = v3Plan.input.criteria.find(
      (item) => item.id === criterionId,
    );
    if (criterion === undefined) throw new Error("fixture invalid");
    return {
      criterionId,
      effect,
      magnitude: criterion.magnitude,
      fulfillment: outcome === "matched" && effect === "positive" ? 1 : 0,
      severity: 0,
      outcome,
      explanation: "Synthetic structured evidence.",
      evidence,
    };
  };
  return {
    schemaVersion: 1 as const,
    assessments: [
      assessment("nyc_area_or_relocation_fit", "matched", [
        v3Reference("basic_profile.location_city"),
      ]),
      assessment("senior_software_engineer_title", "matched", [title]),
      assessment("current_role_tenure", "matched", [
        v3Reference("employment.current.0.start_date"),
      ]),
      assessment("production_software_ownership", prose, [
        prose === "matched" ? title : summary,
      ]),
      assessment("distributed_systems_depth", "unknown", [summary]),
      assessment("founder_or_executive_title", "missed", [title], "penalty"),
    ],
    reason: {
      criterionIds: ["distributed_systems_depth"],
      evidence: [summary],
      text: "Distributed systems depth has insufficient evidence and requires manual review.",
    },
  };
}

function v3Harness(output: ReturnType<typeof v3Output>) {
  let claimed = false;
  const requests: CandidateScoringRequest[] = [];
  return {
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    now: () => 0,
    createScorer: async () => ({
      configured: true,
      provider: "openai" as const,
      score: async (request: CandidateScoringRequest) => {
        requests.push(request);
        return {
          outcome: "succeeded" as const,
          dispatched: true as const,
          inputTokenCount: 3000,
          outputTokenCount: 900,
          usageMeasurementStatus: "measured" as const,
          providerResponseId: "PRIVATE_RESPONSE_SENTINEL",
          output,
        };
      },
    }),
    requests,
  };
}

const v3Command = {
  sourceSha: "a".repeat(40),
  expectedSourceSha: "a".repeat(40),
  authorizedRequestChecksum: v3Plan.requestChecksum,
};

test("prompt v3 output passes policy v2 with structured fields and unknown prose", async () => {
  const dependency = v3Harness(v3Output("unknown"));
  const report = await executeA5ScoringV3Canary(v3Plan, v3Command, dependency);
  assert.equal(report.outcome, "operator_quality_review_required");
  assert.equal("policyV2Accepted" in report && report.policyV2Accepted, true);
  assert.equal(
    "unresolvableUnknown" in report && report.unresolvableUnknown,
    true,
  );
  assert.equal(
    "structuredFieldsUsed" in report && report.structuredFieldsUsed,
    true,
  );
  assert.doesNotMatch(
    JSON.stringify(report),
    /PRIVATE_|New York|Senior Software/u,
  );
  assert.equal(
    (await executeA5ScoringV3Canary(v3Plan, v3Command, dependency)).outcome,
    "attempt_already_retained",
  );
  assert.equal(dependency.requests.length, 1);
});

test("a resolved prose criterion fails policy v2 and blocks acceptance", async () => {
  const report = await executeA5ScoringV3Canary(
    v3Plan,
    v3Command,
    v3Harness(v3Output("matched")),
  );
  assert.equal(report.outcome, "acceptance_blocked");
  assert.equal("policyV2Accepted" in report && report.policyV2Accepted, false);
  assert.equal(
    "unresolvableUnknown" in report && report.unresolvableUnknown,
    false,
  );
});

const promptV4Migration = migrationText(
  "20260911170000_candidate_evidence_classifier_v2.sql",
);
const v4RemotePlan = a5ScoringV4CanaryPlan(
  "scorer_v4_remote_engineer",
  promptV2Migration,
  promptV3Migration,
  promptV4Migration,
);

test("rebuilds inactive prompt v4 and pins classifier v2 relocation kinds", () => {
  assert.equal(
    v4RemotePlan.promptTemplateChecksum,
    "1acb6335e7f703f0a8bcb057b6765b79651aaa04265f719ad62fae8d7e242658",
  );
  assert.equal(
    v4RemotePlan.request.prompt.id,
    "a5080000-0000-4000-8000-000000000004",
  );
  assert.equal(v4RemotePlan.costPolicyId, "openai-gpt-5.6-terra-2026-09-11-v4");
  assert.deepEqual(v4RemotePlan.input.criteria[0]?.evidenceKinds, [
    "location",
    "relocation",
  ]);
  // The executed v3 plans stay pinned to classifier v1.
  assert.deepEqual(v3Plan.input.criteria[0]?.evidenceKinds, ["location"]);
  assert.match(
    v4RemotePlan.request.inputCanonicalJson,
    /Austin, Texas, United States/u,
  );
  assert.throws(
    () =>
      a5ScoringV4CanaryPlan(
        "scorer_v4_nyc_engineer",
        promptV2Migration,
        promptV3Migration,
        promptV4Migration.replace(
          "MUST be unknown, never missed",
          "MUST be unknown, rarely missed",
        ),
      ),
    /prompt unavailable/u,
  );
});

function v4RemoteOutput(relocation: "missed" | "unknown") {
  const field = (fieldId: string) => {
    const item = v4RemotePlan.input.professionalEvidence.find(
      (entry) => entry.fieldId === fieldId,
    );
    if (item === undefined) throw new Error(`Missing ${fieldId}`);
    return { fieldId, valueJson: item.valueJson };
  };
  const base = v3Output("unknown");
  const summary = { fieldId: "basic_profile.profile_summary", valueJson: null };
  return {
    ...base,
    assessments: base.assessments.map((assessment) =>
      assessment.criterionId === "nyc_area_or_relocation_fit"
        ? {
            ...assessment,
            outcome: relocation,
            fulfillment: 0,
            evidence: [
              relocation === "missed"
                ? field("basic_profile.location_city")
                : summary,
            ],
          }
        : assessment,
    ),
  };
}

test("prompt v4 keeps an out-of-boundary relocation criterion unknown", async () => {
  const command = {
    sourceSha: "a".repeat(40),
    expectedSourceSha: "a".repeat(40),
    authorizedRequestChecksum: v4RemotePlan.requestChecksum,
  };
  const accepted = await executeA5ScoringV4Canary(
    v4RemotePlan,
    command,
    v3Harness(v4RemoteOutput("unknown")),
  );
  assert.equal(accepted.outcome, "operator_quality_review_required");
  assert.equal(
    "relocationCriterionOutcome" in accepted &&
      accepted.relocationCriterionOutcome,
    "unknown",
  );
  assert.doesNotMatch(JSON.stringify(accepted), /Austin|PRIVATE_/u);
  const refused = await executeA5ScoringV4Canary(
    v4RemotePlan,
    command,
    v3Harness(v4RemoteOutput("missed")),
  );
  assert.equal(refused.outcome, "acceptance_blocked");
  assert.equal(
    "validationErrorCode" in refused && refused.validationErrorCode,
    "sourcing_scoring_unresolvable_criterion_resolved",
  );
});

/** The one migration that seeds scorer prompt v5 from v4 (A5-21). */
function promptV5MigrationText(): string {
  const directory = new URL("../../supabase/migrations/", import.meta.url);
  const matches = readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => readFileSync(new URL(name, directory), "utf8"))
    .filter(
      (text) =>
        text.includes("||$v5_amendment$") && text.includes("candidate_scoring"),
    );
  assert.equal(matches.length, 1);
  return matches[0]!;
}

function v5Plan(caseId: Parameters<typeof a5ScoringV5CanaryPlan>[0]) {
  return a5ScoringV5CanaryPlan(
    caseId,
    promptV2Migration,
    promptV3Migration,
    promptV4Migration,
    promptV5MigrationText(),
  );
}

function v5Output(
  plan: ReturnType<typeof v5Plan>,
  outcomes: Readonly<Record<string, "matched" | "missed" | "unknown">>,
  citations: Readonly<Record<string, string>>,
) {
  const reference = (fieldId: string) => {
    const field = plan.input.professionalEvidence.find(
      (item) => item.fieldId === fieldId,
    );
    if (field === undefined) throw new Error(`Missing ${fieldId}`);
    return { fieldId, valueJson: field.valueJson };
  };
  const title = reference("employment.current.0.title");
  // Unknown findings cite the absent summary, never a present value.
  const summary = reference("basic_profile.profile_summary");
  return {
    schemaVersion: 1 as const,
    assessments: plan.input.criteria.map((criterion) => {
      const outcome = outcomes[criterion.id] ?? "unknown";
      const matched = outcome === "matched" && criterion.effect === "positive";
      const cited = citations[criterion.id];
      return {
        criterionId: criterion.id,
        effect: criterion.effect,
        magnitude: criterion.magnitude,
        fulfillment: matched ? 1 : 0,
        severity: 0,
        outcome,
        explanation: "Synthetic enriched evidence.",
        evidence: [
          cited !== undefined
            ? reference(cited)
            : outcome === "matched"
              ? title
              : summary,
        ],
      };
    }),
    reason: {
      criterionIds: ["distributed_systems_depth"],
      evidence: [summary],
      text: "Distributed systems depth has insufficient evidence and requires manual review.",
    },
  };
}

test("rebuilds inactive prompt v5 and makes every enriched criterion resolvable", () => {
  const plan = v5Plan("scorer_v5_enriched_engineer");
  assert.equal(
    plan.promptTemplateChecksum,
    "004f0e089f0d8ff89e1f0aed2d0f9c90f2c3dc595cff99b0adbb5b648b675685",
  );
  assert.equal(plan.request.prompt.id, "a5080000-0000-4000-8000-000000000005");
  assert.equal(plan.costPolicyId, "openai-gpt-5.6-terra-2026-09-12-v5");
  assert.ok(plan.input.criteria.every((item) => item.resolvableOnThisScope));
  const github = v5Plan("scorer_v5_thin_github");
  assert.ok(
    github.input.professionalEvidence.some(
      (field) =>
        field.fieldId === "basic_profile.dev_platform" &&
        field.availability === "present",
    ),
  );
  assert.doesNotMatch(
    github.request.inputCanonicalJson,
    /github\.com|https?:/u,
  );
  assert.throws(
    () =>
      a5ScoringV5CanaryPlan(
        "scorer_v5_thin_github",
        promptV2Migration,
        promptV3Migration,
        promptV4Migration,
        promptV5MigrationText().replace("never missed", "rarely missed"),
      ),
    /prompt unavailable/u,
  );
});

test("accepts an unknown relocation finding that cites a present enriched summary", async () => {
  const plan = v5Plan("scorer_v5_enriched_outside_boundary");
  assert.ok(
    plan.input.professionalEvidence.some(
      (field) =>
        field.fieldId === "basic_profile.profile_summary" &&
        field.availability === "present",
    ),
  );
  const output = v5Output(
    plan,
    {
      senior_software_engineer_title: "matched",
      production_software_ownership: "matched",
    },
    { production_software_ownership: "basic_profile.profile_summary" },
  );
  // Run 8's refused shape: unknown findings cite the present summary with a
  // null value, as scorer prompts v3 and v4 instruct.
  const nullSummary = {
    fieldId: "basic_profile.profile_summary",
    valueJson: null,
  };
  const runEightShape = {
    ...output,
    assessments: output.assessments.map((assessment) =>
      assessment.outcome === "unknown"
        ? { ...assessment, evidence: [nullSummary] }
        : assessment,
    ),
    reason: { ...output.reason, evidence: [nullSummary] },
  };
  const report = await executeA5ScoringV5Canary(
    plan,
    {
      sourceSha: "a".repeat(40),
      expectedSourceSha: "a".repeat(40),
      authorizedRequestChecksum: plan.requestChecksum,
    },
    v3Harness(runEightShape),
  );
  assert.equal(
    "validationErrorCode" in report ? report.validationErrorCode : undefined,
    null,
  );
  assert.equal("policyV2Accepted" in report && report.policyV2Accepted, true);
  assert.equal(
    "relocationCriterionOutcome" in report && report.relocationCriterionOutcome,
    "unknown",
  );
});

test("accepts unknown prose findings that cite a present summary silent on them", async () => {
  const plan = v5Plan("scorer_v5_enriched_silent_summary");
  const output = v5Output(
    plan,
    { senior_software_engineer_title: "matched" },
    {},
  );
  const nullSummary = {
    fieldId: "basic_profile.profile_summary",
    valueJson: null,
  };
  const silentSummary = {
    ...output,
    assessments: output.assessments.map((assessment) =>
      assessment.outcome === "unknown"
        ? { ...assessment, evidence: [nullSummary] }
        : assessment,
    ),
    reason: { ...output.reason, evidence: [nullSummary] },
  };
  const report = await executeA5ScoringV5Canary(
    plan,
    {
      sourceSha: "a".repeat(40),
      expectedSourceSha: "a".repeat(40),
      authorizedRequestChecksum: plan.requestChecksum,
    },
    v3Harness(silentSummary),
  );
  assert.equal(
    "validationErrorCode" in report ? report.validationErrorCode : undefined,
    null,
  );
  assert.equal(
    "enrichedEvidenceRule" in report && report.enrichedEvidenceRule,
    true,
  );
  assert.equal(report.outcome, "operator_quality_review_required");
});

test("bounds the Phase 2 near-limit shape within the field cap and request limit", () => {
  const plan = v5Plan("scorer_v5_input_bounds");
  const bytes = (value: string) => Buffer.byteLength(value);
  assert.ok(plan.input.professionalEvidence.length <= 300);
  assert.ok(plan.request.completeEnvelopeUtf8ByteCount <= 64_000);
  assert.ok(plan.request.completeEnvelopeUtf8ByteCount >= 60_000);
  assert.ok(
    bytes(plan.request.prompt.template) +
      bytes(plan.request.inputCanonicalJson) <=
      64_000,
  );
  assert.ok(plan.input.truncation.omittedPastEmploymentOrdinals.length > 0);
  assert.deepEqual(plan.input.truncation.omittedCurrentEmploymentOrdinals, []);
  assert.ok(
    plan.input.professionalEvidence.some(
      (field) => field.fieldId === "employment.current.6.title",
    ),
  );
});

test("prompt v5 accepts GitHub support for hands-on work only and keeps missing GitHub unknown", async () => {
  const command = (plan: ReturnType<typeof v5Plan>) => ({
    sourceSha: "a".repeat(40),
    expectedSourceSha: "a".repeat(40),
    authorizedRequestChecksum: plan.requestChecksum,
  });
  const github = v5Plan("scorer_v5_thin_github");
  const githubAccepted = await executeA5ScoringV5Canary(
    github,
    command(github),
    v3Harness(
      v5Output(
        github,
        {
          senior_software_engineer_title: "matched",
          hands_on_go_distributed_systems: "matched",
        },
        { hands_on_go_distributed_systems: "basic_profile.dev_platform" },
      ),
    ),
  );
  assert.equal(githubAccepted.outcome, "operator_quality_review_required");
  const none = v5Plan("scorer_v5_thin_no_github");
  const missed = await executeA5ScoringV5Canary(
    none,
    command(none),
    v3Harness(
      v5Output(
        none,
        {
          senior_software_engineer_title: "matched",
          hands_on_go_distributed_systems: "missed",
        },
        { hands_on_go_distributed_systems: "basic_profile.dev_platform" },
      ),
    ),
  );
  assert.equal(missed.outcome, "acceptance_blocked");
  assert.equal(
    "enrichedEvidenceRule" in missed && missed.enrichedEvidenceRule,
    false,
  );
});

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
