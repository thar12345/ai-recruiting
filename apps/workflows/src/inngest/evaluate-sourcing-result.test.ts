// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  unavailableCandidateScorer,
  type CandidateScorer,
  type CandidateScoringOutcome,
} from "@provena/application";
import {
  createSourcingEvaluationRepository,
  type SourcingEvaluationQueryExecutor,
} from "@provena/database";
import { testUuid } from "@provena/testkit";

import {
  createEvaluateSourcingResult,
  deadLetterSourcingEvaluation,
  type SourcingResultEvaluationStore,
} from "./evaluate-sourcing-result";

const event = Object.freeze({
  data: Object.freeze({
    schemaVersion: 1 as const,
    sourcingRunId: testUuid(1),
    workItemId: testUuid(2),
    roleId: testUuid(3),
    generation: 1,
    deliveryOrdinal: 7,
    correlationId: testUuid(4),
  }),
  name: "provena/sourcing-result.evaluate.requested.v1" as const,
});

function store(): SourcingResultEvaluationStore {
  return {
    claimSourcingEvaluation: vi.fn(async () => ({
      outcome: "not_found" as const,
    })),
    failSourcingEvaluationInputTooLarge: vi.fn(async () => ({
      outcome: "failed" as const,
    })),
    loadSourcingEvaluationAttemptState: vi.fn(async () => ({
      outcome: "unsettled" as const,
    })),
    loadSourcingEvaluationInput: vi.fn(async () => ({
      outcome: "inactive" as const,
    })),
    markSourcingEvaluationCalling: vi.fn(async () => ({
      outcome: "stale" as const,
    })),
    markSourcingEvaluationDeliveryFailed: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    reconcileSourcingRun: vi.fn(async () => ({
      completionRevision: 1,
      countsChecksum: null,
      outcome: "reconciled" as const,
      status: "evaluating" as const,
    })),
    settleSourcingEvaluation: vi.fn(async () => ({
      outcome: "failed" as const,
    })),
  };
}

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

/**
 * The exact loader payload for a Strategy whose ordinal 1 is the hard
 * exclusion `management_only_exclusion`: only weighted criteria are projected.
 */
const hardExclusionLoaderResult = Object.freeze({
  asOfDateUtc: "2026-09-11",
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
  professionalEvidence: {
    certifications: absent("basic_profile.certifications"),
    currentEmployment: [],
    education: [],
    headline: present(
      "basic_profile.headline",
      "Senior IC engineer building distributed systems",
    ),
    honors: absent("basic_profile.honors"),
    location: {
      city: absent("basic_profile.location_city"),
      country: absent("basic_profile.location_country"),
      raw: absent("basic_profile.location_raw"),
      region: absent("basic_profile.location_region"),
    },
    pastEmployment: [],
    profileSummary: absent("basic_profile.profile_summary"),
    schemaVersion: 1,
    skills: absent("basic_profile.skills"),
  },
  profileContentChecksum: "a".repeat(64),
  profileSnapshotId: testUuid(20),
  prompt: {
    id: testUuid(21),
    schema: { type: "object" },
    schemaHash: "b".repeat(64),
    template: "Assess every criterion using only the supplied evidence.",
  },
  schemaVersion: 1,
  strategyVersionId: testUuid(22),
  workGeneration: 1,
  workItemId: event.data.workItemId,
});

/** Production repository mapping over scripted protected-function results. */
function hardExclusionDatabase() {
  const captured: { evaluation?: unknown; manifest?: unknown } = {};
  const execute: SourcingEvaluationQueryExecutor = async (query, ...values) => {
    const sql = query.join("?");
    const result = (value: Record<string, unknown>) => [
      { result: { schemaVersion: 1, ...value } },
    ];
    if (sql.includes("private.load_sourcing_candidate_evaluation_input("))
      return result(hardExclusionLoaderResult);
    if (sql.includes("private.claim_sourcing_candidate_evaluation(")) {
      captured.manifest = JSON.parse(String(values[6]));
      return result({
        aiRunId: testUuid(23),
        attemptId: testUuid(24),
        attemptNumber: 1,
        claimExpiresAt: "2026-09-12T00:02:00.000Z",
        maximumOutputTokens: 4_000,
        model: "gpt-5.6-terra",
        outcome: "claimed",
        provider: "openai",
        providerEffectKey: `v1|candidate_score|${testUuid(24)}`,
        requestTimeoutMilliseconds: 30_000,
        sdkMaxRetries: 0,
        storeResponses: false,
        toolsEnabled: false,
        workGeneration: 1,
      });
    }
    if (sql.includes("private.mark_sourcing_candidate_evaluation_calling("))
      return result({ outcome: "calling" });
    if (sql.includes("private.settle_sourcing_candidate_evaluation(")) {
      captured.evaluation = JSON.parse(String(values[5]));
      return result({
        candidateEvaluationId: testUuid(25),
        outcome: "accepted",
      });
    }
    throw new Error("Unexpected synthetic scoring query.");
  };
  const database: SourcingResultEvaluationStore = {
    ...createSourcingEvaluationRepository(execute),
    markSourcingEvaluationDeliveryFailed: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    reconcileSourcingRun: vi.fn(async () => ({
      completionRevision: 1,
      countsChecksum: null,
      outcome: "reconciled" as const,
      status: "evaluating" as const,
    })),
  };
  return { captured, database };
}

/** Grounds every weighted criterion in the one supplied headline. */
const headlineScorer: CandidateScorer = Object.freeze({
  configured: true,
  provider: "openai" as const,
  async score(
    request: Parameters<CandidateScorer["score"]>[0],
  ): Promise<CandidateScoringOutcome> {
    const input = JSON.parse(request.inputCanonicalJson) as {
      criteria: {
        effect: "penalty" | "positive";
        id: string;
        magnitude: 1 | 2 | 3;
      }[];
      professionalEvidence: { fieldId: string; valueJson: string | null }[];
    };
    const headline = input.professionalEvidence.find(
      (field) => field.fieldId === "basic_profile.headline",
    )!;
    const cited = { fieldId: headline.fieldId, valueJson: headline.valueJson };
    return {
      dispatched: true,
      inputTokenCount: 100,
      outcome: "succeeded",
      output: {
        assessments: input.criteria.map((criterion) =>
          criterion.effect === "positive"
            ? {
                criterionId: criterion.id,
                effect: criterion.effect,
                evidence: [cited],
                explanation:
                  "The headline states senior individual contributor work.",
                fulfillment: 1,
                magnitude: criterion.magnitude,
                outcome: "matched" as const,
                severity: 0,
              }
            : {
                criterionId: criterion.id,
                effect: criterion.effect,
                evidence: [],
                explanation: "No people management appears in the headline.",
                fulfillment: 0,
                magnitude: criterion.magnitude,
                outcome: "not_applicable" as const,
                severity: 0,
              },
        ),
        reason: {
          criterionIds: ["senior_ic_scope"],
          evidence: [cited],
          text: "Senior IC scope is supported by Senior IC engineer building distributed systems.",
        },
        schemaVersion: 1,
      },
      outputTokenCount: 50,
      providerResponseId: "resp_synthetic",
      usageMeasurementStatus: "measured",
    };
  },
});

describe("sourcing result evaluator with Strategy hard exclusions", () => {
  it("scores a Strategy whose hard exclusion precedes weighted criteria", async () => {
    const { captured, database } = hardExclusionDatabase();
    const fn = createEvaluateSourcingResult(
      new Inngest({ id: "sourcing-evaluator-hard-exclusion", isDev: true }),
      database,
      headlineScorer,
      {
        claimToken: () => testUuid(5),
        now: () => new Date("2026-09-12T00:00:00.000Z"),
      },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      evaluationId: testUuid(25),
      generation: 1,
      outcome: "accepted",
      runState: "evaluating",
      sourcingRunId: event.data.sourcingRunId,
      workItemId: event.data.workItemId,
    });
    expect(captured.manifest).toMatchObject({
      evaluationInput: {
        criteria: [
          { id: "senior_ic_scope", ordinal: 0 },
          { id: "people_manager_drift", ordinal: 2 },
        ],
      },
    });
    const evaluation = captured.evaluation as {
      assessments: { criterionId: string }[];
    };
    expect(
      evaluation.assessments.map((assessment) => assessment.criterionId),
    ).toEqual(["senior_ic_scope", "people_manager_drift"]);
    expect(JSON.stringify(captured)).not.toContain("management_only_exclusion");
  });
});

describe("sourcing result evaluator provider retry", () => {
  it("retries one definite provider failure inside the same attempt and settles its evidence", async () => {
    const { database } = hardExclusionDatabase();
    const settled: unknown[][] = [];
    const settle = database.settleSourcingEvaluation;
    const recordingDatabase: SourcingResultEvaluationStore = {
      ...database,
      settleSourcingEvaluation: async (input) => {
        settled.push([
          input.settlement.outcome,
          input.settlement.outcome === "failed"
            ? input.settlement.failureSubCode
            : null,
          input.settlement.providerRetry,
        ]);
        return settle(input);
      },
    };
    const score = vi
      .fn<CandidateScorer["score"]>()
      .mockResolvedValueOnce({
        dispatched: true,
        errorCode: "provider_unavailable",
        failureCause: "provider_http_server_error",
        inputTokenCount: null,
        outcome: "failed",
        outputTokenCount: null,
        providerResponseId: null,
        usageMeasurementStatus: "unknown",
      })
      .mockImplementation(headlineScorer.score);
    const fn = createEvaluateSourcingResult(
      new Inngest({ id: "sourcing-evaluator-provider-retry", isDev: true }),
      recordingDatabase,
      { configured: true, provider: "openai", score },
      {
        claimToken: () => testUuid(5),
        now: () => new Date("2026-09-12T00:00:00.000Z"),
      },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "accepted" });
    expect(score).toHaveBeenCalledTimes(2);
    expect(settled).toEqual([
      [
        "accepted",
        null,
        { retriedFailureSubCode: "provider_http_server_error" },
      ],
    ]);
  });

  it("retries a connection lost before any response once and settles its evidence", async () => {
    const { database } = hardExclusionDatabase();
    const settled: unknown[] = [];
    const settle = database.settleSourcingEvaluation;
    const recordingDatabase: SourcingResultEvaluationStore = {
      ...database,
      settleSourcingEvaluation: async (input) => {
        settled.push(input.settlement.providerRetry);
        return settle(input);
      },
    };
    const score = vi
      .fn<CandidateScorer["score"]>()
      .mockResolvedValueOnce({
        dispatched: true,
        errorCode: "provider_unavailable",
        failureCause: "provider_connection_lost",
        inputTokenCount: null,
        outcome: "failed",
        outputTokenCount: null,
        providerResponseId: null,
        usageMeasurementStatus: "unknown",
      })
      .mockImplementation(headlineScorer.score);
    const fn = createEvaluateSourcingResult(
      new Inngest({ id: "sourcing-evaluator-connection-retry", isDev: true }),
      recordingDatabase,
      { configured: true, provider: "openai", score },
      {
        claimToken: () => testUuid(5),
        now: () => new Date("2026-09-12T00:00:00.000Z"),
      },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "accepted" });
    expect(score).toHaveBeenCalledTimes(2);
    expect(settled).toEqual([
      { retriedFailureSubCode: "provider_connection_lost" },
    ]);
  });
});

describe("sourcing result evaluator", () => {
  it("passes the exact delivery ordinal into admission and returns safe state", async () => {
    const database = store();
    const fn = createEvaluateSourcingResult(
      new Inngest({ id: "sourcing-evaluator-test", isDev: true }),
      database,
      unavailableCandidateScorer,
      { claimToken: () => testUuid(5), now: () => new Date(0) },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      generation: 1,
      outcome: "inactive",
      runState: "evaluating",
      sourcingRunId: event.data.sourcingRunId,
      workItemId: event.data.workItemId,
    });
    expect(
      database.loadSourcingEvaluationInput,
    ).toHaveBeenCalledExactlyOnceWith({
      correlationId: event.data.correlationId,
      expectedDeliveryOrdinal: 7,
      expectedGeneration: 1,
      workItemId: event.data.workItemId,
    });
    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 2 }],
      retries: 5,
    });
  });

  it("dead-letters by exact ordinal without exposing malformed private data", async () => {
    const database = store();
    await expect(
      deadLetterSourcingEvaluation(database, event.data),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(
      database.markSourcingEvaluationDeliveryFailed,
    ).toHaveBeenCalledExactlyOnceWith({
      correlationId: event.data.correlationId,
      deliveryOrdinal: 7,
      generation: 1,
      roleId: event.data.roleId,
      sourcingRunId: event.data.sourcingRunId,
      workItemId: event.data.workItemId,
    });

    const privateSentinel = "private-profile-sentinel";
    const malformed = await deadLetterSourcingEvaluation(database, {
      profile: privateSentinel,
    });
    expect(malformed).toEqual({ outcome: "invalid_event" });
    expect(JSON.stringify(malformed)).not.toContain(privateSentinel);
  });

  it("wraps private store failures in a fixed workflow error", async () => {
    const database = store();
    vi.mocked(database.loadSourcingEvaluationInput).mockRejectedValue(
      new Error("private-profile-sentinel"),
    );
    const fn = createEvaluateSourcingResult(
      new Inngest({ id: "sourcing-evaluator-test", isDev: true }),
      database,
      unavailableCandidateScorer,
      { claimToken: () => testUuid(5), now: () => new Date(0) },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });
    expect(JSON.stringify(result.error)).toContain(
      "sourcing_evaluation_unavailable",
    );
    expect(JSON.stringify(result.error)).not.toContain(
      "private-profile-sentinel",
    );
  });
});
