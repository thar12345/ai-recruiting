import { createHash } from "node:crypto";

import type {
  CandidateScorer,
  CandidateScoringPrompt,
} from "@provena/application";
import { sourcingEvaluationModelOutputJsonSchema } from "@provena/contracts";
import {
  buildSourcingEvaluationInput,
  buildSourcingEvaluationInputV2,
  canonicalStrategyJson,
  classifyStrategyCriterionEvidence,
  evaluateSourcingAssessment,
  sourcingScoringRequestLimitsStage1,
  sourcingScoringRequestLimitsStage2,
  strategyCriterionEvidenceClassifierVersionV1,
  strategyCriterionEvidenceClassifierVersionV2,
  type StrategyCriterionEvidenceClassifierVersion,
  type SourcingProfessionalSnapshotForEvaluation,
  type StrategyCriteriaV1,
} from "@provena/domain";
import type {
  SourcingDevPlatformEvidenceValue,
  SourcingProfessionalProfileSnapshotV2,
} from "@provena/contracts";
import {
  sourcingEngineerProfileV2Fixture,
  sourcingProfessionalProfileV2Fixtures,
} from "@provena/testkit";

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
    // Retained attempts pinned this checksum before requests carried limits.
    requestChecksum: checksum(canonicalStrategyJson(request)),
    request: { ...request, limits: sourcingScoringRequestLimitsStage1 },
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

export type A5ScoringV3CanaryCase = "scorer_v3_engineer" | "scorer_v3_thin";
export type A5ScoringV4CanaryCase =
  "scorer_v4_nyc_engineer" | "scorer_v4_remote_engineer";
export type A5ScoringV5CanaryCase =
  | "scorer_v5_enriched_engineer"
  | "scorer_v5_enriched_outside_boundary"
  | "scorer_v5_enriched_silent_summary"
  | "scorer_v5_input_bounds"
  | "scorer_v5_thin_github"
  | "scorer_v5_thin_no_github";
/** A String AI-sized Stage-2 measurement: rubric size and retained sample. */
export type A5ScoringStage2MeasureCase =
  `scorer_v5_stage2_measure_${"15c" | "16c"}_s${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;
/** The same String AI-sized request under the reviewed Stage-2 limits. */
export type A5ScoringStage2LimitsCase =
  `scorer_v5_stage2_limits_${"15c" | "16c"}_s${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;
type A5ScoringPolicyV2CanaryCase =
  | A5ScoringV3CanaryCase
  | A5ScoringV4CanaryCase
  | A5ScoringV5CanaryCase
  | A5ScoringStage2MeasureCase
  | A5ScoringStage2LimitsCase;

const promptV2TemplateChecksum =
  "a2a665159924499e5de53b65d9ed5458b30533f41991bb1253e90bfd167142d4";
const promptV3TemplateChecksum =
  "8cb2a4591f4de92785471e6008d28a121ee38440c3111903d6e463fb7f2d465e";
const promptV4TemplateChecksum =
  "1acb6335e7f703f0a8bcb057b6765b79651aaa04265f719ad62fae8d7e242658";
const promptV5TemplateChecksum =
  "004f0e089f0d8ff89e1f0aed2d0f9c90f2c3dc595cff99b0adbb5b648b675685";
const promptOutputSchemaHash =
  "182cb9ac09fa17d416cc932b1264390c72b4110d18f3c9ca97115986162952b7";

function sqlTextConstant(migration: string, name: string): string {
  const matches = [
    ...migration.matchAll(
      new RegExp(`${name} constant text :=\\s*'((?:[^']|'')*)';`, "gu"),
    ),
  ];
  const literal = matches[0]?.[1];
  if (matches.length !== 1 || literal === undefined)
    throw new Error("Reviewed scoring prompt unavailable.");
  return literal.replaceAll("''", "'");
}

/**
 * Rebuild inactive prompt v3 exactly as migration 20260911151000 derives it
 * from the reviewed v2 row, and refuse unless both pinned hashes match.
 */
export function a5ScoringPromptV3Template(
  promptV2Migration: string,
  promptV3Migration: string,
): string {
  const templates = [
    ...promptV2Migration.matchAll(/\$prompt\$(.*?)\$prompt\$/gsu),
  ];
  const previous = templates[0]?.[1];
  const amendments = [
    ...promptV3Migration.matchAll(
      /\|\|\$v3_amendment\$(.*?)\$v3_amendment\$;/gsu,
    ),
  ];
  const amendment = amendments[0]?.[1];
  if (
    templates.length !== 1 ||
    previous === undefined ||
    checksum(previous) !== promptV2TemplateChecksum ||
    amendments.length !== 1 ||
    amendment === undefined
  )
    throw new Error("Reviewed scoring prompt unavailable.");
  const marker = sqlTextConstant(promptV3Migration, "unknown_marker");
  const replacement = sqlTextConstant(promptV3Migration, "unknown_replacement");
  if (previous.split(marker).length !== 2)
    throw new Error("Reviewed scoring prompt unavailable.");
  const template = previous.replace(marker, () => replacement) + amendment;
  if (checksum(template) !== promptV3TemplateChecksum)
    throw new Error("Reviewed scoring prompt unavailable.");
  return template;
}

/**
 * Rebuild inactive prompt v4 exactly as migration 20260911170000 derives it
 * from prompt v3, and refuse unless every pinned hash matches.
 */
export function a5ScoringPromptV4Template(
  promptV2Migration: string,
  promptV3Migration: string,
  promptV4Migration: string,
): string {
  const previous = a5ScoringPromptV3Template(
    promptV2Migration,
    promptV3Migration,
  );
  const amendments = [
    ...promptV4Migration.matchAll(
      /\|\|\$v4_amendment\$(.*?)\$v4_amendment\$;/gsu,
    ),
  ];
  const amendment = amendments[0]?.[1];
  if (amendments.length !== 1 || amendment === undefined)
    throw new Error("Reviewed scoring prompt unavailable.");
  const template = previous + amendment;
  if (checksum(template) !== promptV4TemplateChecksum)
    throw new Error("Reviewed scoring prompt unavailable.");
  return template;
}

/**
 * Rebuild inactive prompt v5 exactly as the A5-21 migration derives it from
 * prompt v4 (`||$v5_amendment$...$v5_amendment$;`), and refuse unless every
 * pinned hash matches.
 */
export function a5ScoringPromptV5Template(
  promptV2Migration: string,
  promptV3Migration: string,
  promptV4Migration: string,
  promptV5Migration: string,
): string {
  const previous = a5ScoringPromptV4Template(
    promptV2Migration,
    promptV3Migration,
    promptV4Migration,
  );
  const amendments = [
    ...promptV5Migration.matchAll(
      /\|\|\$v5_amendment\$(.*?)\$v5_amendment\$;/gsu,
    ),
  ];
  const amendment = amendments[0]?.[1];
  if (amendments.length !== 1 || amendment === undefined)
    throw new Error("Reviewed scoring prompt unavailable.");
  const template = previous + amendment;
  if (checksum(template) !== promptV5TemplateChecksum)
    throw new Error("Reviewed scoring prompt unavailable.");
  return template;
}

/**
 * Six synthetic String AI-style criteria: location, seniority and tenure are
 * resolvable on Search, the two prose criteria are not, and the founder penalty
 * is judged from titles.
 */
const v3Criteria: StrategyCriteriaV1 = {
  schemaVersion: 1,
  items: [
    {
      id: "nyc_area_or_relocation_fit",
      label: "NYC area or relocation fit",
      description:
        "Lives in the New York City metro area or states willingness to relocate there.",
      effect: "positive",
      magnitude: 3,
      weightLabel: "high",
      ordinal: 0,
      hardConstraintFilterIds: [],
    },
    {
      id: "senior_software_engineer_title",
      label: "Senior software engineer title",
      description: "Holds a senior or staff software engineer title.",
      effect: "positive",
      magnitude: 3,
      weightLabel: "high",
      ordinal: 1,
      hardConstraintFilterIds: [],
    },
    {
      id: "current_role_tenure",
      label: "Current role tenure",
      description: "Has stayed at least 18 months at the current employer.",
      effect: "positive",
      magnitude: 1,
      weightLabel: "low",
      ordinal: 2,
      hardConstraintFilterIds: [],
    },
    {
      id: "production_software_ownership",
      label: "Production software ownership",
      description: "Has owned production software end to end.",
      effect: "positive",
      magnitude: 2,
      weightLabel: "medium",
      ordinal: 3,
      hardConstraintFilterIds: [],
    },
    {
      id: "distributed_systems_depth",
      label: "Distributed systems depth",
      description: "Demonstrates depth in distributed systems.",
      effect: "positive",
      magnitude: 2,
      weightLabel: "medium",
      ordinal: 4,
      hardConstraintFilterIds: [],
    },
    {
      id: "founder_or_executive_title",
      label: "Founder or executive title",
      description: "Currently holds a founder, chief or vice president title.",
      effect: "penalty",
      magnitude: 2,
      weightLabel: "medium",
      ordinal: 5,
      hardConstraintFilterIds: [],
    },
  ],
};

/**
 * The v3 criteria plus a hands-on engineering criterion that GitHub evidence
 * may support. On an enriched scope every criterion is resolvable.
 */
const v5Criteria: StrategyCriteriaV1 = {
  schemaVersion: 1,
  items: [
    ...v3Criteria.items,
    {
      id: "hands_on_go_distributed_systems",
      label: "Hands-on Go distributed systems",
      description:
        "Writes Go code hands-on for distributed systems or replicated storage.",
      effect: "positive",
      magnitude: 2,
      weightLabel: "medium",
      ordinal: 6,
      hardConstraintFilterIds: [],
    },
  ],
};

/** Structured-field families the v3 amendment directs the scorer to cite. */
const v3FieldFamilies = Object.freeze({
  prose:
    /^(?:basic_profile\.(?:summary|profile_summary|skills|honors|certifications)|employment\.(?:current|past)\.\d+\.description)$/u,
  devPlatform: /^basic_profile\.dev_platform$/u,
  location: /^basic_profile\.location_(?:raw|city|region|country)$/u,
  seniority:
    /^(?:basic_profile\.normalized_title|employment\.(?:current|past)\.\d+\.(?:title|seniority_level|function_category))$/u,
  tenure:
    /^(?:basic_profile\.derived_(?:current|company)_tenure_months|employment\.(?:current|past)\.\d+\.(?:start_date|end_date|years_at_company_raw))$/u,
});

/** Narrow each employment list to its own scope at runtime instead of casting. */
function evaluationSnapshot(
  snapshot: SourcingProfessionalProfileSnapshotV2,
): SourcingProfessionalSnapshotForEvaluation {
  const { devPlatform, ...rest } = snapshot;
  return {
    ...rest,
    ...(devPlatform === undefined ? {} : { devPlatform }),
    currentEmployment: snapshot.currentEmployment.filter(
      (job): job is typeof job & { scope: "current" } =>
        job.scope === "current",
    ),
    pastEmployment: snapshot.pastEmployment.filter(
      (job): job is typeof job & { scope: "past" } => job.scope === "past",
    ),
  };
}

/**
 * The v3 engineer at a synthetic location outside the New York boundary: the
 * relocation criterion must stay unknown, never missed.
 */
function remoteEngineerSnapshot(): typeof sourcingEngineerProfileV2Fixture {
  const fixture = sourcingEngineerProfileV2Fixture;
  const at = <T extends { value: unknown }>(field: T, value: string) => ({
    ...field,
    value,
  });
  return {
    ...fixture,
    location: {
      raw: at(fixture.location.raw, "Austin, Texas, United States"),
      city: at(fixture.location.city, "Austin"),
      region: at(fixture.location.region, "Texas"),
      country: at(fixture.location.country, "United States"),
    },
  };
}

const syntheticGithub: SourcingDevPlatformEvidenceValue = {
  lastPushedOn: "2026-08-20",
  maximumRepositoryStars: 180,
  platform: "github",
  primaryLanguages: ["Go", "Rust"],
  repositoryCount: 14,
  topRepositories: [
    {
      description: "A Raft-based replicated log for distributed storage.",
      language: "Go",
      stars: 180,
      topics: ["distributed-systems", "raft", "consensus"],
    },
    {
      description: "Load generator for gRPC services.",
      language: "Go",
      stars: 35,
      topics: ["grpc", "benchmark"],
    },
  ],
  totalStars: 230,
};

/**
 * The synthetic engineer as a profile-enrich snapshot. `github` undefined
 * leaves GitHub unrequested; null records a requested but absent profile.
 */
export function a5ScoringEnrichedEngineerSnapshot(
  options: Readonly<{
    currentDescription: string | null;
    github: SourcingDevPlatformEvidenceValue | null | undefined;
    pastDescription: string | null;
    skills: readonly string[] | null;
    summary: string | null;
  }>,
): SourcingProfessionalProfileSnapshotV2 {
  const fixture = sourcingEngineerProfileV2Fixture;
  const absent = (sourceFieldId: string) => ({
    availability: "absent" as const,
    sourceFieldId,
    truncation: null,
    value: null,
  });
  const text = (sourceFieldId: string, value: string | null) =>
    value === null
      ? absent(sourceFieldId)
      : {
          availability: "present" as const,
          sourceFieldId,
          truncation: null,
          value,
        };
  return {
    ...fixture,
    evidenceScope: "profile_enrich",
    profileSummary: text(fixture.profileSummary.sourceFieldId, options.summary),
    skills:
      options.skills === null
        ? absent(fixture.skills.sourceFieldId)
        : {
            availability: "present",
            sourceFieldId: fixture.skills.sourceFieldId,
            truncation: null,
            value: [...options.skills],
          },
    honors: absent(fixture.honors.sourceFieldId),
    currentEmployment: fixture.currentEmployment.map((job) => ({
      ...job,
      description: text(
        job.description.sourceFieldId,
        options.currentDescription,
      ),
    })),
    pastEmployment: fixture.pastEmployment.map((job) => ({
      ...job,
      description: text(job.description.sourceFieldId, options.pastDescription),
    })),
    ...(options.github === undefined
      ? {}
      : {
          devPlatform:
            options.github === null
              ? absent("basic_profile.dev_platform")
              : {
                  availability: "present" as const,
                  sourceFieldId: "basic_profile.dev_platform",
                  truncation: null,
                  value: options.github,
                },
        }),
  };
}

function isEvidenceRecord(
  value: unknown,
): value is Record<string, unknown> & { sourceFieldId: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { sourceFieldId?: unknown }).sourceFieldId === "string"
  );
}

/** A copy of one synthetic role at another ordinal of the same scope. */
function renumberedJob<
  T extends Readonly<{ ordinal: number; scope: "current" | "past" }>,
>(job: T, ordinal: number): T {
  const copy = structuredClone(job);
  for (const value of Object.values(copy)) {
    if (isEvidenceRecord(value))
      value.sourceFieldId = value.sourceFieldId.replace(
        /^employment\.(current|past)\.\d+\./u,
        `employment.$1.${ordinal}.`,
      );
  }
  return { ...copy, ordinal };
}

/**
 * The shape of the Phase 2 item the adapter refused: 7 current and 17 past
 * roles with long enriched descriptions. The domain bound must leave its
 * request within the evidence-field cap and close to the byte limit.
 */
function nearLimitSnapshot(): SourcingProfessionalProfileSnapshotV2 {
  const description =
    "Designed, built and operated a multi-region payments pipeline with idempotent retries, on-call ownership and measured latency budgets. "
      .repeat(14)
      .trim();
  const base = a5ScoringEnrichedEngineerSnapshot({
    currentDescription: description,
    github: syntheticGithub,
    pastDescription: description,
    skills: ["Go", "Kafka", "Distributed Systems", "PostgreSQL"],
    summary: description,
  });
  const current = base.currentEmployment[0];
  const past = base.pastEmployment[0];
  if (current === undefined || past === undefined)
    throw new Error("Synthetic near-limit profile unavailable.");
  return {
    ...base,
    currentEmployment: Array.from({ length: 7 }, (_, ordinal) =>
      renumberedJob(current, ordinal),
    ),
    pastEmployment: Array.from({ length: 17 }, (_, ordinal) =>
      renumberedJob(past, ordinal),
    ),
  };
}

function v5Snapshot(caseId: A5ScoringV5CanaryCase) {
  if (caseId === "scorer_v5_input_bounds") return nearLimitSnapshot();
  const enriched = () =>
    a5ScoringEnrichedEngineerSnapshot({
      currentDescription:
        "Owned the payments ledger service end to end, from design through on-call, running a multi-region distributed event pipeline.",
      github: undefined,
      pastDescription:
        "Built and operated a sharded shipment-tracking store across three data centers.",
      skills: ["Go", "Kafka", "Distributed Systems"],
      summary:
        "Senior engineer who builds distributed payment systems and owns production services end to end.",
    });
  if (caseId === "scorer_v5_enriched_engineer") return enriched();
  if (caseId === "scorer_v5_enriched_silent_summary")
    // Run 8's main refusal shape: a present enriched summary that states
    // nothing about either prose criterion, with no role descriptions.
    return a5ScoringEnrichedEngineerSnapshot({
      currentDescription: null,
      github: undefined,
      pastDescription: null,
      skills: ["Go"],
      summary:
        "Senior engineer who writes clear design documents and interviews candidates.",
    });
  if (caseId === "scorer_v5_enriched_outside_boundary") {
    // The Run 8 refusal shape: an enriched profile outside the location
    // boundary whose present summary says nothing about relocation.
    const base = enriched();
    const remote = remoteEngineerSnapshot();
    return { ...base, location: remote.location };
  }
  return a5ScoringEnrichedEngineerSnapshot({
    currentDescription: null,
    github: caseId === "scorer_v5_thin_github" ? syntheticGithub : null,
    pastDescription: null,
    skills: null,
    summary: null,
  });
}

export function a5ScoringV5CanaryPlan(
  caseId: A5ScoringV5CanaryCase,
  promptV2Migration: string,
  promptV3Migration: string,
  promptV4Migration: string,
  promptV5Migration: string,
) {
  return scoringPolicyV2CanaryPlan({
    caseId,
    classifierVersion: strategyCriterionEvidenceClassifierVersionV2,
    costPolicyId: "openai-gpt-5.6-terra-2026-09-12-v5",
    criteria: v5Criteria,
    evidenceScope: "profile_enrich",
    promptId: "a5080000-0000-4000-8000-000000000005",
    snapshot: v5Snapshot(caseId),
    template: a5ScoringPromptV5Template(
      promptV2Migration,
      promptV3Migration,
      promptV4Migration,
      promptV5Migration,
    ),
  });
}

export function a5ScoringV3CanaryPlan(
  caseId: A5ScoringV3CanaryCase,
  promptV2Migration: string,
  promptV3Migration: string,
) {
  return scoringPolicyV2CanaryPlan({
    caseId,
    // The executed v3 cases pinned classifier v1; their request checksums
    // stay reproducible.
    classifierVersion: strategyCriterionEvidenceClassifierVersionV1,
    costPolicyId: "openai-gpt-5.6-terra-2026-09-11-v3",
    promptId: "a5080000-0000-4000-8000-000000000003",
    snapshot:
      caseId === "scorer_v3_engineer"
        ? sourcingEngineerProfileV2Fixture
        : sourcingProfessionalProfileV2Fixtures.thin,
    template: a5ScoringPromptV3Template(promptV2Migration, promptV3Migration),
  });
}

export function a5ScoringV4CanaryPlan(
  caseId: A5ScoringV4CanaryCase,
  promptV2Migration: string,
  promptV3Migration: string,
  promptV4Migration: string,
) {
  return scoringPolicyV2CanaryPlan({
    caseId,
    classifierVersion: strategyCriterionEvidenceClassifierVersionV2,
    costPolicyId: "openai-gpt-5.6-terra-2026-09-11-v4",
    promptId: "a5080000-0000-4000-8000-000000000004",
    snapshot:
      caseId === "scorer_v4_nyc_engineer"
        ? sourcingEngineerProfileV2Fixture
        : remoteEngineerSnapshot(),
    template: a5ScoringPromptV4Template(
      promptV2Migration,
      promptV3Migration,
      promptV4Migration,
    ),
  });
}

function scoringPolicyV2CanaryPlan(
  options: Readonly<{
    caseId: A5ScoringPolicyV2CanaryCase;
    classifierVersion: StrategyCriterionEvidenceClassifierVersion;
    costPolicyId: string;
    criteria?: StrategyCriteriaV1;
    evidenceScope?: "search" | "profile_enrich";
    promptId: string;
    snapshot: SourcingProfessionalProfileSnapshotV2;
    template: string;
  }>,
) {
  const rubric = options.criteria ?? v3Criteria;
  const { caseId, template } = options;
  const schemaHash = checksum(
    canonicalStrategyJson(sourcingEvaluationModelOutputJsonSchema),
  );
  if (schemaHash !== promptOutputSchemaHash)
    throw new Error("Reviewed scoring schema unavailable.");
  const prompt: CandidateScoringPrompt = {
    id: options.promptId,
    model: "gpt-5.6-terra",
    schemaVersion: 1,
    outputSchema: sourcingEvaluationModelOutputJsonSchema,
    schemaHash,
    template,
  };
  const criterionEvidence = rubric.items.map((item) => {
    const profile = classifyStrategyCriterionEvidence(
      item,
      options.classifierVersion,
    );
    return {
      criterionId: item.id,
      evidenceKinds: profile.evidenceKinds,
      resolvableOnThisScope:
        options.evidenceScope === "profile_enrich"
          ? true
          : profile.resolvableOnSearch,
    };
  });
  const built = buildSourcingEvaluationInputV2(
    evaluationSnapshot(options.snapshot),
    rubric,
    criterionEvidence,
    {
      promptUtf8ByteCount: Buffer.byteLength(template),
      manifestUtf8ByteCount: 4096,
    },
    { asOfDateUtc: "2026-09-11" },
  );
  if (!built.ok)
    throw new Error(
      `Synthetic scoring input unavailable: ${built.error.code}.`,
    );
  const request = {
    completeEnvelopeUtf8ByteCount: built.value.completeEnvelopeUtf8ByteCount,
    inputCanonicalJson: built.value.canonicalJson,
    prompt,
  };
  return Object.freeze({
    caseId,
    maximumCalls: 1,
    maximumInputTokens: 64000,
    maximumOutputTokens: 4000,
    maximumMilliUsd: 176,
    inputUsdPerMillion: 2,
    outputUsdPerMillion: 12,
    costPolicyId: options.costPolicyId,
    classifierVersion: options.classifierVersion,
    scoringPolicyVersion: 2,
    promptTemplateChecksum: checksum(template),
    // Retained attempts pinned this checksum before requests carried limits.
    requestChecksum: checksum(canonicalStrategyJson(request)),
    request: { ...request, limits: sourcingScoringRequestLimitsStage1 },
    input: built.value.input,
    sourcePiiReachesScorer: false,
  });
}

/** Executes one reviewed scorer prompt v3 or v4 case under scoring policy 2. */
export async function executeA5ScoringV3Canary(
  plan: ReturnType<typeof scoringPolicyV2CanaryPlan>,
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
    scoringPolicyVersion: plan.scoringPolicyVersion,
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
    const assessments =
      result.outcome === "succeeded" ? result.output.assessments : [];
    const evaluation =
      result.outcome === "succeeded"
        ? evaluateSourcingAssessment(plan.input, result.output)
        : null;
    // Criterion ids, evidence kinds, closed outcomes and field-family names
    // only; the synthetic evidence values never enter the report.
    const criteria = plan.input.criteria.map((criterion) => {
      const assessment = assessments.find(
        (item) => item.criterionId === criterion.id,
      );
      const fieldIds = assessment?.evidence.map((item) => item.fieldId) ?? [];
      return {
        criterionId: criterion.id,
        evidenceKinds: criterion.evidenceKinds,
        resolvableOnThisScope: criterion.resolvableOnThisScope,
        outcome: assessment?.outcome ?? null,
        citedFieldFamilies: Object.entries(v3FieldFamilies)
          .filter(([, pattern]) => fieldIds.some((id) => pattern.test(id)))
          .map(([family]) => family),
      };
    });
    const cites = (criterionId: string, family: keyof typeof v3FieldFamilies) =>
      criteria
        .find((item) => item.criterionId === criterionId)
        ?.citedFieldFamilies.includes(family) === true;
    const policyV2Accepted =
      evaluation?.ok === true && evaluation.value.scoringPolicyVersion === 2;
    const unresolvableUnknown = criteria
      .filter((item) => !item.resolvableOnThisScope)
      .every((item) => item.outcome === "unknown");
    const outcomeOf = (criterionId: string) =>
      criteria.find((item) => item.criterionId === criterionId)?.outcome ??
      null;
    const proseCriteria = [
      "production_software_ownership",
      "distributed_systems_depth",
    ];
    // Stage-2 rules: enriched prose resolves; GitHub supports only the
    // hands-on criterion; missing GitHub stays unknown and nothing is missed.
    const relocationOutcome =
      criteria.find((item) => item.criterionId === "nyc_area_or_relocation_fit")
        ?.outcome ?? null;
    const enrichedEvidenceRule =
      plan.caseId === "scorer_v5_enriched_silent_summary"
        ? proseCriteria.every((id) => outcomeOf(id) === "unknown")
        : plan.caseId === "scorer_v5_enriched_outside_boundary"
          ? relocationOutcome === "unknown" &&
            proseCriteria.every(
              (id) =>
                outcomeOf(id) !== null &&
                outcomeOf(id) !== "unknown" &&
                cites(id, "prose"),
            )
          : plan.caseId === "scorer_v5_enriched_engineer"
            ? proseCriteria.every(
                (id) =>
                  outcomeOf(id) !== null &&
                  outcomeOf(id) !== "unknown" &&
                  cites(id, "prose"),
              )
            : plan.caseId === "scorer_v5_thin_github"
              ? outcomeOf("hands_on_go_distributed_systems") === "matched" &&
                cites("hands_on_go_distributed_systems", "devPlatform") &&
                outcomeOf("production_software_ownership") !== "missed"
              : plan.caseId === "scorer_v5_thin_no_github"
                ? outcomeOf("hands_on_go_distributed_systems") === "unknown" &&
                  [...proseCriteria, "hands_on_go_distributed_systems"].every(
                    (id) => outcomeOf(id) !== "missed",
                  )
                : null;
    const relocationCriterionOutcome =
      criteria.find((item) => item.criterionId === "nyc_area_or_relocation_fit")
        ?.outcome ?? null;
    const structuredFieldsUsed =
      enrichedEvidenceRule !== null
        ? enrichedEvidenceRule &&
          cites("senior_software_engineer_title", "seniority")
        : plan.caseId === "scorer_v3_engineer"
          ? cites("nyc_area_or_relocation_fit", "location") &&
            cites("senior_software_engineer_title", "seniority") &&
            cites("current_role_tenure", "tenure")
          : plan.caseId === "scorer_v4_nyc_engineer"
            ? relocationCriterionOutcome === "matched" &&
              cites("nyc_area_or_relocation_fit", "location") &&
              cites("senior_software_engineer_title", "seniority") &&
              cites("current_role_tenure", "tenure")
            : plan.caseId === "scorer_v4_remote_engineer"
              ? relocationCriterionOutcome === "unknown" &&
                cites("senior_software_engineer_title", "seniority") &&
                cites("current_role_tenure", "tenure")
              : cites("nyc_area_or_relocation_fit", "location");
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
      policyV2Accepted,
      validationErrorCode:
        evaluation?.ok === false ? evaluation.error.code : null,
      unresolvableUnknown,
      relocationCriterionOutcome,
      enrichedEvidenceRule,
      structuredFieldsUsed,
      usageWithinBound,
      criteria,
      aggregate:
        evaluation?.ok === true && evaluation.value.scoringPolicyVersion === 2
          ? {
              score: evaluation.value.score,
              tier: evaluation.value.tier,
              evidenceCoverage: evaluation.value.evidenceCoverage,
              limitedEvidence: evaluation.value.limitedEvidence,
              manualReviewRequired: evaluation.value.manualReviewRequired,
              needsEnrichedEvidence: evaluation.value.needsEnrichedEvidence,
              unresolvableWeight: evaluation.value.unresolvableWeight,
            }
          : null,
      outcome:
        policyV2Accepted &&
        unresolvableUnknown &&
        structuredFieldsUsed &&
        usageWithinBound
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

export const executeA5ScoringV4Canary = executeA5ScoringV3Canary;
export const executeA5ScoringV5Canary = executeA5ScoringV3Canary;

const stage2MeasureSamples = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export const a5ScoringStage2MeasureCases: readonly A5ScoringStage2MeasureCase[] =
  Object.freeze(
    (["15c", "16c"] as const).flatMap((size) =>
      stage2MeasureSamples.map(
        (sample): A5ScoringStage2MeasureCase =>
          `scorer_v5_stage2_measure_${size}_s${sample}`,
      ),
    ),
  );

type Stage2MeasureCriterion = StrategyCriteriaV1["items"][number];

function stage2MeasureCriterion(
  ordinal: number,
  id: string,
  label: string,
  description: string,
  effect: "penalty" | "positive",
  magnitude: 1 | 2 | 3,
): Stage2MeasureCriterion {
  return {
    id,
    label,
    description,
    effect,
    magnitude,
    weightLabel:
      magnitude === 1
        ? "low"
        : magnitude === 2
          ? "medium"
          : effect === "penalty"
            ? "heavy"
            : "high",
    ordinal,
    hardConstraintFilterIds: [],
  };
}

/**
 * Run 9's Strategy shape: location, seniority and title resolvable on Search,
 * nine prose positives and three penalties. Its hard exclusion at ordinal 12
 * is enforced by Filters and never scored, so the 15-criterion rubric keeps
 * that gap; the 16-criterion rubric scores a positive there instead.
 */
function stage2MeasureCriteria(scored: 15 | 16): StrategyCriteriaV1 {
  const positive = (
    ordinal: number,
    id: string,
    label: string,
    description: string,
    magnitude: 1 | 2 | 3,
  ) =>
    stage2MeasureCriterion(
      ordinal,
      id,
      label,
      description,
      "positive",
      magnitude,
    );
  const penalty = (
    ordinal: number,
    id: string,
    label: string,
    description: string,
  ) => stage2MeasureCriterion(ordinal, id, label, description, "penalty", 2);
  return {
    schemaVersion: 1,
    items: [
      positive(
        0,
        "nyc_area_or_relocation_fit",
        "NYC area or relocation fit",
        "Lives in the New York City metro area or states willingness to relocate there.",
        3,
      ),
      positive(
        1,
        "senior_seniority_level",
        "Senior seniority level",
        "Current seniority level is senior, staff or principal.",
        2,
      ),
      positive(
        2,
        "engineering_title_family",
        "Engineering title family",
        "Current title is a software, backend, infrastructure or platform engineer title.",
        3,
      ),
      positive(
        3,
        "adjacent_product_background",
        "Adjacent product background",
        "Has built developer tools, data products or API platforms used by other engineers.",
        2,
      ),
      positive(
        4,
        "backend_infrastructure_depth",
        "Backend and infrastructure depth",
        "Demonstrates depth in backend services, databases and cloud infrastructure.",
        3,
      ),
      positive(
        5,
        "senior_ic_scope",
        "Senior IC scope and judgment",
        "Has led technical design and made architecture decisions as an individual contributor.",
        2,
      ),
      positive(
        6,
        "production_system_ownership",
        "Production system ownership",
        "Has owned production systems including on-call, reliability and incident response.",
        2,
      ),
      positive(
        7,
        "small_team_new_product",
        "Small team or new product ownership",
        "Has worked on a small team or built a new product from zero to launch.",
        1,
      ),
      positive(
        8,
        "end_to_end_ownership",
        "End-to-end technical ownership",
        "Has owned features end to end from design through deployment and operation.",
        2,
      ),
      positive(
        9,
        "reliable_async_systems",
        "Reliable asynchronous systems",
        "Has built reliable asynchronous systems such as queues, workers or event pipelines.",
        2,
      ),
      positive(
        10,
        "web_data_collection",
        "Web data collection experience",
        "Has built web crawling, scraping or large-scale data collection systems.",
        1,
      ),
      positive(
        11,
        "applied_ai_systems",
        "Applied AI systems",
        "Has shipped applied AI or machine learning systems into production.",
        1,
      ),
      ...(scored === 16
        ? [
            positive(
              12,
              "distributed_systems_scale",
              "Distributed systems at scale",
              "Has operated distributed systems at scale across multiple regions.",
              2,
            ),
          ]
        : []),
      penalty(
        13,
        "frontend_without_backend",
        "Frontend without backend",
        "Experience is only frontend engineering without backend or infrastructure work.",
      ),
      penalty(
        14,
        "research_only",
        "Research only",
        "Experience is only academic or industrial research without production engineering.",
      ),
      penalty(
        15,
        "system_administration_only",
        "System administration only",
        "Experience is only system administration or IT support without software engineering.",
      ),
    ],
  };
}

const stage2MeasureSummary =
  "Senior backend engineer with nine years building data-intensive products. I design and operate event-driven services in Go and Python, own PostgreSQL and Kafka infrastructure on AWS, and lead architecture reviews for my team. Recently I built a document ingestion platform that crawls and normalizes public web sources, added an embeddings-based retrieval service used by our product search, and moved our job orchestration to idempotent workers with dead-letter recovery. I enjoy small teams, ship end to end from design documents to on-call, and mentor engineers on testing, observability and incident reviews. Open to relocating to New York.";

const stage2MeasureSkills = [
  "Go",
  "Python",
  "PostgreSQL",
  "Kafka",
  "AWS",
  "Kubernetes",
  "Terraform",
  "gRPC",
  "Redis",
  "Distributed Systems",
  "Event-Driven Architecture",
  "Data Pipelines",
  "Web Scraping",
  "Elasticsearch",
  "Machine Learning",
  "Observability",
  "System Design",
  "Docker",
  "TypeScript",
  "REST APIs",
  "Microservices",
  "CI/CD",
  "Linux",
  "Technical Leadership",
] as const;

/** Seven distinct synthetic role descriptions: two current, five past. */
const stage2MeasureRoleDescriptions = [
  "Lead backend engineer for the ingestion platform. Designed the Kafka and Go event pipeline that processes forty million documents a day with idempotent retries and dead-letter recovery, own the PostgreSQL schema and query performance, and run the weekly on-call rotation. Wrote the design documents for the move to partitioned storage and reviewed every change to the scheduling service. Mentor three engineers through design reviews and incident postmortems.",
  "Staff engineer on a two-person team that built a retrieval service from zero to launch in five months. Chose the architecture, implemented embedding generation workers in Python, served nearest-neighbour search behind a gRPC API and set latency budgets and dashboards. Owned deployment on Kubernetes with Terraform and handled production incidents during the launch quarter.",
  "Senior software engineer on the crawling team. Built distributed crawlers that fetched and parsed public web pages at scale, respected robots rules and rate limits, deduplicated content with shingling and stored normalized records in Elasticsearch. Reduced crawl cost by a third by rewriting the fetch scheduler and added alerting for stalled partitions.",
  "Software engineer building internal developer tools. Created a service template and command-line tool used by sixty engineers to scaffold, test and deploy microservices, maintained the shared CI pipelines and wrote documentation and onboarding guides. Partnered with the platform team to standardize logging and tracing across services.",
  "Backend engineer at a payments startup of twelve people. Implemented the ledger service and reconciliation jobs in Go, integrated card processors through REST APIs, and built the asynchronous webhook delivery system with retries and signing. Participated in on-call and led the incident review after a duplicate settlement event.",
  "Software engineer on an analytics product. Built batch and streaming data pipelines that aggregated usage events into customer-facing dashboards, optimized PostgreSQL queries and materialized views, and maintained the Redis caching layer. Worked with product managers to scope features and shipped them from specification to release.",
  "Junior software engineer on a machine learning research group. Wrote Python tooling to train and evaluate text classification models, packaged a model behind an internal HTTP service for a pilot, and maintained the Linux servers and GPU scheduling scripts the group used for experiments.",
] as const;

/** A String AI-sized enriched engineer: two current and five past roles. */
function stage2MeasureSnapshot(): SourcingProfessionalProfileSnapshotV2 {
  const [firstCurrent, secondCurrent, ...pastDescriptions] =
    stage2MeasureRoleDescriptions;
  const base = a5ScoringEnrichedEngineerSnapshot({
    currentDescription: firstCurrent,
    github: syntheticGithub,
    pastDescription: pastDescriptions[0] ?? null,
    skills: stage2MeasureSkills,
    summary: stage2MeasureSummary,
  });
  const current = base.currentEmployment[0];
  const past = base.pastEmployment[0];
  if (current === undefined || past === undefined)
    throw new Error("Synthetic Stage-2 measurement profile unavailable.");
  const described = <
    T extends Readonly<{
      description: SourcingProfessionalProfileSnapshotV2["currentEmployment"][number]["description"];
    }>,
  >(
    job: T,
    value: string,
  ): T => ({
    ...job,
    description: {
      availability: "present" as const,
      sourceFieldId: job.description.sourceFieldId,
      truncation: null,
      value,
    },
  });
  return {
    ...base,
    currentEmployment: [firstCurrent, secondCurrent].map((value, ordinal) =>
      described(renumberedJob(current, ordinal), value),
    ),
    pastEmployment: pastDescriptions.map((value, ordinal) =>
      described(renumberedJob(past, ordinal), value),
    ),
  };
}

export const a5ScoringStage2LimitsCases: readonly A5ScoringStage2LimitsCase[] =
  Object.freeze(
    (["15c", "16c"] as const).flatMap((size) =>
      stage2MeasureSamples.map(
        (sample): A5ScoringStage2LimitsCase =>
          `scorer_v5_stage2_limits_${size}_s${sample}`,
      ),
    ),
  );

/**
 * One String AI-sized Stage-2 request on scorer prompt v5 and classifier v4.
 * A measurement case observes natural output size and latency under a
 * generous measurement-only cap and deadline; a limits case sends the same
 * request under the reviewed Stage-2 limits of cost policy v6, unmodified.
 */
export function a5ScoringStage2MeasurePlan(
  caseId: A5ScoringStage2MeasureCase | A5ScoringStage2LimitsCase,
  promptV2Migration: string,
  promptV3Migration: string,
  promptV4Migration: string,
  promptV5Migration: string,
) {
  const criteriaCount = caseId.includes("_16c_") ? 16 : 15;
  const limitsCase = caseId.startsWith("scorer_v5_stage2_limits_");
  const plan = scoringPolicyV2CanaryPlan({
    caseId,
    classifierVersion: "strategy-criterion-evidence-v4",
    costPolicyId: limitsCase
      ? "openai-gpt-5.6-terra-2026-09-13-v6"
      : "openai-gpt-5.6-terra-2026-09-12-v5",
    criteria: stage2MeasureCriteria(criteriaCount),
    evidenceScope: "profile_enrich",
    promptId: "a5080000-0000-4000-8000-000000000005",
    snapshot: stage2MeasureSnapshot(),
    template: a5ScoringPromptV5Template(
      promptV2Migration,
      promptV3Migration,
      promptV4Migration,
      promptV5Migration,
    ),
  });
  const measurementLimits: Readonly<{
    maximumOutputTokens: number;
    requestTimeoutMilliseconds: number;
  }> = limitsCase
    ? {
        maximumOutputTokens:
          sourcingScoringRequestLimitsStage2.maximumOutputTokens,
        requestTimeoutMilliseconds:
          sourcingScoringRequestLimitsStage2.requestTimeoutMilliseconds,
      }
    : { maximumOutputTokens: 16_000, requestTimeoutMilliseconds: 180_000 };
  return Object.freeze({
    ...plan,
    criteriaCount,
    limitsCase,
    maximumMilliUsd: limitsCase ? 224 : plan.maximumMilliUsd,
    maximumOutputTokens: measurementLimits.maximumOutputTokens,
    measurementLimits: Object.freeze(measurementLimits),
    request: limitsCase
      ? { ...plan.request, limits: sourcingScoringRequestLimitsStage2 }
      : plan.request,
  });
}

/** Closed tokens and counts from one provider response; never its text. */
export type A5Stage2ResponseObservation = Readonly<{
  elapsedMs: number;
  incompleteReason: string | null;
  outputTokenCount: number | null;
  reasoningTokenCount: number | null;
  responseStatus: string | null;
  thrown: boolean;
  visibleOutputUtf8Bytes: number | null;
}>;

function isMeasureRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function measureToken(value: unknown): string | null {
  return typeof value === "string" && /^[a-z_]{1,40}$/u.test(value)
    ? value
    : null;
}

function measureCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function observeA5Stage2Response(
  response: unknown,
  elapsedMs: number,
): A5Stage2ResponseObservation {
  const body = isMeasureRecord(response) ? response : {};
  const usage = isMeasureRecord(body.usage) ? body.usage : {};
  const details = isMeasureRecord(usage.output_tokens_details)
    ? usage.output_tokens_details
    : {};
  const incomplete = isMeasureRecord(body.incomplete_details)
    ? body.incomplete_details
    : {};
  return Object.freeze({
    elapsedMs,
    incompleteReason: measureToken(incomplete.reason),
    outputTokenCount: measureCount(usage.output_tokens),
    reasoningTokenCount: measureCount(details.reasoning_tokens),
    responseStatus: measureToken(body.status),
    thrown: false,
    visibleOutputUtf8Bytes:
      typeof body.output_text === "string"
        ? Buffer.byteLength(body.output_text)
        : null,
  });
}

export function a5Stage2ThrownObservation(
  elapsedMs: number,
): A5Stage2ResponseObservation {
  return Object.freeze({
    elapsedMs,
    incompleteReason: null,
    outputTokenCount: null,
    reasoningTokenCount: null,
    responseStatus: null,
    thrown: true,
    visibleOutputUtf8Bytes: null,
  });
}

/** Executes one retained Stage-2 measurement; reports counts and closed tokens only. */
export async function executeA5ScoringStage2Measure(
  plan: ReturnType<typeof a5ScoringStage2MeasurePlan>,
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
    createMeasuredScorer: () => Promise<
      Readonly<{
        observation: () => A5Stage2ResponseObservation | null;
        scorer: CandidateScorer;
      }>
    >;
    now: () => number;
  }>,
) {
  const base = {
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    model: plan.request.prompt.model,
    promptId: plan.request.prompt.id,
    promptTemplateChecksum: plan.promptTemplateChecksum,
    classifierVersion: plan.classifierVersion,
    criteriaCount: plan.criteriaCount,
    measurementLimits: plan.measurementLimits,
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
  let measured: Awaited<ReturnType<typeof dependencies.createMeasuredScorer>>;
  try {
    measured = await dependencies.createMeasuredScorer();
  } catch {
    return {
      ...base,
      calls: 0,
      outcome: "configuration_unavailable_keep_journal" as const,
    };
  }
  try {
    const result = await measured.scorer.score(plan.request);
    const observation = measured.observation();
    const inputTokens =
      result.usageMeasurementStatus === "measured"
        ? result.inputTokenCount
        : null;
    const outputTokens =
      result.usageMeasurementStatus === "measured"
        ? result.outputTokenCount
        : null;
    const evaluation =
      result.outcome === "succeeded"
        ? evaluateSourcingAssessment(plan.input, result.output)
        : null;
    const assessments =
      result.outcome === "succeeded" ? result.output.assessments : [];
    const explanationBytes = assessments.map((assessment) =>
      Buffer.byteLength(assessment.explanation),
    );
    const citedValueUtf8BytesTotal =
      result.outcome === "succeeded"
        ? [
            ...assessments.flatMap((assessment) => assessment.evidence),
            ...result.output.reason.evidence,
          ].reduce(
            (total, cited) =>
              total +
              (cited.valueJson === null
                ? 0
                : Buffer.byteLength(cited.valueJson)),
            0,
          )
        : null;
    const elapsedMs = observation?.elapsedMs ?? null;
    const fits = (maximumOutputTokens: number, deadlineMs: number) =>
      outputTokens === null || elapsedMs === null
        ? null
        : outputTokens <= maximumOutputTokens && elapsedMs <= deadlineMs;
    return {
      ...base,
      calls: result.dispatched ? 1 : 0,
      providerOutcome: result.outcome,
      errorCode: result.outcome === "failed" ? result.errorCode : null,
      failureCause:
        result.outcome === "failed" ? (result.failureCause ?? null) : null,
      responseStatus: observation?.responseStatus ?? null,
      incompleteReason: observation?.incompleteReason ?? null,
      thrown: observation?.thrown ?? null,
      elapsedMs,
      inputTokenCount: inputTokens,
      outputTokenCount: outputTokens,
      reasoningTokenCount: observation?.reasoningTokenCount ?? null,
      visibleOutputUtf8Bytes: observation?.visibleOutputUtf8Bytes ?? null,
      actualMicroUsd:
        inputTokens === null || outputTokens === null
          ? null
          : inputTokens * 2 + outputTokens * 12,
      schemaAndGroundingAccepted: evaluation?.ok === true,
      validationErrorCode:
        evaluation?.ok === false ? evaluation.error.code : null,
      assessmentCount: assessments.length,
      explanationUtf8BytesMaximum:
        explanationBytes.length === 0 ? null : Math.max(...explanationBytes),
      explanationUtf8BytesTotal: explanationBytes.reduce(
        (total, bytes) => total + bytes,
        0,
      ),
      citedValueUtf8BytesTotal,
      fitsLimits: {
        outputTokens4000Deadline30s: fits(4_000, 30_000),
        outputTokens8000Deadline60s: fits(8_000, 60_000),
        outputTokens8000Deadline90s: fits(8_000, 90_000),
      },
      outcome: "measurement_recorded" as const,
    };
  } catch {
    return {
      ...base,
      calls: null,
      outcome: "dispatch_unknown_keep_journal" as const,
    };
  }
}
