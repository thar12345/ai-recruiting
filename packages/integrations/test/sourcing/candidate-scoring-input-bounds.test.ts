import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  executeSourcingEvaluation,
  type ExactSourcingEvaluationWorkInput,
  type SourcingEvaluationStore,
} from "@provena/application";
import {
  sourcingEvaluationInputV2Schema,
  sourcingEvaluationModelOutputJsonSchema,
} from "@provena/contracts";
import {
  classifyStrategyCriterionEvidence,
  sourcingEvaluationInputMaximumUtf8Bytes,
  sourcingEvaluationProfessionalEvidenceMaximum,
  strategyCriterionEvidenceClassifierVersionV2,
} from "@provena/domain";
import type { Response } from "openai/resources/responses/responses";

import { createOpenAICandidateScorerFromSender } from "../../src/sourcing/openai-candidate-scorer.js";

/**
 * Regression for the Phase 2 String AI Run: one Search profile with 7 current,
 * 17 past and 5 education records under a 5,980-byte prompt was refused before
 * dispatch and settled as missing configuration. The real domain builder,
 * application use case and adapter must now send it within the reviewed bounds.
 */
const ids = {
  aiRun: "00000000-0000-4000-8000-000000000851",
  attempt: "00000000-0000-4000-8000-000000000852",
  claim: "00000000-0000-4000-8000-000000000853",
  correlation: "00000000-0000-4000-8000-000000000854",
  evaluation: "00000000-0000-4000-8000-000000000855",
  profile: "00000000-0000-4000-8000-000000000856",
  prompt: "00000000-0000-4000-8000-000000000857",
  strategy: "00000000-0000-4000-8000-000000000858",
  work: "00000000-0000-4000-8000-000000000859",
} as const;

const present = (sourceFieldId: string, value: unknown) => ({
  availability: "present" as const,
  sourceFieldId,
  truncation: null,
  value,
});
const absent = (sourceFieldId: string) => ({
  availability: "absent" as const,
  sourceFieldId,
  truncation: null,
  value: null,
});

function employment(scope: "current" | "past", ordinal: number) {
  const prefix = `employment.${scope}.${ordinal}`;
  return {
    companyHeadcount: present(`${prefix}.company_headcount`, 120),
    companyHeadcountRange: present(
      `${prefix}.company_headcount_range`,
      "51-200",
    ),
    companyName: present(
      `${prefix}.company_name`,
      `Example Company ${ordinal}`,
    ),
    companyStatus: present(`${prefix}.company_status`, "active"),
    companyType: present(`${prefix}.company_type`, "Privately Held"),
    description: present(
      `${prefix}.description`,
      `Built and operated backend services for team ${ordinal}. `.repeat(20),
    ),
    employmentType: present(`${prefix}.employment_type`, "Full-time"),
    endDate: present(
      `${prefix}.end_date`,
      scope === "current" ? null : { precision: "month", value: "2023-01" },
    ),
    functionCategory: present(`${prefix}.function_category`, "Engineering"),
    industries: present(`${prefix}.industries`, ["Software Development"]),
    isDefault: present(`${prefix}.is_default`, ordinal === 0),
    isPrimary: present(`${prefix}.is_primary`, ordinal === 0),
    location: present(`${prefix}.location`, "New York, United States"),
    ordinal,
    scope,
    seniorityLevel: present(`${prefix}.seniority_level`, "Senior"),
    startDate: present(`${prefix}.start_date`, {
      precision: "month",
      value: scope === "current" ? "2024-01" : "2019-01",
    }),
    title: present(`${prefix}.title`, "Software Engineer"),
    yearsAtCompanyRaw: present(`${prefix}.years_at_company_raw`, 2),
  };
}

function education(ordinal: number) {
  const prefix = `education.${ordinal}`;
  return {
    degree: present(`${prefix}.degree`, "BS"),
    description: absent(`${prefix}.description`),
    endDate: absent(`${prefix}.end_date`),
    fieldOfStudy: present(`${prefix}.field_of_study`, "Computer Science"),
    ordinal,
    school: present(`${prefix}.school`, `Example University ${ordinal}`),
    startDate: absent(`${prefix}.start_date`),
  };
}

const criterion = {
  description: "Current job title is a software engineer title.",
  effect: "positive" as const,
  hardConstraintFilterIds: [],
  id: "engineer_title",
  label: "Engineer title",
  magnitude: 3 as const,
  ordinal: 0,
  weightLabel: "high" as const,
};
const classification = classifyStrategyCriterionEvidence(
  criterion,
  strategyCriterionEvidenceClassifierVersionV2,
);

const template = `Assess every rubric criterion using only cited evidence.${"x".repeat(5_924)}`;

const loadedInput: ExactSourcingEvaluationWorkInput = {
  asOfDateUtc: "2026-09-12",
  correlationId: ids.correlation,
  criteria: { items: [criterion], schemaVersion: 1 },
  criteriaSchemaVersion: 1,
  criterionEvidence: {
    classifierVersion: strategyCriterionEvidenceClassifierVersionV2,
    criteria: [
      {
        criterionId: criterion.id,
        evidenceKinds: classification.evidenceKinds,
        resolvableOnSearch: classification.resolvableOnSearch,
        resolvableOnThisScope: classification.resolvableOnSearch,
      },
    ],
    evidenceScope: "search",
  },
  expectedGeneration: 1,
  policy: {
    costPolicyId: "openai-gpt-5.6-terra-2026-09-12-v5",
    inputMaximumUtf8Bytes: 64_000,
    inputSchemaVersion: 2,
    inputTokenReservation: 64_000,
    outputTokenMaximum: 4_000,
    profileSchemaVersion: 2,
    requestTimeoutMilliseconds: 30_000,
    scoringPolicyVersion: 2,
    thresholdsVersion: 1,
  },
  profileContentChecksum: "a".repeat(64),
  profileSnapshot: {
    certifications: absent("basic_profile.certifications"),
    currentEmployment: Array.from({ length: 7 }, (_, index) =>
      employment("current", index),
    ) as never,
    education: Array.from({ length: 5 }, (_, index) =>
      education(index),
    ) as never,
    headline: present("basic_profile.headline", "Software Engineer"),
    honors: absent("basic_profile.honors"),
    location: {
      city: present("basic_profile.location_city", "New York"),
      country: present("basic_profile.location_country", "United States"),
      raw: present("basic_profile.location_raw", "New York, United States"),
      region: present("basic_profile.location_region", "New York"),
    },
    normalizedTitle: present("basic_profile.normalized_title", "Engineer"),
    pastEmployment: Array.from({ length: 17 }, (_, index) =>
      employment("past", index),
    ) as never,
    profileRanking: absent("basic_profile.profile_ranking"),
    profileSummary: absent("basic_profile.profile_summary"),
    profileUpdatedAt: present("basic_profile.profile_updated_at", {
      precision: "day",
      value: "2026-09-10",
    }),
    schemaVersion: 2,
    skills: absent("basic_profile.skills"),
  },
  profileSnapshotId: ids.profile,
  prompt: {
    id: ids.prompt,
    model: "gpt-5.6-terra",
    outputSchema: sourcingEvaluationModelOutputJsonSchema,
    schemaHash: "b".repeat(64),
    schemaVersion: 1,
    template,
  },
  retrieval: null,
  strategyVersionId: ids.strategy,
  workItemId: ids.work,
};

const titleEvidence = {
  fieldId: "employment.current.0.title",
  valueJson: '"Software Engineer"',
};
const modelOutput = {
  assessments: [
    {
      criterionId: criterion.id,
      effect: "positive",
      evidence: [titleEvidence],
      explanation: "The current title is Software Engineer.",
      fulfillment: 1,
      magnitude: 3,
      outcome: "matched",
      severity: 0,
    },
  ],
  reason: {
    criterionIds: [criterion.id],
    evidence: [titleEvidence],
    text: "Engineer title is supported by Software Engineer.",
  },
  schemaVersion: 1,
};

function response(output: unknown): Response {
  const outputText = JSON.stringify(output);
  return {
    error: null,
    id: "resp_input_bounds_synthetic",
    incomplete_details: null,
    output: [
      {
        content: [{ annotations: [], text: outputText, type: "output_text" }],
        id: "message_input_bounds",
        role: "assistant",
        status: "completed",
        type: "message",
      },
    ],
    output_text: outputText,
    status: "completed",
    usage: {
      input_tokens: 15_000,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 300,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 15_300,
    },
  } as unknown as Response;
}

describe("Candidate scoring input bounds across domain, application and adapter", () => {
  it("sends the Phase 2 refused profile and settles its evaluation", async () => {
    expect(new TextEncoder().encode(template).length).toBe(5_980);
    expect(classification.resolvableOnSearch).toBe(true);
    const sender = {
      create: vi.fn().mockResolvedValue(response(modelOutput)),
    };
    const settle = vi
      .fn<SourcingEvaluationStore["settleSourcingEvaluation"]>()
      .mockResolvedValue({ evaluationId: ids.evaluation, outcome: "accepted" });
    const failTooLarge =
      vi.fn<SourcingEvaluationStore["failSourcingEvaluationInputTooLarge"]>();
    const store: SourcingEvaluationStore = {
      claimSourcingEvaluation: vi.fn().mockResolvedValue({
        attemptNumber: 1,
        fence: {
          aiRunId: ids.aiRun,
          attemptId: ids.attempt,
          claimToken: ids.claim,
          expectedGeneration: 1,
          providerEffectKey: `v1|candidate_score|${ids.attempt}`,
          workItemId: ids.work,
        },
        leaseExpiresAt: "2026-09-12T14:02:00.000Z",
        outcome: "claimed",
      }),
      failSourcingEvaluationInputTooLarge: failTooLarge,
      loadSourcingEvaluationAttemptState: vi.fn(),
      loadSourcingEvaluationInput: vi
        .fn()
        .mockResolvedValue({ input: loadedInput, outcome: "ready" }),
      markSourcingEvaluationCalling: vi
        .fn()
        .mockResolvedValue({ outcome: "calling" }),
      settleSourcingEvaluation: settle,
    };

    await expect(
      executeSourcingEvaluation(
        { scorer: createOpenAICandidateScorerFromSender(sender), store },
        {
          correlationId: ids.correlation,
          expectedDeliveryOrdinal: 0,
          expectedGeneration: 1,
          workItemId: ids.work,
        },
        {
          claimToken: () => ids.claim,
          now: () => new Date("2026-09-12T14:00:00.000Z"),
        },
      ),
    ).resolves.toEqual({ evaluationId: ids.evaluation, outcome: "accepted" });

    expect(sender.create).toHaveBeenCalledOnce();
    const body = sender.create.mock.calls[0]![0] as Readonly<{
      input: string;
      instructions: string;
    }>;
    const sent = sourcingEvaluationInputV2Schema.parse(JSON.parse(body.input));
    expect(sent.professionalEvidence.length).toBeLessThanOrEqual(
      sourcingEvaluationProfessionalEvidenceMaximum,
    );
    expect(sent.truncation.omittedEducationOrdinals).toEqual([0, 1, 2, 3, 4]);
    expect(
      new TextEncoder().encode(body.instructions + body.input).length,
    ).toBeLessThanOrEqual(sourcingEvaluationInputMaximumUtf8Bytes);
    expect(settle.mock.calls[0]![0].settlement).toMatchObject({
      outcome: "accepted",
    });
    expect(failTooLarge).not.toHaveBeenCalled();
  });
});
