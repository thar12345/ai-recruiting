// @vitest-environment node
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadPreparation: vi.fn(),
  loadProgress: vi.fn(),
  loadQuote: vi.fn(),
  loadRoutes: vi.fn(),
  loadSummary: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (load) => {
  const actual = await load<typeof import("@provena/application")>();
  return {
    ...actual,
    loadSourcingRunProgress: mocks.loadProgress,
    loadSourcingRunRetryQuote: mocks.loadQuote,
    loadSourcingRunRoutes: mocks.loadRoutes,
    loadSourcingRunSummary: mocks.loadSummary,
  };
});
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({
  webLogger: { error: vi.fn() },
}));

import { loadSourcingRunPanelData } from "./sourcing-run-data";

const exactStrategy = Object.freeze({
  approvalId: "00000000-0000-4000-8000-000000000001",
  companyBrainVersionId: "00000000-0000-4000-8000-000000000002",
  companyId: "00000000-0000-4000-8000-000000000003",
  contentChecksum: "a".repeat(64),
  criteriaSchemaVersion: 1 as const,
  filtersSchemaVersion: 3 as const,
  groundingChecksum: "b".repeat(64),
  mappingContractId:
    "crust-person-search-2025-11-01.strategy-filters-v3" as const,
  roleBrainVersionId: "00000000-0000-4000-8000-000000000004",
  strategyId: "00000000-0000-4000-8000-000000000005",
  strategyRootLockVersion: 7,
  strategyVersionId: "00000000-0000-4000-8000-000000000006",
});

function availableProgress(
  status: "partially_completed" | "queued" = "queued",
) {
  return {
    outcome: "available" as const,
    progress: {
      completionRevision: status === "partially_completed" ? 1 : 0,
      costs: {
        scoring: {
          authorizedMilliUsd: 52_800,
          measuredMilliUsd: 352,
          reservedMilliUsd: 176,
          unknownMaximumMilliUsd: 176,
        },
        search: {
          authorizedMilliCredits: 9_000,
          measuredMilliCredits: 8_700,
          unknownMaximumMilliCredits: 0,
        },
      },
      counts: {
        distinctResults: 298,
        eligible: 250,
        exclusions: {
          duplicate: 6,
          identityConflict: 2,
          recentContact: 10,
          suppressed: 5,
          total: 23,
        },
        limitedEvidence: 4,
        manualReview: 3,
        newlySurfaced: 250,
        qualified: 80,
        quarantined: 2,
        returned: 300,
        scoring: {
          cancelled: 0,
          deadLettered: 1,
          failed: 2,
          pending: 47,
          processing: 1,
          succeeded: 199,
        },
        tier1: 50,
        tier2: 80,
        tier3: 69,
      },
      countsProvisional: true,
      currentReviewable: {
        qualified: 77,
        reviewable: 190,
        suppressedSinceCompletion: 3,
      },
      expansionTrigger: "unavailable" as const,
      generation: 2,
      historicalCompletion:
        status === "partially_completed"
          ? {
              completedAt: "2026-09-09T19:00:00.000Z",
              completionRevision: 1,
              counts: {} as never,
              countsChecksum: "e".repeat(64),
              kind: "partial_results_retained" as const,
            }
          : null,
      progressChecksum: "d".repeat(64),
      roleId: "00000000-0000-4000-8000-000000000010",
      sourcingRunId: "00000000-0000-4000-8000-000000000009",
      status,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({
    close: mocks.close,
    loadSourcingRunPreparation: mocks.loadPreparation,
  });
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: "00000000-0000-4000-8000-000000000007",
    id: "00000000-0000-4000-8000-000000000008",
  });
  mocks.loadProgress.mockResolvedValue(availableProgress());
  mocks.loadQuote.mockResolvedValue({ outcome: "not_retryable" });
  mocks.loadRoutes.mockResolvedValue({
    outcome: "available",
    routes: [wholeRootRoute],
    sourcingRunId: "00000000-0000-4000-8000-000000000009",
  });
});

const wholeRootRoute = Object.freeze({
  allocation: null,
  attemptCount: 0,
  childId: null,
  cohort: null,
  cohortPlan: null,
  kind: "filtered" as const,
  duplicateAcrossRoutesCount: 0,
  ingestedCount: 0,
  ingestionState: null,
  intent: null,
  query: null,
  retrievalFitCounts: null,
  ordinal: 0,
  probeObservedAt: null,
  probeTotalCount: null,
  providerTotalCount: null,
  quarantinedCount: 0,
  replacementAuthorized: false,
  requestedLimit: 300,
  returnedCount: null,
  searchState: "not_started" as const,
  share: 100,
  sort: "profile_updated" as const,
});

describe("loadSourcingRunPanelData", () => {
  it("projects exact controls and the persisted summary without provider material", async () => {
    mocks.loadPreparation.mockResolvedValue({
      outcome: "loaded",
      preparation: {
        accountContext: { privateCapability: "must-not-cross" },
        approved: true,
        asOfDateUtc: "2026-09-08",
        excludedLinkedInProfileUrls: ["https://linkedin.example/private"],
        executionPolicy: {
          outcome: "available",
          scoringCostPolicyId: "a5-test",
          scoringReservationMilliUsdPerCandidate: 176,
        },
        feedbackReadiness: { outcome: "first_crust_run" },
        indexedValueChecks: [],
        maximumExclusions: 5_000,
        roleActive: true,
        roleLockVersion: 3,
        searchAdmissionProof: { privateProof: "must-not-cross" },
        strategy: { content: { privateFilter: true }, identity: exactStrategy },
        upstreamCurrent: true,
      },
    });
    mocks.loadSummary.mockResolvedValue({
      latestRun: {
        asOfDateUtc: "2026-09-08",
        companyBrainVersionId: exactStrategy.companyBrainVersionId,
        completedAt: null,
        createdAt: new Date("2026-09-08T18:00:00Z"),
        failureCode: null,
        netNewCount: 0,
        qualifiedCount: 0,
        requestedBatchSize: 300,
        returnedCount: 0,
        id: "00000000-0000-4000-8000-000000000009",
        requestHash: "c".repeat(64),
        roleBrainVersionId: exactStrategy.roleBrainVersionId,
        runNumber: 1,
        source: "crust_search",
        startedAt: null,
        status: "queued",
        strategyFeedbackReviewId: null,
        strategyVersionId: exactStrategy.strategyVersionId,
      },
      outcome: "ready",
      roleId: "00000000-0000-4000-8000-000000000010",
      roleStatus: "active",
      schemaVersion: 1,
    });

    const result = await loadSourcingRunPanelData(
      "00000000-0000-4000-8000-000000000010",
    );

    expect(result).toMatchObject({
      panel: {
        controls: {
          cohortCompanySearchMilliCredits: 0,
          exactStrategy,
          executionAvailable: true,
          roleActive: true,
          roleLockVersion: 3,
          status: "loaded",
        },
        policy: { defaultBatchSize: 300, searchMilliCreditsPerProfile: 30 },
        routes: { routes: [wholeRootRoute], status: "loaded" },
        summary: {
          controls: expect.objectContaining({
            canCancel: true,
            canCloseWithFailures: false,
            expectedGeneration: 2,
          }),
          run: {
            cost: {
              scoring: expect.objectContaining({ measuredMilliUsd: 352 }),
              search: expect.objectContaining({
                measuredMilliCredits: 8_700,
              }),
            },
            createdAt: "2026-09-08T18:00:00.000Z",
            currentReviewability: {
              qualified: 77,
              reviewable: 190,
              suppressedSinceCompletion: 3,
            },
            progress: expect.objectContaining({
              scoring: expect.objectContaining({
                failed: 2,
                succeeded: 199,
              }),
            }),
            status: "queued",
            workGeneration: 2,
          },
          status: "loaded",
        },
      },
      status: "loaded",
    });
    expect(JSON.stringify(result)).not.toContain("must-not-cross");
    expect(JSON.stringify(result)).not.toContain("linkedin.example");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps the Run summary when its per-route read is unavailable", async () => {
    mocks.loadPreparation.mockResolvedValue({ outcome: "unavailable" });
    mocks.loadSummary.mockResolvedValue({
      latestRun: {
        completedAt: null,
        createdAt: new Date("2026-09-08T18:00:00Z"),
        failureCode: null,
        id: "00000000-0000-4000-8000-000000000009",
        netNewCount: 0,
        qualifiedCount: 0,
        requestedBatchSize: 300,
        returnedCount: 0,
        runNumber: 1,
        startedAt: null,
        status: "queued",
      },
      outcome: "ready",
    });
    mocks.loadRoutes.mockResolvedValue({ outcome: "unavailable" });

    const result = await loadSourcingRunPanelData(
      "00000000-0000-4000-8000-000000000010",
    );

    expect(result).toMatchObject({
      panel: {
        routes: { status: "unavailable" },
        summary: { run: { runNumber: 1 }, status: "loaded" },
      },
      status: "loaded",
    });
    expect(mocks.loadRoutes).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        sourcingRunId: "00000000-0000-4000-8000-000000000009",
      }),
    );
  });

  it("keeps Draft activation available without Run execution or a summary", async () => {
    mocks.loadPreparation.mockResolvedValue({
      outcome: "loaded",
      preparation: {
        executionPolicy: { outcome: "unavailable" },
        feedbackReadiness: { outcome: "required" },
        roleActive: false,
        roleLockVersion: 3,
        strategy: { identity: exactStrategy },
      },
    });
    mocks.loadSummary.mockResolvedValue({ outcome: "unavailable" });

    const result = await loadSourcingRunPanelData(
      "00000000-0000-4000-8000-000000000010",
    );

    expect(result).toMatchObject({
      panel: {
        controls: {
          executionAvailable: false,
          roleActive: false,
          status: "loaded",
        },
        summary: { status: "unavailable" },
      },
      status: "loaded",
    });
  });

  it("loads an exact retry quote only for a partial latest Run", async () => {
    mocks.loadPreparation.mockResolvedValue({
      outcome: "loaded",
      preparation: {
        executionPolicy: { outcome: "unavailable" },
        feedbackReadiness: { outcome: "required" },
        roleActive: true,
        roleLockVersion: 3,
        strategy: { identity: exactStrategy },
      },
    });
    mocks.loadSummary.mockResolvedValue({
      latestRun: {
        completedAt: null,
        createdAt: new Date("2026-09-08T18:00:00Z"),
        failureCode: null,
        id: "00000000-0000-4000-8000-000000000009",
        netNewCount: 250,
        qualifiedCount: 80,
        requestedBatchSize: 300,
        returnedCount: 300,
        runNumber: 1,
        startedAt: new Date("2026-09-08T18:01:00Z"),
        status: "partially_completed",
      },
      outcome: "ready",
    });
    mocks.loadProgress.mockResolvedValue(
      availableProgress("partially_completed"),
    );
    mocks.loadQuote.mockResolvedValue({
      outcome: "available",
      quote: {
        additionalScoringMilliUsd: 352,
        additionalSearchMilliCredits: 0,
        evaluationReplacementCount: 2,
        expectedCompletionRevision: 1,
        expectedGeneration: 2,
        progressChecksum: "d".repeat(64),
        quoteChecksum: "f".repeat(64),
        retainedUnknownScoringMilliUsd: 176,
        retainedUnknownSearchMilliCredits: 0,
        searchReplacementRequired: false,
        sourcingRunId: "00000000-0000-4000-8000-000000000009",
      },
    });

    const result = await loadSourcingRunPanelData(
      "00000000-0000-4000-8000-000000000010",
    );

    expect(result).toMatchObject({
      panel: {
        summary: {
          controls: {
            canCancel: true,
            canCloseWithFailures: true,
            retryMissing: {
              quote: {
                additionalScoringMilliUsd: 352,
                quoteChecksum: "f".repeat(64),
              },
              status: "eligible",
            },
          },
        },
      },
    });
    expect(mocks.loadQuote).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        expectedCompletionRevision: 1,
        expectedGeneration: 2,
        expectedProgressChecksum: "d".repeat(64),
      }),
    );
  });

  it("preserves the authorization redirect outside the availability boundary", async () => {
    const redirectSignal = new Error("redirect-signal");
    mocks.loadPreparation.mockResolvedValue({ outcome: "forbidden" });
    mocks.loadSummary.mockResolvedValue({
      outcome: "forbidden",
      schemaVersion: 1,
    });
    mocks.redirect.mockImplementationOnce(() => {
      throw redirectSignal;
    });

    await expect(
      loadSourcingRunPanelData("00000000-0000-4000-8000-000000000010"),
    ).rejects.toBe(redirectSignal);
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
