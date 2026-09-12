import {
  sourcingProfessionalSearchProjectionV1,
  sourcingProfessionalSearchProjectionV2,
} from "@provena/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  activateRoleForSourcing,
  crustEndpointPaths,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
  loadSourcingRunSummary,
  prepareSourcingRunRequest,
  projectSourcingSearchAdmissionProofV2,
  projectStrategyCrustCapabilityContextV1,
  requestSourcingRun,
  type CrustAccountCapabilityObservation,
  type CrustCapability,
  type CrustEndpointCapability,
  type SourcingRunPreparation,
} from "../src/index.ts";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const asOfDateUtc = "2026-09-08";
const observedAt = "2026-09-08T11:55:00.000Z";
const searchFieldSet = new Set<string>(crustSearchCapabilityFields);

const content = {
  criteria: {
    items: [
      {
        description: "Has led developer platform work.",
        effect: "positive",
        hardConstraintFilterIds: [],
        id: "platform",
        label: "Platform leadership",
        magnitude: 3,
        ordinal: 0,
        weightLabel: "high",
      },
    ],
    schemaVersion: 1,
  },
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          id: "current_job",
          kind: "same_employment",
          predicate: {
            children: [
              {
                field: "current_title",
                id: "title",
                kind: "text",
                match: "phrase",
                polarity: "include",
                value: "VP Engineering",
              },
              {
                field: "current_role_description",
                id: "description",
                kind: "text",
                match: "phrase",
                polarity: "include",
                value: "developer platform",
              },
            ],
            id: "current_job_predicate",
            kind: "all",
          },
          scope: "current",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 3,
  },
} as const;

const identity = {
  approvalId: id("1"),
  companyBrainVersionId: id("2"),
  companyId: id("3"),
  contentChecksum: "a".repeat(64),
  criteriaSchemaVersion: 1,
  filtersSchemaVersion: 3,
  groundingChecksum: "b".repeat(64),
  mappingContractId:
    "crust-person-search-2025-11-01.strategy-filters-v3" as const,
  roleBrainVersionId: id("4"),
  strategyId: id("5"),
  strategyRootLockVersion: 7,
  strategyVersionId: id("6"),
} as const;

const actor = {
  actorAuthUserId: id("7"),
  actorMemberId: id("8"),
} as const;

function endpoint(capability: CrustCapability): CrustEndpointCapability {
  return {
    access: "granted",
    capability,
    effectiveRateLimitRpm: 30,
    fields: crustKnownResponseFields.map((field) => ({
      availability: searchFieldSet.has(field) ? "enabled" : "unknown",
      field,
    })),
    path: crustEndpointPaths[capability],
  };
}

function accountObservation(): CrustAccountCapabilityObservation {
  return {
    apiVersion: "2025-11-01",
    billingEvidence: null,
    creditsRemaining: 500,
    endpoints: {
      contactEnrichment: endpoint("contact_enrichment"),
      profileEnrich: endpoint("profile_enrich"),
      search: endpoint("search"),
    },
    expiresAt: "2026-09-08T12:40:00.000Z",
    globalErrorCode: null,
    globalStatus: "connected",
    observedAt,
    retryAfterMs: null,
    schemaVersion: 1,
    tokenLimitRpm: 60,
  };
}

function preparation(
  patch: Partial<SourcingRunPreparation> = {},
): SourcingRunPreparation {
  const observation = accountObservation();
  const accountContext = projectStrategyCrustCapabilityContextV1({
    capturedAt: "2026-09-08T12:00:00.000Z",
    observation,
  });
  const searchAdmissionProof = projectSourcingSearchAdmissionProofV2(
    {
      apiVersion: observation.apiVersion,
      endpoints: observation.endpoints,
      tokenLimitRpm: observation.tokenLimitRpm,
    },
    observation.creditsRemaining,
    observation.observedAt,
  );
  if (accountContext === null || searchAdmissionProof === null) {
    throw new Error("Invalid test capability evidence");
  }
  return {
    accountContext,
    approved: true,
    asOfDateUtc,
    excludedLinkedInProfileUrls: [],
    executionPolicy: {
      outcome: "available",
      profileSchemaVersion: 1,
      scoringCostPolicyId: "openai-scoring-cost-v1",
      scoringPolicyVersion: 1,
      scoringReservationMilliUsdPerCandidate: 140,
    },
    feedbackReadiness: { outcome: "first_crust_run" },
    indexedValueChecks: [
      {
        field: "current_title",
        filterId: "title",
        requestedValue: "VP Engineering",
        status: "exact",
        suggestions: [],
      },
    ],
    maximumExclusions: 5_000,
    roleActive: true,
    roleLockVersion: 9,
    searchAdmissionProof,
    strategy: { content, identity },
    upstreamCurrent: true,
    ...patch,
  };
}

function startCommand() {
  return {
    ...actor,
    correlationId: id("9"),
    expectedRoleLockVersion: 9,
    expectedStrategy: identity,
    idempotencyKey: id("10"),
    requestedBatchSize: 300,
    roleId: id("11"),
    strategyFeedbackReviewId: null,
  } as const;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Role sourcing activation", () => {
  it("passes only the strict reviewed command to the transaction owner", async () => {
    const activatedAt = new Date("2026-09-08T12:00:00.000Z");
    const activate = vi.fn().mockResolvedValue({
      activatedAt,
      outcome: "activated",
      replayed: false,
      reviewedTimeZone: "America/Toronto",
      roleId: id("11"),
      roleLockVersion: 10,
      schemaVersion: 1,
    });
    const result = await activateRoleForSourcing(
      { activateRoleForSourcing: activate },
      {
        ...actor,
        correlationId: id("9"),
        expectedRoleLockVersion: 9,
        expectedStrategy: identity,
        idempotencyKey: id("10"),
        reviewedTimeZone: "America/Toronto",
        roleId: id("11"),
      },
    );
    expect(result).toEqual({
      activation: {
        activatedAt,
        replayed: false,
        reviewedTimeZone: "America/Toronto",
        roleId: id("11"),
        roleLockVersion: 10,
      },
      ok: true,
      outcome: "activated",
    });
    expect(activate).toHaveBeenCalledOnce();
    expect(activate.mock.calls[0]?.[0]).not.toHaveProperty("query");
  });

  it("rejects an invalid time zone before the store", async () => {
    const activate = vi.fn();
    await expect(
      activateRoleForSourcing(
        { activateRoleForSourcing: activate },
        {
          ...actor,
          correlationId: id("9"),
          expectedRoleLockVersion: 9,
          expectedStrategy: identity,
          idempotencyKey: id("10"),
          reviewedTimeZone: "America/Not_A_Zone",
          roleId: id("11"),
        },
      ),
    ).resolves.toEqual({
      error: {
        code: "role_activation_invalid_request",
        kind: "validation",
      },
      ok: false,
    });
    expect(activate).not.toHaveBeenCalled();
  });
});

describe("canonical sourcing Run preparation", () => {
  it.each([100, 300, 499, 500])(
    "reserves scoring for exactly %i requested candidates",
    async (requestedBatchSize) => {
      const result = await prepareSourcingRunRequest({
        command: { ...startCommand(), requestedBatchSize },
        preparation: preparation({
          executionPolicy: {
            outcome: "available",
            profileSchemaVersion: 1,
            scoringCostPolicyId: "reviewed-scoring-policy",
            scoringPolicyVersion: 1,
            scoringReservationMilliUsdPerCandidate: 176,
          },
        }),
      });
      expect(result).toMatchObject({
        ok: true,
        intent: {
          scoringMaximumMilliCredits: requestedBatchSize * 176,
          reservedSearchMilliCredits: requestedBatchSize * 30,
        },
      });
    },
  );

  it.each([0, -1, 0.5, Number.MAX_SAFE_INTEGER, Number.NaN])(
    "refuses invalid scoring reservation %s before intent",
    async (reservation) => {
      const result = await prepareSourcingRunRequest({
        command: startCommand(),
        preparation: preparation({
          executionPolicy: {
            outcome: "available",
            profileSchemaVersion: 1,
            scoringCostPolicyId: "reviewed-scoring-policy",
            scoringPolicyVersion: 1,
            scoringReservationMilliUsdPerCandidate: reservation,
          },
        }),
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "sourcing_run_execution_unavailable" },
      });
    },
  );

  it("pins request, capability and cost identities without I/O or a clock", async () => {
    const fetch = vi.fn(() => {
      throw new Error("unexpected provider call");
    });
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(Date, "now").mockImplementation(() => {
      throw new Error("unexpected current clock");
    });
    const result = await prepareSourcingRunRequest({
      command: startCommand(),
      preparation: preparation(),
    });
    expect(result).toMatchObject({
      intent: {
        asOfDateUtc,
        exclusionHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
        expectedStrategy: identity,
        indexedValueChecks: [
          {
            field: "current_title",
            filterId: "title",
            requestedValue: "VP Engineering",
            status: "exact",
            suggestions: [],
          },
        ],
        indexedValueChecksChecksum: expect.stringMatching(/^[0-9a-f]{64}$/u),
        maximumExclusions: 5_000,
        preparedRequest: {
          asOfDateUtc,
          compilerId: "strategy-crustdata-compiler-v3",
          exclusionHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
          projectionHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
          request: { limit: 300 },
          requestHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
        },
        projectionHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
        reservedSearchMilliCredits: 9_000,
        scoringCostPolicyId: "openai-scoring-cost-v1",
        scoringMaximumMilliCredits: 42_000,
        scoringPolicyVersion: 1,
        searchAdmissionProof: { schemaVersion: 2 },
        sourcingContractVersion: 1,
        strategyFeedbackReviewId: null,
        thresholdsVersion: 1,
      },
      ok: true,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses stale identities, unavailable execution and incoherent proof", async () => {
    await expect(
      prepareSourcingRunRequest({
        command: { ...startCommand(), query: "untrusted" } as ReturnType<
          typeof startCommand
        >,
        preparation: preparation(),
      }),
    ).resolves.toMatchObject({
      error: { code: "sourcing_run_invalid_request" },
      ok: false,
    });
    await expect(
      prepareSourcingRunRequest({
        command: {
          ...startCommand(),
          expectedRoleLockVersion: 8,
        },
        preparation: preparation(),
      }),
    ).resolves.toMatchObject({
      error: { code: "sourcing_run_stale" },
      ok: false,
    });
    await expect(
      prepareSourcingRunRequest({
        command: startCommand(),
        preparation: preparation({
          executionPolicy: { outcome: "unavailable" },
        }),
      }),
    ).resolves.toMatchObject({
      error: { code: "sourcing_run_execution_unavailable" },
      ok: false,
    });
    await expect(
      prepareSourcingRunRequest({
        command: startCommand(),
        preparation: preparation({ searchAdmissionProof: null }),
      }),
    ).resolves.toMatchObject({
      error: { code: "sourcing_run_capability_proof_invalid" },
      ok: false,
    });
  });

  it("allows the first Crust Run and requires the exact accepted repeat review", async () => {
    const reviewId = id("12");
    await expect(
      prepareSourcingRunRequest({
        command: startCommand(),
        preparation: preparation({
          feedbackReadiness: { outcome: "required" },
        }),
      }),
    ).resolves.toMatchObject({
      error: { code: "sourcing_run_feedback_required" },
      ok: false,
    });
    await expect(
      prepareSourcingRunRequest({
        command: { ...startCommand(), strategyFeedbackReviewId: reviewId },
        preparation: preparation({
          feedbackReadiness: {
            outcome: "accepted",
            strategyFeedbackReviewId: reviewId,
          },
        }),
      }),
    ).resolves.toMatchObject({
      intent: { strategyFeedbackReviewId: reviewId },
      ok: true,
    });
  });
});

describe("scoring-policy-selected Search projection", () => {
  it("requests the V2 projection and scoring policy v2 when the active policy reads snapshot v2", async () => {
    const result = await prepareSourcingRunRequest({
      command: startCommand(),
      preparation: preparation({
        executionPolicy: {
          outcome: "available",
          profileSchemaVersion: 2,
          scoringCostPolicyId: "openai-gpt-5.6-terra-2026-09-11-v3",
          scoringPolicyVersion: 2,
          scoringReservationMilliUsdPerCandidate: 176,
        },
      }),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.intent.scoringPolicyVersion).toBe(2);
    expect(result.intent.preparedRequest.request.fields).toEqual([
      ...sourcingProfessionalSearchProjectionV2,
    ]);
  });

  it("keeps V1 requests for a V1 policy and refuses an unreadable pairing", async () => {
    const v1 = await prepareSourcingRunRequest({
      command: startCommand(),
      preparation: preparation(),
    });
    expect(v1.ok && v1.intent.preparedRequest.request.fields).toEqual([
      ...sourcingProfessionalSearchProjectionV1,
    ]);
    const unreadable = await prepareSourcingRunRequest({
      command: startCommand(),
      preparation: preparation({
        executionPolicy: {
          outcome: "available",
          profileSchemaVersion: 2,
          scoringCostPolicyId: "reviewed-scoring-policy",
          scoringPolicyVersion: 1,
          scoringReservationMilliUsdPerCandidate: 176,
        },
      }),
    });
    expect(unreadable).toMatchObject({
      error: { code: "sourcing_run_execution_unavailable" },
      ok: false,
    });
  });
});

describe("sourcing Run orchestration and read", () => {
  it("persists the server-prepared intent and returns a replay-safe summary", async () => {
    const loadSourcingRunPreparation = vi.fn().mockResolvedValue({
      outcome: "loaded",
      preparation: preparation(),
    });
    const startSourcingRun = vi.fn().mockResolvedValue({
      correlationId: id("9"),
      jobRunId: id("13"),
      outboxEventId: id("14"),
      outcome: "created",
      replayed: false,
      requestedBatchSize: 300,
      requestHash: "c".repeat(64),
      roleId: id("11"),
      runNumber: 1,
      schemaVersion: 1,
      sourcingRunId: id("15"),
      status: "queued",
    });
    await expect(
      requestSourcingRun(
        { loadSourcingRunPreparation, startSourcingRun },
        startCommand(),
      ),
    ).resolves.toEqual({
      ok: true,
      outcome: "created",
      run: {
        correlationId: id("9"),
        jobRunId: id("13"),
        outboxEventId: id("14"),
        replayed: false,
        requestedBatchSize: 300,
        requestHash: "c".repeat(64),
        roleId: id("11"),
        runNumber: 1,
        sourcingRunId: id("15"),
        status: "queued",
      },
    });
    expect(startSourcingRun).toHaveBeenCalledOnce();
    expect(startSourcingRun.mock.calls[0]?.[0]).toMatchObject({
      preparedRequest: { request: { limit: 300 } },
      searchAdmissionProof: { schemaVersion: 2 },
    });
  });

  it("contains independent summary read failures", async () => {
    const command = { ...actor, roleId: id("11") };
    const load = vi.fn().mockResolvedValue({
      latestRun: null,
      outcome: "ready",
      roleId: id("11"),
      roleStatus: "active",
      schemaVersion: 1,
    });
    await expect(
      loadSourcingRunSummary({ loadSourcingRunSummary: load }, command),
    ).resolves.toEqual({
      latestRun: null,
      outcome: "ready",
      roleId: id("11"),
      roleStatus: "active",
      schemaVersion: 1,
    });
    load.mockRejectedValueOnce(new Error("private detail"));
    await expect(
      loadSourcingRunSummary({ loadSourcingRunSummary: load }, command),
    ).resolves.toEqual({ outcome: "unavailable" });
  });
});
