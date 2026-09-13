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
type A5ScoringPolicyV2CanaryCase =
  A5ScoringV3CanaryCase | A5ScoringV4CanaryCase | A5ScoringV5CanaryCase;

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
    requestChecksum: checksum(canonicalStrategyJson(request)),
    request,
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
