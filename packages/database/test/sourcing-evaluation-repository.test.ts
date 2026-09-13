import { describe, expect, it, vi } from "vitest";

import {
  createSourcingEvaluationRepository,
  type SourcingEvaluationQueryExecutor,
} from "../src/sourcing-evaluation-repository.js";

const ids = Object.freeze({
  aiRun: "00000000-0000-4000-8000-000000000801",
  attempt: "00000000-0000-4000-8000-000000000802",
  auth: "00000000-0000-4000-8000-000000000803",
  claim: "00000000-0000-4000-8000-000000000804",
  correlation: "00000000-0000-4000-8000-000000000805",
  evaluation: "00000000-0000-4000-8000-000000000806",
  member: "00000000-0000-4000-8000-000000000807",
  profile: "00000000-0000-4000-8000-000000000808",
  prompt: "00000000-0000-4000-8000-000000000809",
  result: "00000000-0000-4000-8000-000000000810",
  role: "00000000-0000-4000-8000-000000000811",
  strategy: "00000000-0000-4000-8000-000000000812",
  work: "00000000-0000-4000-8000-000000000813",
});

function executor(value: Record<string, unknown>) {
  return vi
    .fn<SourcingEvaluationQueryExecutor>()
    .mockResolvedValue([{ result: { schemaVersion: 1, ...value } }]);
}

const evaluationInput = Object.freeze({
  criteria: Object.freeze([
    Object.freeze({
      description: "Has explicit outbound sales experience",
      effect: "positive" as const,
      id: "outbound_sales",
      label: "Outbound sales",
      magnitude: 3 as const,
      ordinal: 0,
    }),
  ]),
  professionalEvidence: Object.freeze([
    Object.freeze({
      availability: "present" as const,
      fieldId: "basic_profile.headline",
      inputTruncated: false,
      sourceTruncated: false,
      valueJson: '"Outbound sales leader"',
    }),
  ]),
  schemaVersion: 1 as const,
  truncation: Object.freeze({
    completeEnvelopeMaximumUtf8Bytes: 64_000,
    inputUtf8ByteMaximum: 63_700,
    omittedCurrentEmploymentOrdinals: Object.freeze([]),
    omittedEducationOrdinals: Object.freeze([]),
    omittedPastEmploymentOrdinals: Object.freeze([]),
    reservedManifestUtf8Bytes: 200,
    reservedPromptUtf8Bytes: 100,
  }),
});

const manifest = Object.freeze({
  criteriaSchemaVersion: 1 as const,
  evaluationInput,
  profileContentChecksum: "a".repeat(64),
  profileSnapshotId: ids.profile,
  schemaVersion: 1 as const,
  strategyVersionId: ids.strategy,
});

function readyInput(overrides: Record<string, unknown> = {}) {
  return {
    asOfDateUtc: "2026-09-11",
    criteria: [
      {
        description: "Has explicit outbound sales experience",
        effect: "positive",
        id: "outbound_sales",
        label: "Outbound sales",
        magnitude: 3,
        ordinal: 0,
      },
    ],
    criteriaSchemaVersion: 1,
    criterionEvidence: null,
    outcome: "ready",
    policy: {
      id: "openai-gpt-5.6-terra-2026-09-09-v1",
      inputSchemaVersion: 1,
      maximumCriteria: 20,
      maximumInputTokens: 64_000,
      maximumInputUtf8Bytes: 64_000,
      maximumOutputTokens: 4_000,
      model: "gpt-5.6-terra",
      profileSchemaVersion: 1,
      provider: "openai",
      requestTimeoutMilliseconds: 30_000,
      scoringPolicyVersion: 1,
      sdkMaxRetries: 0,
      storeResponses: false,
      thresholdsVersion: 1,
      toolsEnabled: false,
    },
    professionalEvidence: { headline: "Outbound sales leader" },
    profileContentChecksum: "a".repeat(64),
    profileSnapshotId: ids.profile,
    prompt: {
      id: ids.prompt,
      schema: { type: "object" },
      schemaHash: "b".repeat(64),
      template: "Assess the exact rubric from professional evidence only.",
    },
    strategyVersionId: ids.strategy,
    workGeneration: 1,
    workItemId: ids.work,
    ...overrides,
  };
}

const policyV2 = Object.freeze({
  ...readyInput().policy,
  id: "openai-gpt-5.6-terra-2026-09-11-v3",
  inputSchemaVersion: 2,
  profileSchemaVersion: 2,
  scoringPolicyVersion: 2,
});

describe("Sourcing evaluation repository", () => {
  it("maps the exact Run-pinned evidence profile for scoring policy v2", async () => {
    const execute = executor(
      readyInput({
        criterionEvidence: {
          classifierVersion: "strategy-criterion-evidence-v1",
          criteria: [
            {
              criterionId: "outbound_sales",
              evidenceKinds: ["prose"],
              resolvableOnSearch: false,
              resolvableOnThisScope: false,
            },
          ],
          evidenceScope: "search",
        },
        policy: policyV2,
      }),
    );
    await expect(
      createSourcingEvaluationRepository(execute).loadSourcingEvaluationInput({
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      }),
    ).resolves.toMatchObject({
      input: {
        asOfDateUtc: "2026-09-11",
        criterionEvidence: {
          criteria: [
            { criterionId: "outbound_sales", evidenceKinds: ["prose"] },
          ],
          evidenceScope: "search",
        },
        policy: {
          inputSchemaVersion: 2,
          profileSchemaVersion: 2,
          scoringPolicyVersion: 2,
        },
      },
      outcome: "ready",
    });
  });

  it("maps a classifier v2 pin carrying the relocation kind", async () => {
    const execute = executor(
      readyInput({
        criterionEvidence: {
          classifierVersion: "strategy-criterion-evidence-v2",
          criteria: [
            {
              criterionId: "outbound_sales",
              evidenceKinds: ["location", "relocation"],
              resolvableOnSearch: true,
              resolvableOnThisScope: true,
            },
          ],
          evidenceScope: "search",
        },
        policy: policyV2,
      }),
    );
    await expect(
      createSourcingEvaluationRepository(execute).loadSourcingEvaluationInput({
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      }),
    ).resolves.toMatchObject({
      input: {
        criterionEvidence: {
          classifierVersion: "strategy-criterion-evidence-v2",
          criteria: [
            {
              criterionId: "outbound_sales",
              evidenceKinds: ["location", "relocation"],
            },
          ],
        },
      },
      outcome: "ready",
    });
  });

  it.each([
    { criterionEvidence: null, policy: policyV2 },
    {
      criterionEvidence: {
        classifierVersion: "strategy-criterion-evidence-v1",
        criteria: [
          {
            criterionId: "outbound_sales",
            evidenceKinds: ["title", "prose"],
            resolvableOnSearch: false,
            resolvableOnThisScope: false,
          },
        ],
        evidenceScope: "search",
      },
      policy: policyV2,
    },
    {
      policy: { ...readyInput().policy, scoringPolicyVersion: 2 },
    },
    { asOfDateUtc: null },
  ])("refuses an incoherent policy or evidence pin %#", async (overrides) => {
    await expect(
      createSourcingEvaluationRepository(
        executor(readyInput(overrides)),
      ).loadSourcingEvaluationInput({
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      }),
    ).rejects.toThrow();
  });

  it("maps the scoreable projection when a hard exclusion precedes weighted criteria", async () => {
    // Strategy ordinal 1 is `management_only_exclusion`, a hard exclusion the
    // loader never projects, so the weighted items keep ordinals 0 and 2.
    const execute = executor(
      readyInput({
        criteria: [
          {
            description: "Works as a senior individual contributor engineer.",
            effect: "positive",
            id: "senior_ic_scope",
            label: "Senior IC scope",
            magnitude: 3,
            ordinal: 0,
          },
          {
            description: "Mostly manages people rather than building.",
            effect: "penalty",
            id: "people_manager_drift",
            label: "People manager drift",
            magnitude: 2,
            ordinal: 2,
          },
        ],
      }),
    );
    await expect(
      createSourcingEvaluationRepository(execute).loadSourcingEvaluationInput({
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      }),
    ).resolves.toMatchObject({
      input: {
        criteria: {
          items: [
            { id: "senior_ic_scope", ordinal: 0, weightLabel: "high" },
            { id: "people_manager_drift", ordinal: 2, weightLabel: "medium" },
          ],
        },
      },
      outcome: "ready",
    });
  });

  it.each([
    [
      "a projected hard exclusion",
      [
        {
          description: "Only manages people.",
          effect: "hard_exclude",
          id: "management_only_exclusion",
          label: "Management only",
          magnitude: null,
          ordinal: 1,
        },
      ],
    ],
    [
      "repeated ordinals",
      [
        {
          description: "Has explicit outbound sales experience",
          effect: "positive",
          id: "outbound_sales",
          label: "Outbound sales",
          magnitude: 3,
          ordinal: 1,
        },
        {
          description: "Has early-stage experience",
          effect: "positive",
          id: "early_stage",
          label: "Early stage",
          magnitude: 2,
          ordinal: 1,
        },
      ],
    ],
    [
      "an ordinal beyond the twenty-item Strategy bound",
      [
        {
          description: "Has explicit outbound sales experience",
          effect: "positive",
          id: "outbound_sales",
          label: "Outbound sales",
          magnitude: 3,
          ordinal: 20,
        },
      ],
    ],
  ])("refuses a scoring projection with %s", async (_name, criteria) => {
    await expect(
      createSourcingEvaluationRepository(
        executor(readyInput({ criteria })),
      ).loadSourcingEvaluationInput({
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      }),
    ).rejects.toThrow("Invalid Candidate-scoring criterion result.");
  });

  it("maps the exact pinned professional-only worker input", async () => {
    const execute = executor(readyInput());

    await expect(
      createSourcingEvaluationRepository(execute).loadSourcingEvaluationInput({
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      }),
    ).resolves.toMatchObject({
      input: {
        criteria: {
          items: [{ id: "outbound_sales", weightLabel: "high" }],
        },
        profileSnapshotId: ids.profile,
        prompt: { model: "gpt-5.6-terra" },
      },
      outcome: "ready",
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_sourcing_candidate_evaluation_input",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.work,
      1,
      0,
      ids.correlation,
    ]);
  });

  it("passes the exact manifest into a fenced claim and preserves the effect key", async () => {
    const execute = executor({
      aiRunId: ids.aiRun,
      attemptId: ids.attempt,
      attemptNumber: 1,
      claimExpiresAt: "2026-09-09T15:01:30.000Z",
      maximumOutputTokens: 4_000,
      model: "gpt-5.6-terra",
      outcome: "claimed",
      provider: "openai",
      providerEffectKey: `v1|candidate_score|${ids.attempt}`,
      requestTimeoutMilliseconds: 30_000,
      sdkMaxRetries: 0,
      storeResponses: false,
      toolsEnabled: false,
      workGeneration: 1,
    });
    await expect(
      createSourcingEvaluationRepository(execute).claimSourcingEvaluation({
        claimToken: ids.claim,
        correlationId: ids.correlation,
        estimatedInputTokens: 2_000,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        inputManifest: manifest,
        inputManifestChecksum: "c".repeat(64),
        leaseSeconds: 90,
        workItemId: ids.work,
      }),
    ).resolves.toMatchObject({
      fence: {
        attemptId: ids.attempt,
        providerEffectKey: `v1|candidate_score|${ids.attempt}`,
      },
      outcome: "claimed",
    });
    expect(execute.mock.calls[0]?.[7]).toBe(JSON.stringify(manifest));
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.claim_sourcing_candidate_evaluation",
    );
  });

  describe("Stage-2 claim limits", () => {
    const stage2Claim = {
      aiRunId: ids.aiRun,
      attemptId: ids.attempt,
      attemptNumber: 1,
      claimExpiresAt: "2026-09-09T15:03:30.000Z",
      maximumOutputTokens: 8_000,
      model: "gpt-5.6-terra",
      outcome: "claimed",
      provider: "openai",
      providerEffectKey: `v1|candidate_score|${ids.attempt}`,
      requestTimeoutMilliseconds: 90_000,
      sdkMaxRetries: 0,
      storeResponses: false,
      toolsEnabled: false,
      workGeneration: 1,
    };
    const claimInput = (leaseSeconds: number) => ({
      claimToken: ids.claim,
      correlationId: ids.correlation,
      estimatedInputTokens: 2_000,
      expectedDeliveryOrdinal: 0,
      expectedGeneration: 1,
      inputManifest: manifest,
      inputManifestChecksum: "c".repeat(64),
      leaseSeconds,
      workItemId: ids.work,
    });

    it("maps a reviewed Stage-2 cap and deadline claimed under its lease", async () => {
      const execute = executor(stage2Claim);
      await expect(
        createSourcingEvaluationRepository(execute).claimSourcingEvaluation(
          claimInput(210),
        ),
      ).resolves.toMatchObject({ outcome: "claimed" });
      expect(execute.mock.calls[0]?.[6]).toBe(210);
    });

    it.each([
      ["a lease that does not match its deadline", stage2Claim, 90],
      [
        "an unreviewed output cap",
        { ...stage2Claim, maximumOutputTokens: 6_000 },
        210,
      ],
    ])("refuses %s", async (_label, claimed, leaseSeconds) => {
      await expect(
        createSourcingEvaluationRepository(
          executor(claimed),
        ).claimSourcingEvaluation(claimInput(leaseSeconds)),
      ).rejects.toThrow("Invalid Candidate-scoring claim result.");
    });
  });

  it("retains invalid structured output and measured usage during settlement", async () => {
    const execute = executor({ outcome: "failed" });
    await createSourcingEvaluationRepository(execute).settleSourcingEvaluation({
      fence: {
        aiRunId: ids.aiRun,
        attemptId: ids.attempt,
        claimToken: ids.claim,
        expectedGeneration: 1,
        providerEffectKey: `v1|candidate_score|${ids.attempt}`,
        workItemId: ids.work,
      },
      settlement: {
        dispatched: true,
        errorCode: "sourcing_scoring_output_invalid",
        failureSubCode: "sourcing_scoring_output_schema_invalid",
        invocation: {
          inputTokenCount: 211,
          outputTokenCount: 97,
          providerResponseId: "resp_synthetic",
          usageMeasurementStatus: "measured",
        },
        modelOutput: { schemaVersion: 1 },
        outcome: "failed",
        providerRetry: null,
      },
    });
    expect(execute.mock.calls[0]?.[3]).toBe("invalid_schema");
    expect(execute.mock.calls[0]?.[4]).toBe(
      JSON.stringify({
        inputTokens: 211,
        measurementStatus: "measured",
        outputTokens: 97,
      }),
    );
    expect(execute.mock.calls[0]?.[6]).toBe('{"schemaVersion":1}');
    expect(execute.mock.calls[0]?.slice(9)).toEqual([
      "sourcing_scoring_output_schema_invalid",
      0,
      null,
    ]);
  });

  it("passes one in-attempt provider retry and its closed cause to settlement", async () => {
    const execute = executor({ outcome: "failed" });
    await createSourcingEvaluationRepository(execute).settleSourcingEvaluation({
      fence: {
        aiRunId: ids.aiRun,
        attemptId: ids.attempt,
        claimToken: ids.claim,
        expectedGeneration: 1,
        providerEffectKey: `v1|candidate_score|${ids.attempt}`,
        workItemId: ids.work,
      },
      settlement: {
        dispatched: true,
        errorCode: "provider_unavailable",
        failureSubCode: "provider_http_server_error",
        invocation: {
          inputTokenCount: null,
          outputTokenCount: null,
          providerResponseId: null,
          usageMeasurementStatus: "unknown",
        },
        outcome: "failed",
        providerRetry: {
          retriedFailureSubCode: "provider_connection_not_established",
        },
      },
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.settle_sourcing_candidate_evaluation",
    );
    expect(execute.mock.calls[0]?.[3]).toBe("unknown");
    expect(execute.mock.calls[0]?.slice(7)).toEqual([
      "provider_unavailable",
      null,
      "provider_http_server_error",
      1,
      "provider_connection_not_established",
    ]);
  });

  it("settles a pre-dispatch size refusal as input_too_large, not configuration", async () => {
    const execute = executor({ outcome: "failed" });
    await createSourcingEvaluationRepository(execute).settleSourcingEvaluation({
      fence: {
        aiRunId: ids.aiRun,
        attemptId: ids.attempt,
        claimToken: ids.claim,
        expectedGeneration: 1,
        providerEffectKey: `v1|candidate_score|${ids.attempt}`,
        workItemId: ids.work,
      },
      settlement: {
        dispatched: false,
        errorCode: "input_too_large",
        failureSubCode: null,
        invocation: {
          inputTokenCount: null,
          outputTokenCount: null,
          providerResponseId: null,
          usageMeasurementStatus: "unknown",
        },
        outcome: "failed",
        providerRetry: null,
      },
    });
    expect(execute.mock.calls[0]?.[3]).toBe("input_too_large");
    expect(execute.mock.calls[0]?.[7]).toBe("input_too_large");
  });

  it("fails exact pending work before any claim when its input cannot fit", async () => {
    const execute = executor({ outcome: "failed", workItemId: ids.work });
    await expect(
      createSourcingEvaluationRepository(
        execute,
      ).failSourcingEvaluationInputTooLarge({
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 3,
        expectedGeneration: 1,
        workItemId: ids.work,
      }),
    ).resolves.toEqual({ outcome: "failed" });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.fail_sourcing_candidate_evaluation_input_too_large",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.work,
      1,
      3,
      ids.correlation,
    ]);
  });

  it.each(["inactive", "not_found", "stale", "suppressed"] as const)(
    "returns the closed %s refusal from the pre-claim failure",
    async (outcome) => {
      await expect(
        createSourcingEvaluationRepository(
          executor({ outcome }),
        ).failSourcingEvaluationInputTooLarge({
          correlationId: ids.correlation,
          expectedDeliveryOrdinal: 0,
          expectedGeneration: 1,
          workItemId: ids.work,
        }),
      ).resolves.toEqual({ outcome });
    },
  );

  it("re-reads accepted settlement state without exposing claim evidence", async () => {
    const execute = executor({
      candidateEvaluationId: ids.evaluation,
      outcome: "accepted",
    });
    await expect(
      createSourcingEvaluationRepository(
        execute,
      ).loadSourcingEvaluationAttemptState({
        attemptId: ids.attempt,
        claimToken: ids.claim,
      }),
    ).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
  });

  it("maps the protected persisted evaluation with fixed decimal evidence", async () => {
    const execute = executor({
      allPositiveEvidenceUnknown: false,
      candidateEvaluationId: ids.evaluation,
      createdAt: "2026-09-09T15:00:00.000Z",
      criteria: [
        {
          criterionId: "outbound_sales",
          effect: "positive",
          evidence: [
            {
              fieldId: "basic_profile.headline",
              valueJson: '"Outbound sales leader"',
            },
          ],
          explanation:
            "The profile explicitly states outbound sales leadership.",
          fulfillment: 1,
          magnitude: 1,
          outcome: "matched",
          scoreContribution: 33.33333333,
          severity: 0,
        },
        {
          criterionId: "early_stage",
          effect: "positive",
          evidence: [
            {
              fieldId: "basic_profile.headline",
              valueJson: '"Outbound sales leader"',
            },
          ],
          explanation:
            "The headline does not establish early-stage experience.",
          fulfillment: 0,
          magnitude: 2,
          outcome: "missed",
          scoreContribution: 0,
          severity: 0,
        },
      ],
      evidenceCoverage: 1,
      hasLimitedEvidence: false,
      manualReviewRequired: false,
      outcome: "available",
      profileSnapshotId: ids.profile,
      rankingReason:
        "Outbound sales is supported by the candidate's professional headline.",
      rankingReasonCriterionIds: ["outbound_sales"],
      rankingReasonEvidence: [
        {
          fieldId: "basic_profile.headline",
          valueJson: '"Outbound sales leader"',
        },
      ],
      score: 33.3333,
      scoringCostPolicyId: "openai-gpt-5.6-terra-2026-09-09-v1",
      scoringPolicyVersion: 1,
      sourcingRunResultId: ids.result,
      strategyVersionId: ids.strategy,
      thresholdsVersion: 1,
      tier: 3,
    });
    await expect(
      createSourcingEvaluationRepository(
        execute,
      ).loadSourcingCandidateEvaluation({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        roleId: ids.role,
        sourcingRunResultId: ids.result,
      }),
    ).resolves.toMatchObject({
      evaluation: {
        criteria: [
          {
            fulfillment: "1.0000",
            scoreContribution: "33.33333333",
            severity: "0.0000",
          },
          {
            fulfillment: "0.0000",
            scoreContribution: "0.00000000",
            severity: "0.0000",
          },
        ],
        evidenceCoverage: "1.0000",
        score: "33.3333",
        tier: 3,
      },
      outcome: "available",
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_sourcing_candidate_evaluation",
    );
  });

  it("fails closed on an inconsistent protected tier", async () => {
    const execute = executor({
      allPositiveEvidenceUnknown: false,
      candidateEvaluationId: ids.evaluation,
      createdAt: "2026-09-09T15:00:00.000Z",
      criteria: [{}],
      evidenceCoverage: 1,
      hasLimitedEvidence: false,
      manualReviewRequired: false,
      outcome: "available",
      profileSnapshotId: ids.profile,
      rankingReason: "A supported fact exists.",
      rankingReasonCriterionIds: ["outbound_sales"],
      rankingReasonEvidence: [],
      score: 80,
      scoringCostPolicyId: "openai-gpt-5.6-terra-2026-09-09-v1",
      scoringPolicyVersion: 1,
      sourcingRunResultId: ids.result,
      strategyVersionId: ids.strategy,
      thresholdsVersion: 1,
      tier: 2,
    });
    await expect(
      createSourcingEvaluationRepository(
        execute,
      ).loadSourcingCandidateEvaluation({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        roleId: ids.role,
        sourcingRunResultId: ids.result,
      }),
    ).rejects.toThrow("Invalid protected Candidate-scoring criterion");
  });
});
