import { describe, expect, it, vi } from "vitest";

import type {
  CandidateScorer,
  CandidateScoringOutcome,
  ExactSourcingEvaluationWorkInput,
  ExecuteSourcingEvaluationCommand,
  SourcingEvaluationStore,
} from "../src/sourcing-evaluation.ts";
import { executeSourcingEvaluation } from "../src/sourcing-evaluation.ts";

const ids = {
  aiRun: "00000000-0000-4000-8000-000000000001",
  attempt: "00000000-0000-4000-8000-000000000002",
  claim: "00000000-0000-4000-8000-000000000003",
  correlation: "00000000-0000-4000-8000-000000000004",
  evaluation: "00000000-0000-4000-8000-000000000005",
  profile: "00000000-0000-4000-8000-000000000006",
  prompt: "00000000-0000-4000-8000-000000000007",
  strategy: "00000000-0000-4000-8000-000000000008",
  work: "00000000-0000-4000-8000-000000000009",
} as const;

const unavailable = (sourceFieldId: string) => ({
  availability: "absent" as const,
  sourceFieldId,
  truncation: null,
  value: null,
});
const present = (sourceFieldId: string, value: unknown) => ({
  availability: "present" as const,
  sourceFieldId,
  truncation: null,
  value,
});

const loadedInput: ExactSourcingEvaluationWorkInput = {
  asOfDateUtc: "2026-09-11",
  correlationId: ids.correlation,
  criteria: {
    items: [
      {
        description: "Has explicit outbound sales experience",
        effect: "positive",
        hardConstraintFilterIds: [],
        id: "outbound_sales",
        label: "Outbound sales",
        magnitude: 3,
        ordinal: 0,
        weightLabel: "high",
      },
    ],
    schemaVersion: 1,
  },
  criteriaSchemaVersion: 1,
  criterionEvidence: null,
  retrieval: null,
  expectedGeneration: 1,
  policy: {
    costPolicyId: "openai.gpt-5.6-terra.2026-07-30.v1",
    inputMaximumUtf8Bytes: 64_000,
    inputSchemaVersion: 1,
    inputTokenReservation: 64_000,
    outputTokenMaximum: 4_000,
    profileSchemaVersion: 1,
    requestTimeoutMilliseconds: 30_000,
    scoringPolicyVersion: 1,
    thresholdsVersion: 1,
  },
  profileContentChecksum: "a".repeat(64),
  profileSnapshot: {
    certifications: unavailable("basic_profile.certifications"),
    currentEmployment: [],
    education: [],
    headline: present("basic_profile.headline", "Outbound sales leader"),
    honors: unavailable("basic_profile.honors"),
    location: {
      city: unavailable("basic_profile.location_city"),
      country: unavailable("basic_profile.location_country"),
      raw: unavailable("basic_profile.location_raw"),
      region: unavailable("basic_profile.location_region"),
    },
    pastEmployment: [],
    profileSummary: unavailable("basic_profile.profile_summary"),
    schemaVersion: 1,
    skills: unavailable("basic_profile.skills"),
  },
  profileSnapshotId: ids.profile,
  prompt: {
    id: ids.prompt,
    model: "gpt-5.6-terra",
    outputSchema: { reviewed: true },
    schemaHash: "b".repeat(64),
    schemaVersion: 1,
    template: "Assess every criterion using only the supplied evidence.",
  },
  strategyVersionId: ids.strategy,
  workItemId: ids.work,
};

const modelOutput = {
  assessments: [
    {
      criterionId: "outbound_sales",
      effect: "positive" as const,
      evidence: [
        {
          fieldId: "basic_profile.headline",
          valueJson: '"Outbound sales leader"',
        },
      ],
      explanation: "The headline explicitly states outbound sales leadership.",
      fulfillment: 1,
      magnitude: 3 as const,
      outcome: "matched" as const,
      severity: 0,
    },
  ],
  reason: {
    criterionIds: ["outbound_sales"],
    evidence: [
      {
        fieldId: "basic_profile.headline",
        valueJson: '"Outbound sales leader"',
      },
    ],
    text: "Outbound sales is supported by the headline Outbound sales leader.",
  },
  schemaVersion: 1 as const,
};

const succeeded: CandidateScoringOutcome = {
  dispatched: true,
  inputTokenCount: 211,
  outcome: "succeeded",
  output: modelOutput,
  outputTokenCount: 97,
  providerResponseId: "resp_synthetic",
  usageMeasurementStatus: "measured",
};

function fixture() {
  const load = vi
    .fn<SourcingEvaluationStore["loadSourcingEvaluationInput"]>()
    .mockResolvedValue({ input: loadedInput, outcome: "ready" });
  const claim = vi
    .fn<SourcingEvaluationStore["claimSourcingEvaluation"]>()
    .mockResolvedValue({
      attemptNumber: 1,
      fence: {
        aiRunId: ids.aiRun,
        attemptId: ids.attempt,
        claimToken: ids.claim,
        expectedGeneration: 1,
        providerEffectKey: `v1|candidate_score|${ids.attempt}`,
        workItemId: ids.work,
      },
      leaseExpiresAt: "2026-09-09T14:02:00.000Z",
      outcome: "claimed",
    });
  const mark = vi
    .fn<SourcingEvaluationStore["markSourcingEvaluationCalling"]>()
    .mockResolvedValue({ outcome: "calling" });
  const settle = vi
    .fn<SourcingEvaluationStore["settleSourcingEvaluation"]>()
    .mockResolvedValue({ evaluationId: ids.evaluation, outcome: "accepted" });
  const state = vi
    .fn<SourcingEvaluationStore["loadSourcingEvaluationAttemptState"]>()
    .mockResolvedValue({ outcome: "unsettled" });
  const failTooLarge = vi
    .fn<SourcingEvaluationStore["failSourcingEvaluationInputTooLarge"]>()
    .mockResolvedValue({ outcome: "failed" });
  const score = vi.fn<CandidateScorer["score"]>().mockResolvedValue(succeeded);
  const store: SourcingEvaluationStore = {
    claimSourcingEvaluation: claim,
    failSourcingEvaluationInputTooLarge: failTooLarge,
    loadSourcingEvaluationAttemptState: state,
    loadSourcingEvaluationInput: load,
    markSourcingEvaluationCalling: mark,
    settleSourcingEvaluation: settle,
  };
  const scorer: CandidateScorer = {
    configured: true,
    provider: "openai",
    score,
  };
  const run = () =>
    executeSourcingEvaluation(
      { scorer, store },
      {
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      },
      {
        claimToken: () => ids.claim,
        now: () => new Date("2026-09-09T14:00:00.000Z"),
      },
    );
  return { claim, failTooLarge, load, mark, run, score, settle, state };
}

function policyV2Input(
  evidenceScope: "import" | "search",
  pinned: Readonly<{
    evidenceKinds: readonly ("prose" | "title")[];
    resolvableOnSearch: boolean;
    resolvableOnThisScope: boolean;
  }>,
  classifierVersion = "strategy-criterion-evidence-v1",
): ExactSourcingEvaluationWorkInput {
  return {
    ...loadedInput,
    criterionEvidence: {
      classifierVersion,
      criteria: [{ criterionId: "outbound_sales", ...pinned }],
      evidenceScope,
    },
    policy: {
      ...loadedInput.policy,
      inputSchemaVersion: 2,
      profileSchemaVersion: 2,
      scoringPolicyVersion: 2,
    },
  };
}

describe("executeSourcingEvaluation with Strategy hard exclusions", () => {
  // Strategy ordinal 0 is a hard exclusion enforced by retrieval Filters; the
  // loader projects only weighted criteria, which keep their Strategy ordinals.
  const projectedAfterHardExclusion: ExactSourcingEvaluationWorkInput = {
    ...loadedInput,
    criteria: {
      items: [{ ...loadedInput.criteria.items[0]!, ordinal: 1 }],
      schemaVersion: 1,
    },
  };

  it("scores the weighted projection and keeps each Strategy ordinal", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: projectedAfterHardExclusion,
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    expect(f.claim.mock.calls[0]![0].inputManifest).toMatchObject({
      evaluationInput: { criteria: [{ id: "outbound_sales", ordinal: 1 }] },
    });
    expect(
      JSON.parse(f.score.mock.calls[0]![0].inputCanonicalJson),
    ).toMatchObject({ criteria: [{ id: "outbound_sales", ordinal: 1 }] });
  });

  it("never sends a hard exclusion to the model or its denominator under policy v2", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: {
        ...policyV2Input("import", {
          evidenceKinds: ["prose"],
          resolvableOnSearch: false,
          resolvableOnThisScope: true,
        }),
        criteria: {
          items: [
            {
              description: "Only manages people.",
              effect: "hard_exclude",
              hardConstraintFilterIds: ["exclude_management_only"],
              id: "management_only_exclusion",
              label: "Management only",
              magnitude: null,
              ordinal: 0,
              weightLabel: null,
            },
            { ...loadedInput.criteria.items[0]!, ordinal: 1 },
          ],
          schemaVersion: 1,
        },
      },
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    const sent = f.score.mock.calls[0]![0].inputCanonicalJson;
    expect(sent).not.toContain("management_only_exclusion");
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      evaluation: { scoringPolicyVersion: 2, tier: 1, unresolvableWeight: 0 },
      outcome: "accepted",
    });
  });

  it("refuses a projection whose ordinals are not strictly increasing", async () => {
    const f = fixture();
    const item = loadedInput.criteria.items[0]!;
    f.load.mockResolvedValue({
      input: {
        ...loadedInput,
        criteria: {
          items: [
            { ...item, ordinal: 2 },
            { ...item, id: "early_stage", label: "Early stage", ordinal: 1 },
          ],
          schemaVersion: 1,
        },
      },
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({ outcome: "invalid_input" });
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.score).not.toHaveBeenCalled();
  });
});

describe("executeSourcingEvaluation under scoring policy v2", () => {
  it("builds the scoped v2 envelope and settles a v2 evaluation", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: policyV2Input("import", {
        evidenceKinds: ["prose"],
        resolvableOnSearch: false,
        resolvableOnThisScope: true,
      }),
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    expect(f.claim.mock.calls[0]![0].inputManifest).toMatchObject({
      evaluationInput: {
        criteria: [
          {
            evidenceKinds: ["prose"],
            id: "outbound_sales",
            resolvableOnThisScope: true,
          },
        ],
        professionalEvidence: expect.arrayContaining([
          expect.objectContaining({
            availability: "absent",
            fieldId: "basic_profile.derived_current_tenure_months",
          }),
        ]),
        schemaVersion: 2,
      },
    });
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      evaluation: {
        needsEnrichedEvidence: false,
        scoringPolicyVersion: 2,
        tier: 1,
        unresolvableWeight: 0,
      },
      outcome: "accepted",
    });
  });

  it("settles a finding on an unresolvable Search criterion as invalid evidence", async () => {
    const f = fixture();
    f.settle.mockResolvedValue({ outcome: "failed" });
    f.load.mockResolvedValue({
      input: policyV2Input("search", {
        evidenceKinds: ["prose"],
        resolvableOnSearch: false,
        resolvableOnThisScope: false,
      }),
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      errorCode: "sourcing_scoring_evidence_invalid",
      outcome: "failed",
    });
  });

  it("fails closed before any claim when the pinned profile drifts from the classifier", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: policyV2Input("search", {
        evidenceKinds: ["title"],
        resolvableOnSearch: true,
        resolvableOnThisScope: true,
      }),
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({ outcome: "invalid_input" });
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.score).not.toHaveBeenCalled();
  });

  it("recomputes the exact pinned classifier version and refuses an unknown one", async () => {
    const prose = {
      evidenceKinds: ["prose"],
      resolvableOnSearch: false,
      resolvableOnThisScope: true,
    } as const;
    const pinnedV2 = fixture();
    pinnedV2.load.mockResolvedValue({
      input: policyV2Input("import", prose, "strategy-criterion-evidence-v2"),
      outcome: "ready",
    });
    await expect(pinnedV2.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });

    const unknownVersion = fixture();
    unknownVersion.load.mockResolvedValue({
      input: policyV2Input("import", prose, "strategy-criterion-evidence-v5"),
      outcome: "ready",
    });
    await expect(unknownVersion.run()).resolves.toEqual({
      outcome: "invalid_input",
    });
    expect(unknownVersion.claim).not.toHaveBeenCalled();
  });

  it("refuses a v2 policy without pinned criterion evidence", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: {
        ...policyV2Input("search", {
          evidenceKinds: ["prose"],
          resolvableOnSearch: false,
          resolvableOnThisScope: false,
        }),
        criterionEvidence: null,
      },
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({ outcome: "unavailable" });
    expect(f.claim).not.toHaveBeenCalled();
  });
});

describe("executeSourcingEvaluation", () => {
  it("durably fences one call and settles code-computed score and usage", async () => {
    const f = fixture();
    await expect(f.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    expect(f.claim).toHaveBeenCalledTimes(1);
    expect(f.claim.mock.calls[0]![0]).toMatchObject({
      estimatedInputTokens: expect.any(Number),
      expectedDeliveryOrdinal: 0,
      inputManifest: {
        evaluationInput: {
          criteria: [{ id: "outbound_sales" }],
          professionalEvidence: expect.arrayContaining([
            expect.objectContaining({
              fieldId: "basic_profile.headline",
              valueJson: '"Outbound sales leader"',
            }),
          ]),
        },
        profileSnapshotId: ids.profile,
        strategyVersionId: ids.strategy,
      },
      inputManifestChecksum: expect.stringMatching(/^[0-9a-f]{64}$/u),
      leaseSeconds: 90,
    });
    expect(f.mark).toHaveBeenCalledTimes(1);
    expect(f.score).toHaveBeenCalledTimes(1);
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      evaluation: { score: "100.0000", tier: 1 },
      invocation: {
        inputTokenCount: 211,
        outputTokenCount: 97,
        usageMeasurementStatus: "measured",
      },
      outcome: "accepted",
    });
  });

  it("settles disabled configuration before calling state", async () => {
    const f = fixture();
    const store = {
      claimSourcingEvaluation: f.claim,
      failSourcingEvaluationInputTooLarge: f.failTooLarge,
      loadSourcingEvaluationAttemptState: f.state,
      loadSourcingEvaluationInput: f.load,
      markSourcingEvaluationCalling: f.mark,
      settleSourcingEvaluation: f.settle,
    };
    await executeSourcingEvaluation(
      {
        scorer: {
          configured: false,
          provider: "openai",
          score: f.score,
        },
        store,
      },
      {
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      },
      {
        claimToken: () => ids.claim,
        now: () => new Date("2026-09-09T14:00:00Z"),
      },
    );
    expect(f.mark).not.toHaveBeenCalled();
    expect(f.score).not.toHaveBeenCalled();
    expect(f.settle.mock.calls[0]![0].settlement).toEqual({
      dispatched: false,
      errorCode: "provider_not_configured",
      failureSubCode: null,
      invocation: {
        inputTokenCount: null,
        outputTokenCount: null,
        providerResponseId: null,
        usageMeasurementStatus: "unknown",
      },
      outcome: "failed",
      providerRetry: null,
    });
  });

  it("never redispatches an already-calling attempt", async () => {
    const f = fixture();
    f.mark.mockResolvedValue({ outcome: "already_calling" });
    await expect(f.run()).resolves.toEqual({
      outcome: "reconciliation_required",
    });
    expect(f.score).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });

  it("stores invalid evidence as failure with measured usage", async () => {
    const f = fixture();
    f.settle.mockResolvedValue({ outcome: "failed" });
    f.score.mockResolvedValue({
      ...succeeded,
      output: {
        ...modelOutput,
        assessments: [
          {
            ...modelOutput.assessments[0]!,
            evidence: [
              {
                fieldId: "basic_profile.headline",
                valueJson: '"Invented achievement"',
              },
            ],
          },
        ],
      },
    });
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      dispatched: true,
      errorCode: "sourcing_scoring_evidence_invalid",
      invocation: { inputTokenCount: 211, outputTokenCount: 97 },
      outcome: "failed",
    });
  });

  it("persists the exact assessment refusal as the failure sub-code", async () => {
    const f = fixture();
    f.settle.mockResolvedValue({ outcome: "failed" });
    f.score.mockResolvedValue({
      ...succeeded,
      output: {
        ...modelOutput,
        assessments: [
          {
            ...modelOutput.assessments[0]!,
            evidence: [
              { fieldId: "employment.current.0.title", valueJson: null },
            ],
          },
        ],
      },
    });
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      errorCode: "sourcing_scoring_evidence_invalid",
      failureSubCode: "sourcing_scoring_evidence_reference_invalid",
      outcome: "failed",
      providerRetry: null,
    });
  });

  const unavailableOutcome = (
    failureCause:
      | "provider_connection_lost"
      | "provider_connection_not_established"
      | "provider_http_server_error",
  ): CandidateScoringOutcome => ({
    dispatched: failureCause !== "provider_connection_not_established",
    errorCode: "provider_unavailable",
    failureCause,
    inputTokenCount: null,
    outcome: "failed",
    outputTokenCount: null,
    providerResponseId: null,
    usageMeasurementStatus: "unknown",
  });

  it("retries a definite unbilled provider failure once inside the same fence", async () => {
    const f = fixture();
    f.score
      .mockResolvedValueOnce(unavailableOutcome("provider_http_server_error"))
      .mockResolvedValueOnce(succeeded);
    await expect(f.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    expect(f.claim).toHaveBeenCalledTimes(1);
    expect(f.mark).toHaveBeenCalledTimes(1);
    expect(f.score).toHaveBeenCalledTimes(2);
    expect(f.score.mock.calls[1]![0]).toEqual(f.score.mock.calls[0]![0]);
    expect(f.settle).toHaveBeenCalledTimes(1);
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      invocation: { inputTokenCount: 211, outputTokenCount: 97 },
      outcome: "accepted",
      providerRetry: { retriedFailureSubCode: "provider_http_server_error" },
    });
  });

  it("settles the second failure after its one retry and never calls a third time", async () => {
    const f = fixture();
    f.settle.mockResolvedValue({ outcome: "failed" });
    f.score
      .mockResolvedValueOnce(
        unavailableOutcome("provider_connection_not_established"),
      )
      .mockResolvedValue(unavailableOutcome("provider_http_server_error"));
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.score).toHaveBeenCalledTimes(2);
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      dispatched: true,
      errorCode: "provider_unavailable",
      failureSubCode: "provider_http_server_error",
      outcome: "failed",
      providerRetry: {
        retriedFailureSubCode: "provider_connection_not_established",
      },
    });
  });

  it("retries a connection lost before any response once when it carries no usage or response id", async () => {
    const f = fixture();
    f.score
      .mockResolvedValueOnce(unavailableOutcome("provider_connection_lost"))
      .mockResolvedValueOnce(succeeded);
    await expect(f.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    expect(f.claim).toHaveBeenCalledTimes(1);
    expect(f.mark).toHaveBeenCalledTimes(1);
    expect(f.score).toHaveBeenCalledTimes(2);
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      outcome: "accepted",
      providerRetry: { retriedFailureSubCode: "provider_connection_lost" },
    });
  });

  it("never retries a lost connection that shows the request reached the provider, or a thrown scorer", async () => {
    for (const evidence of [
      { providerResponseId: "resp_synthetic" },
      {
        inputTokenCount: 211,
        outputTokenCount: 0,
        usageMeasurementStatus: "measured" as const,
      },
    ]) {
      const lost = fixture();
      lost.settle.mockResolvedValue({ outcome: "failed" });
      lost.score.mockResolvedValue({
        ...unavailableOutcome("provider_connection_lost"),
        ...evidence,
      });
      await expect(lost.run()).resolves.toEqual({ outcome: "failed" });
      expect(lost.score).toHaveBeenCalledTimes(1);
      expect(lost.settle.mock.calls[0]![0].settlement).toMatchObject({
        failureSubCode: "provider_connection_lost",
        providerRetry: null,
      });
    }

    const thrown = fixture();
    thrown.settle.mockResolvedValue({ outcome: "failed" });
    thrown.score.mockRejectedValue(new Error("synthetic scorer defect"));
    await expect(thrown.run()).resolves.toEqual({ outcome: "failed" });
    expect(thrown.score).toHaveBeenCalledTimes(1);
    expect(thrown.settle.mock.calls[0]![0].settlement).toMatchObject({
      dispatched: true,
      errorCode: "provider_unavailable",
      failureSubCode: "scorer_threw",
      providerRetry: null,
    });
  });

  it("does not retry when the claim lease cannot hold another request deadline", async () => {
    const f = fixture();
    f.settle.mockResolvedValue({ outcome: "failed" });
    f.score.mockResolvedValue(unavailableOutcome("provider_http_server_error"));
    const times = [
      new Date("2026-09-09T14:00:00.000Z"),
      new Date("2026-09-09T14:01:31.000Z"),
    ];
    await executeSourcingEvaluation(
      {
        scorer: { configured: true, provider: "openai", score: f.score },
        store: {
          claimSourcingEvaluation: f.claim,
          failSourcingEvaluationInputTooLarge: f.failTooLarge,
          loadSourcingEvaluationAttemptState: f.state,
          loadSourcingEvaluationInput: f.load,
          markSourcingEvaluationCalling: f.mark,
          settleSourcingEvaluation: f.settle,
        },
      },
      {
        correlationId: ids.correlation,
        expectedDeliveryOrdinal: 0,
        expectedGeneration: 1,
        workItemId: ids.work,
      },
      {
        claimToken: () => ids.claim,
        now: () => times.shift() ?? new Date("2026-09-09T14:01:59.000Z"),
      },
    );
    expect(f.score).toHaveBeenCalledTimes(1);
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      failureSubCode: "provider_http_server_error",
      providerRetry: null,
    });
  });

  const stage2Policy = {
    ...loadedInput.policy,
    outputTokenMaximum: 8_000,
    requestTimeoutMilliseconds: 90_000,
  };
  const claimedWithLease = (leaseExpiresAt: string) =>
    ({
      attemptNumber: 1,
      fence: {
        aiRunId: ids.aiRun,
        attemptId: ids.attempt,
        claimToken: ids.claim,
        expectedGeneration: 1,
        providerEffectKey: `v1|candidate_score|${ids.attempt}`,
        workItemId: ids.work,
      },
      leaseExpiresAt,
      outcome: "claimed",
    }) as const;

  it("sends and leases the Stage-2 limits its loaded cost policy pins", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: { ...loadedInput, policy: stage2Policy },
      outcome: "ready",
    });
    f.claim.mockResolvedValue(claimedWithLease("2026-09-09T14:03:30.000Z"));
    await expect(f.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    expect(f.claim.mock.calls[0]![0].leaseSeconds).toBe(210);
    expect(f.score.mock.calls[0]![0].limits).toEqual({
      claimLeaseSeconds: 210,
      maximumOutputTokens: 8_000,
      requestTimeoutMilliseconds: 90_000,
    });
  });

  it("refuses an output cap and deadline no cost policy reviewed before any claim", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: {
        ...loadedInput,
        policy: { ...stage2Policy, requestTimeoutMilliseconds: 60_000 },
      },
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({ outcome: "unavailable" });
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.score).not.toHaveBeenCalled();
  });

  it("settles a Stage-2 claim whose lease cannot hold the deadline without calling", async () => {
    const f = fixture();
    f.settle.mockResolvedValue({ outcome: "failed" });
    f.load.mockResolvedValue({
      input: { ...loadedInput, policy: stage2Policy },
      outcome: "ready",
    });
    f.claim.mockResolvedValue(claimedWithLease("2026-09-09T14:01:30.000Z"));
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.mark).not.toHaveBeenCalled();
    expect(f.score).not.toHaveBeenCalled();
    expect(f.settle.mock.calls[0]![0].settlement).toMatchObject({
      dispatched: false,
      errorCode: "provider_timeout",
      outcome: "failed",
    });
  });

  it("re-reads once after uncertain settlement and never calls twice", async () => {
    const f = fixture();
    f.settle.mockRejectedValue(new Error("lost acknowledgement"));
    f.state.mockResolvedValue({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    await expect(f.run()).resolves.toEqual({
      evaluationId: ids.evaluation,
      outcome: "accepted",
    });
    expect(f.score).toHaveBeenCalledTimes(1);
    expect(f.settle).toHaveBeenCalledTimes(1);
    expect(f.state).toHaveBeenCalledExactlyOnceWith({
      attemptId: ids.attempt,
      claimToken: ids.claim,
    });
  });

  it("fails an input that cannot fit its request limit before reserving budget", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: {
        ...loadedInput,
        prompt: { ...loadedInput.prompt, template: "x".repeat(63_900) },
      },
      outcome: "ready",
    });
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.failTooLarge).toHaveBeenCalledExactlyOnceWith({
      correlationId: ids.correlation,
      expectedDeliveryOrdinal: 0,
      expectedGeneration: 1,
      workItemId: ids.work,
    });
    expect(f.claim).not.toHaveBeenCalled();
    expect(f.mark).not.toHaveBeenCalled();
    expect(f.score).not.toHaveBeenCalled();
  });

  it("fails a rubric the pinned prompt leaves no room for, never as configuration", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: {
        ...loadedInput,
        prompt: { ...loadedInput.prompt, template: "x".repeat(63_500) },
      },
      outcome: "ready",
    });
    f.failTooLarge.mockResolvedValue({ outcome: "stale" });
    await expect(f.run()).resolves.toEqual({ outcome: "stale" });
    expect(f.failTooLarge).toHaveBeenCalledOnce();
    expect(f.claim).not.toHaveBeenCalled();
  });

  it("keeps a failed pre-claim write retryable as unavailable", async () => {
    const f = fixture();
    f.load.mockResolvedValue({
      input: {
        ...loadedInput,
        prompt: { ...loadedInput.prompt, template: "x".repeat(63_900) },
      },
      outcome: "ready",
    });
    f.failTooLarge.mockRejectedValue(new Error("connection reset"));
    await expect(f.run()).resolves.toEqual({ outcome: "unavailable" });
  });

  it("settles an adapter size refusal as an undispatched input_too_large failure", async () => {
    const f = fixture();
    f.score.mockResolvedValue({
      dispatched: false,
      errorCode: "input_too_large",
      inputTokenCount: null,
      outcome: "failed",
      outputTokenCount: null,
      providerResponseId: null,
      usageMeasurementStatus: "unknown",
    });
    f.settle.mockResolvedValue({ outcome: "failed" });
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.settle.mock.calls[0]![0].settlement).toEqual({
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
    });
    expect(f.failTooLarge).not.toHaveBeenCalled();
  });

  it("rejects malformed delivery ordinals and extra private command data", async () => {
    const f = fixture();
    await expect(
      executeSourcingEvaluation(
        {
          scorer: { configured: true, provider: "openai", score: f.score },
          store: {
            claimSourcingEvaluation: f.claim,
            failSourcingEvaluationInputTooLarge: f.failTooLarge,
            loadSourcingEvaluationAttemptState: f.state,
            loadSourcingEvaluationInput: f.load,
            markSourcingEvaluationCalling: f.mark,
            settleSourcingEvaluation: f.settle,
          },
        },
        {
          correlationId: ids.correlation,
          expectedDeliveryOrdinal: -1,
          expectedGeneration: 1,
          workItemId: ids.work,
          profile: "private sentinel",
        } as ExecuteSourcingEvaluationCommand,
        {
          claimToken: () => ids.claim,
          now: () => new Date("2026-09-09T14:00:00Z"),
        },
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(f.load).not.toHaveBeenCalled();
  });
});
