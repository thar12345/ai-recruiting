// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadPreparation: vi.fn(),
  loadSummary: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (load) => {
  const actual = await load<typeof import("@provena/application")>();
  return { ...actual, loadSourcingRunSummary: mocks.loadSummary };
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
  filtersSchemaVersion: 2 as const,
  groundingChecksum: "b".repeat(64),
  mappingContractId:
    "crust-person-search-2025-11-01.strategy-filters-v2" as const,
  roleBrainVersionId: "00000000-0000-4000-8000-000000000004",
  strategyId: "00000000-0000-4000-8000-000000000005",
  strategyRootLockVersion: 7,
  strategyVersionId: "00000000-0000-4000-8000-000000000006",
});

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
          scoringMaximumMilliCredits: 0,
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
          exactStrategy,
          executionAvailable: true,
          roleActive: true,
          roleLockVersion: 3,
          status: "loaded",
        },
        policy: { defaultBatchSize: 300, searchMilliCreditsPerProfile: 30 },
        summary: {
          run: { createdAt: "2026-09-08T18:00:00.000Z", status: "queued" },
          status: "loaded",
        },
      },
      status: "loaded",
    });
    expect(JSON.stringify(result)).not.toContain("must-not-cross");
    expect(JSON.stringify(result)).not.toContain("linkedin.example");
    expect(mocks.close).toHaveBeenCalledOnce();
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
