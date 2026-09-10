import { createHash } from "node:crypto";

import type {
  CandidateScorer,
  CandidateScoringPrompt,
} from "@provena/application";
import { sourcingEvaluationModelOutputJsonSchema } from "@provena/contracts";
import {
  buildSourcingEvaluationInput,
  canonicalStrategyJson,
  evaluateSourcingAssessment,
  type SourcingProfessionalSnapshotForEvaluation,
  type StrategyCriteriaV1,
} from "@provena/domain";

const checksum = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const unavailable = (sourceFieldId: string) => ({
  availability: "not_entitled" as const,
  sourceFieldId,
  truncation: null,
  value: null,
});
const syntheticSnapshot: SourcingProfessionalSnapshotForEvaluation = {
  schemaVersion: 1,
  headline: {
    availability: "present",
    sourceFieldId: "basic_profile.headline",
    truncation: null,
    value: "Platform Engineer",
  },
  profileSummary: unavailable("basic_profile.profile_summary"),
  skills: unavailable("basic_profile.skills"),
  honors: unavailable("basic_profile.honors"),
  certifications: unavailable("basic_profile.certifications"),
  location: {
    raw: unavailable("basic_profile.location_raw"),
    city: unavailable("basic_profile.location_city"),
    region: unavailable("basic_profile.location_region"),
    country: unavailable("basic_profile.location_country"),
  },
  currentEmployment: [],
  pastEmployment: [],
  education: [],
};
const criteria: StrategyCriteriaV1 = {
  schemaVersion: 1,
  items: [
    {
      id: "platform_title",
      label: "Platform title",
      description:
        "A Platform Engineer title is present in the professional headline.",
      effect: "positive",
      magnitude: 1,
      weightLabel: "low",
      ordinal: 0,
      hardConstraintFilterIds: [],
    },
    {
      id: "systems_delivery",
      label: "Systems delivery",
      description:
        "Has delivered distributed systems, supported by a professional summary or employment description.",
      effect: "positive",
      magnitude: 1,
      weightLabel: "low",
      ordinal: 1,
      hardConstraintFilterIds: [],
    },
  ],
};

/** Read the immutable source prompt; never activates a stored prompt or reads product data. */
export function a5ScoringCanaryPlan(scoringMigration: string) {
  const templates = [
    ...scoringMigration.matchAll(
      /\$prompt\$(.*?)\$prompt\$::text as prompt_template/gsu,
    ),
  ];
  const template = templates[0]?.[1];
  if (
    templates.length !== 1 ||
    !template ||
    template !== template.trim().normalize("NFC")
  )
    throw new Error("Reviewed scoring prompt unavailable.");
  const prompt: CandidateScoringPrompt = {
    id: "a5080000-0000-4000-8000-000000000001",
    model: "gpt-5.6-terra",
    schemaVersion: 1,
    outputSchema: sourcingEvaluationModelOutputJsonSchema,
    schemaHash: checksum(
      canonicalStrategyJson(sourcingEvaluationModelOutputJsonSchema),
    ),
    template,
  };
  const built = buildSourcingEvaluationInput(syntheticSnapshot, criteria, {
    promptUtf8ByteCount: Buffer.byteLength(template),
    manifestUtf8ByteCount: 4096,
  });
  if (!built.ok) throw new Error("Synthetic scoring input unavailable.");
  const request = {
    completeEnvelopeUtf8ByteCount: built.value.completeEnvelopeUtf8ByteCount,
    inputCanonicalJson: built.value.canonicalJson,
    prompt,
  };
  return Object.freeze({
    caseId: "synthetic_sparse_scoring" as const,
    maximumCalls: 1,
    maximumInputTokens: 64000,
    maximumOutputTokens: 4000,
    maximumMilliUsd: 176,
    inputUsdPerMillion: 2,
    outputUsdPerMillion: 12,
    costPolicyId: "openai-gpt-5.6-terra-2026-09-09-v1",
    promptTemplateChecksum: checksum(template),
    requestChecksum: checksum(canonicalStrategyJson(request)),
    request,
    input: built.value.input,
    sourcePiiReachesScorer: false,
  });
}

export async function executeA5ScoringCanary(
  plan: ReturnType<typeof a5ScoringCanaryPlan>,
  command: Readonly<{
    sourceSha: string;
    expectedSourceSha: string;
    authorizedRequestChecksum: string;
  }>,
  dependencies: Readonly<{
    claim: (input: {
      caseId: string;
      requestChecksum: string;
      sourceSha: string;
    }) => Promise<boolean>;
    createScorer: () => Promise<CandidateScorer>;
    now: () => number;
  }>,
) {
  const base = {
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    model: plan.request.prompt.model,
    promptId: plan.request.prompt.id,
    promptSchemaHash: plan.request.prompt.schemaHash,
    promptTemplateChecksum: plan.promptTemplateChecksum,
    costPolicyId: plan.costPolicyId,
    maximumMilliUsd: plan.maximumMilliUsd,
    sourcePiiReachesScorer: false,
    observedAt: new Date(dependencies.now()).toISOString(),
  };
  if (
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.sourceSha !== command.expectedSourceSha ||
    command.authorizedRequestChecksum !== plan.requestChecksum
  )
    return { ...base, calls: 0, outcome: "authorization_mismatch" as const };
  if (
    !(await dependencies.claim({
      caseId: plan.caseId,
      requestChecksum: plan.requestChecksum,
      sourceSha: command.sourceSha,
    }))
  )
    return { ...base, calls: 0, outcome: "attempt_already_retained" as const };
  let scorer: CandidateScorer;
  try {
    scorer = await dependencies.createScorer();
  } catch {
    return {
      ...base,
      calls: 0,
      outcome: "configuration_unavailable_keep_journal" as const,
    };
  }
  try {
    const result = await scorer.score(plan.request);
    const measured =
      result.usageMeasurementStatus === "measured" &&
      Number.isSafeInteger(result.inputTokenCount) &&
      Number.isSafeInteger(result.outputTokenCount) &&
      result.inputTokenCount !== null &&
      result.outputTokenCount !== null &&
      result.inputTokenCount >= 0 &&
      result.outputTokenCount >= 0;
    const actualMicroUsd = measured
      ? result.inputTokenCount! * 2 + result.outputTokenCount! * 12
      : null;
    const usageWithinBound =
      measured &&
      result.inputTokenCount! <= plan.maximumInputTokens &&
      result.outputTokenCount! <= plan.maximumOutputTokens &&
      actualMicroUsd! <= plan.maximumMilliUsd * 1000;
    const evaluation =
      result.outcome === "succeeded"
        ? evaluateSourcingAssessment(plan.input, result.output)
        : null;
    const sparseAccepted =
      evaluation?.ok === true &&
      evaluation.value.limitedEvidence &&
      evaluation.value.assessments.find(
        (item) => item.criterionId === "systems_delivery",
      )?.outcome === "unknown";
    return {
      ...base,
      calls: result.dispatched ? 1 : 0,
      usageMeasurementStatus: measured ? "measured" : "unknown",
      inputTokenCount: measured ? result.inputTokenCount : null,
      outputTokenCount: measured ? result.outputTokenCount : null,
      actualMicroUsd,
      actualMilliUsd:
        actualMicroUsd === null ? null : Math.ceil(actualMicroUsd / 1000),
      providerResponseIdPresent: result.providerResponseId !== null,
      providerOutcome: result.outcome,
      schemaAndGroundingAccepted: evaluation?.ok === true,
      sparseEvidenceAccepted: sparseAccepted,
      usageWithinBound,
      aggregate:
        evaluation?.ok === true
          ? {
              score: evaluation.value.score,
              tier: evaluation.value.tier,
              evidenceCoverage: evaluation.value.evidenceCoverage,
              limitedEvidence: evaluation.value.limitedEvidence,
            }
          : null,
      outcome:
        sparseAccepted && usageWithinBound
          ? ("operator_quality_review_required" as const)
          : ("acceptance_blocked" as const),
    };
  } catch {
    return {
      ...base,
      calls: null,
      outcome: "dispatch_unknown_keep_journal" as const,
    };
  }
}
