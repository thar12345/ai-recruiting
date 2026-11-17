// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingCardProfiles: vi.fn(),
  loadSourcingDuplicateDecisionRows: vi.fn(),
  loadSourcingRunResultsPage: vi.fn(),
  loadSourcingRunReviewFacets: vi.fn(),
  loadSourcingVersionRequirementLabels: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async () => ({
  loadSourcingCardProfiles: mocks.loadSourcingCardProfiles,
  loadSourcingDuplicateDecisionRows: mocks.loadSourcingDuplicateDecisionRows,
  loadSourcingRunResultsPage: mocks.loadSourcingRunResultsPage,
  loadSourcingRunReviewFacets: mocks.loadSourcingRunReviewFacets,
  loadSourcingVersionRequirementLabels:
    mocks.loadSourcingVersionRequirementLabels,
  // The real query builder, so the tab and the agent tool stay one query.
  sourcingCardsBandQuery: (
    await vi.importActual<typeof import("@provena/application")>(
      "@provena/application",
    )
  ).sourcingCardsBandQuery,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import { loadSourcingChatCardsData } from "./sourcing-chat-cards-data";

const database = { close: mocks.close };
const actor = {
  authUserId: "auth-id",
  displayName: "Synthetic Operator",
  id: "member-id",
};
const roleId = "role-id";
const threadId = "thread-id";
const runId = "run-id";
const strategyVersionId = "version-id";

const reviewRun = {
  approvedCount: 0,
  readyCount: 0,
  rejectedCount: 0,
  rejectionReasons: {
    brain: [],
    brainVersionId: null,
    standardCatalogVersion: 1,
    standards: ["too_senior"],
  },
  roleActive: true,
  roleBrainApproved: true,
  runId,
  runSuperseded: false,
  undecidedCount: 0,
  unavailableCount: 0,
};

function resultRow(resultId: string, band: "match" | "near_miss" | null) {
  return {
    alsoIn: null,
    band,
    candidacyId: "candidacy-id",
    checklistEvidence: null,
    currentCompanyName: "Ramp",
    currentTitle: "AE",
    displayedScore: 80,
    eligibility: "eligible" as const,
    evaluatedScore: 80,
    evaluationKind: "checklist" as const,
    fullName: `Person ${resultId}`,
    fullyScored: true,
    headline: null,
    linkedinUrl: null,
    matchRank: 1,
    matchScore: 80,
    notFullyScored: false,
    providerRank: 1,
    rankingReason: null,
    resultId,
    scoringState: null,
    signalScores: {
      criteria: [],
      facts: {
        tenure: { averageMonths: null, currentMonths: null, employers: 0 },
        trajectory: {
          label: "unknown" as const,
          promotions: 0,
          spanMonths: null,
        },
      },
      judgementPending: 0,
      schemaVersion: 1,
    },
    tier: band === "match" ? 1 : 2,
  };
}

function page(
  ids: readonly string[],
  band: "match" | "near_miss" | null,
  kind: "checklist" | "legacy" = "checklist",
  pageNumber = 1,
  totalCount = ids.length,
) {
  return {
    ok: true as const,
    companyOptions: [],
    pagination: {
      hasNext: totalCount > pageNumber * 25,
      hasPrevious: pageNumber > 1,
      page: pageNumber,
      pageSize: 25 as const,
      rangeEnd: ids.length,
      rangeStart: ids.length === 0 ? 0 : 1,
      totalCount,
      totalPages: Math.ceil(totalCount / 25),
    },
    rows: ids.map((id) => resultRow(id, band)),
    run: {
      batchSize: 100,
      completedAt: new Date("2026-10-30T00:01:00Z"),
      createdAt: new Date("2026-10-30T00:00:00Z"),
      eligibleCount: totalCount,
      evaluationJobId: null,
      failureCode: null,
      hiddenCount: 0,
      id: runId,
      judgementCriteriaCount: 0,
      kind,
      matchCount: 0,
      missingCount: 0,
      nearMissCount: 0,
      netNewCount: totalCount,
      pendingJudgementCount: 0,
      requestedByName: null,
      returnedCount: totalCount,
      runNumber: 1,
      scoredCount: totalCount,
      source: "exa_search" as const,
      status: "completed",
    },
  };
}

function facets(ids: readonly string[]) {
  return {
    outcome: "loaded" as const,
    rows: ids.map((resultId) => ({
      candidacyId: "candidacy-id",
      candidacyLockVersion: "0",
      criteria: [],
      decision: null,
      profile: null,
      profileSnapshotId: "snapshot-id",
      resultId,
      reviewable: true,
      reviewDisposition: "pending" as const,
      strategyVersionId,
      unavailableReason: null,
    })),
    run: reviewRun,
  };
}

/** The card faces door's answer: a photo and a location per result. */
function faces(ids: readonly string[]) {
  return {
    outcome: "loaded" as const,
    rows: ids.map((resultId) => ({
      location: `Location of ${resultId}`,
      photoUrl: `https://images.example.test/${resultId}.jpg`,
      profile: null,
      resultId,
    })),
  };
}

/** The door's answer for one version: its requirement labels, by id. */
function versionLabels(
  versionId: string,
  labels: Readonly<Record<string, string>>,
) {
  return {
    outcome: "loaded" as const,
    versions: [
      {
        requirements: Object.entries(labels).map(([id, label]) => ({
          id,
          label,
        })),
        versionId,
      },
    ],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.loadSourcingVersionRequirementLabels.mockImplementation(
    async (_database: unknown, command: { versionIds: string[] }) =>
      versionLabels(command.versionIds[0] ?? "", pinnedLabels),
  );
  mocks.loadSourcingCardProfiles.mockImplementation(
    async (_database: unknown, command: { resultIds: string[] }) =>
      faces(command.resultIds),
  );
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.createDatabase.mockReturnValue(database);
  mocks.close.mockResolvedValue(undefined);
});

const runs = [{ banded: true, runId, strategyVersionId }];
/** The labels of the version the run is pinned to. */
const pinnedLabels = { "req-1": "SDR title", "req-2": "New York based" };

describe("loadSourcingChatCardsData", () => {
  const readyFor = (
    data:
      Awaited<ReturnType<typeof loadSourcingChatCardsData>>[string] | undefined,
  ) => {
    if (data?.status !== "ready") throw new Error("expected cards");
    return data;
  };
  const bands = () =>
    mocks.loadSourcingRunResultsPage.mock.calls.map(
      ([, command]) => (command as { band: string }).band,
    );

  it("guards on the Member before any read", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("auth redirect"));

    await expect(
      loadSourcingChatCardsData(roleId, threadId, runs),
    ).rejects.toThrow("auth redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reads nothing when there are no runs or no chat", async () => {
    await expect(
      loadSourcingChatCardsData(roleId, threadId, []),
    ).resolves.toEqual({});
    await expect(
      loadSourcingChatCardsData(roleId, null, runs),
    ).resolves.toEqual({});
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reads each band's first page, its facets and faces once, and labels from the version the run is pinned to", async () => {
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) =>
        command.band === "match"
          ? page(["m1", "m2"], "match")
          : page(["n1"], "near_miss"),
    );
    mocks.loadSourcingRunReviewFacets.mockImplementation(
      async (_database: unknown, command: { resultIds: string[] }) =>
        facets(command.resultIds),
    );

    const data = readyFor(
      (await loadSourcingChatCardsData(roleId, threadId, runs))[runId],
    );

    expect(data.matches.rows.map((row) => row.resultId)).toEqual(["m1", "m2"]);
    expect(data.nearMisses.rows.map((row) => row.resultId)).toEqual(["n1"]);
    expect(data.matches.rows[0]).toMatchObject({
      location: "Location of m1",
      photoUrl: "https://images.example.test/m1.jpg",
    });
    expect(
      mocks.loadSourcingCardProfiles.mock.calls.map(
        ([, command]) =>
          (command as { includeProfile: boolean }).includeProfile,
      ),
    ).toEqual([false, false]);
    expect(
      mocks.loadSourcingRunReviewFacets.mock.calls.map(
        ([, command]) =>
          (command as { includeProfiles: boolean }).includeProfiles,
      ),
    ).toEqual([false, false]);
    expect(data.requirementLabels).toEqual(pinnedLabels);
    expect(data.review).toMatchObject({ runId });
    expect(data.asOfUtc).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect([...bands()].sort()).toEqual(["match", "near_miss"]);
    expect(mocks.createDatabase).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("starts both band reads before either answers", async () => {
    const started: string[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) => {
        started.push(command.band);
        await gate;
        return command.band === "match"
          ? page(["m1"], "match")
          : page(["n1"], "near_miss");
      },
    );
    mocks.loadSourcingRunReviewFacets.mockImplementation(
      async (_database: unknown, command: { resultIds: string[] }) =>
        facets(command.resultIds),
    );

    const loading = loadSourcingChatCardsData(roleId, threadId, runs);
    await vi.waitFor(() => {
      expect(started.sort()).toEqual(["match", "near_miss"]);
    });
    release?.();
    await loading;
  });

  it("labels a run from its own pinned version, whatever the chat has been refined to since", async () => {
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) =>
        command.band === "match"
          ? page(["m1"], "match")
          : page([], "near_miss"),
    );
    mocks.loadSourcingRunReviewFacets.mockImplementation(
      async (_database: unknown, command: { resultIds: string[] }) =>
        facets(command.resultIds),
    );
    // The door answers for the version it was asked about, which is the run's.
    mocks.loadSourcingVersionRequirementLabels.mockImplementation(
      async (_database: unknown, command: { versionIds: string[] }) =>
        versionLabels(command.versionIds[0] ?? "", {
          "req-1": "5+ years of experience",
        }),
    );

    const data = readyFor(
      (await loadSourcingChatCardsData(roleId, threadId, runs))[runId],
    );

    expect(data.requirementLabels).toEqual({
      "req-1": "5+ years of experience",
    });
    expect(
      mocks.loadSourcingVersionRequirementLabels.mock.calls.map(
        ([, command]) => (command as { versionIds: string[] }).versionIds,
      ),
    ).toEqual([[strategyVersionId]]);
  });

  it("draws no cards when the labels cannot be read", async () => {
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) =>
        command.band === "match"
          ? page(["m1"], "match")
          : page([], "near_miss"),
    );
    mocks.loadSourcingRunReviewFacets.mockImplementation(
      async (_database: unknown, command: { resultIds: string[] }) =>
        facets(command.resultIds),
    );
    mocks.loadSourcingVersionRequirementLabels.mockRejectedValue(
      new Error("db"),
    );

    await expect(
      loadSourcingChatCardsData(roleId, threadId, runs),
    ).resolves.toEqual({ [runId]: { status: "unavailable" } });
  });

  it("shows a run with nobody to show whatever version the chat is on", async () => {
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) =>
        page([], command.band === "match" ? "match" : "near_miss"),
    );
    mocks.loadSourcingRunReviewFacets.mockResolvedValue(facets([]));

    const data = readyFor(
      (await loadSourcingChatCardsData(roleId, threadId, runs))[runId],
    );

    expect(data.requirementLabels).toEqual({});
  });

  it("carries a band with more than a page as a Show more", async () => {
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) =>
        command.band === "match"
          ? page(["m1"], "match", "checklist", 1, 250)
          : page([], "near_miss"),
    );
    mocks.loadSourcingRunReviewFacets.mockResolvedValue(facets(["m1"]));

    const data = readyFor(
      (await loadSourcingChatCardsData(roleId, threadId, runs))[runId],
    );

    expect(data.matches.pagination).toMatchObject({
      hasNext: true,
      totalCount: 250,
    });
    expect(data.nearMisses.pagination.hasNext).toBe(false);
  });

  it("reads a run that never banded its rows once, as one group of every row", async () => {
    mocks.loadSourcingRunResultsPage.mockResolvedValue(
      page(["a", "b"], null, "legacy"),
    );
    mocks.loadSourcingRunReviewFacets.mockImplementation(
      async (_database: unknown, command: { resultIds: string[] }) =>
        facets(command.resultIds),
    );

    const data = readyFor(
      (
        await loadSourcingChatCardsData(roleId, threadId, [
          { banded: false, runId, strategyVersionId },
        ])
      )[runId],
    );

    expect(data.run.kind).toBe("legacy");
    expect(data.matches.rows.map((row) => row.resultId)).toEqual(["a", "b"]);
    expect(data.nearMisses.rows).toEqual([]);
    // No matches read is thrown away before the read that was needed.
    expect(bands()).toEqual(["all"]);
    expect(data.requirementLabels).toEqual({});
  });

  it("corrects a guess that a run was banded with one more read", async () => {
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) =>
        command.band === "all"
          ? page(["a"], null, "legacy")
          : page([], null, "legacy"),
    );
    mocks.loadSourcingRunReviewFacets.mockImplementation(
      async (_database: unknown, command: { resultIds: string[] }) =>
        facets(command.resultIds),
    );

    const data = readyFor(
      (await loadSourcingChatCardsData(roleId, threadId, runs))[runId],
    );

    expect(data.matches.rows.map((row) => row.resultId)).toEqual(["a"]);
    expect([...bands()].sort()).toEqual(["all", "match", "near_miss"]);
  });

  it("corrects a guess that a run was not banded with one more read", async () => {
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) =>
        command.band === "match"
          ? page(["m1"], "match")
          : command.band === "near_miss"
            ? page([], "near_miss")
            : page(["m1"], "match"),
    );
    mocks.loadSourcingRunReviewFacets.mockImplementation(
      async (_database: unknown, command: { resultIds: string[] }) =>
        facets(command.resultIds),
    );

    const data = readyFor(
      (
        await loadSourcingChatCardsData(roleId, threadId, [
          { banded: false, runId, strategyVersionId },
        ])
      )[runId],
    );

    expect(data.matches.rows.map((row) => row.resultId)).toEqual(["m1"]);
    expect(bands()).toContain("near_miss");
  });

  it.each([
    [
      "a refused results read",
      () =>
        mocks.loadSourcingRunResultsPage.mockResolvedValue({
          error: { code: "x", kind: "not_found" },
          ok: false,
        }),
    ],
    [
      "a read that throws",
      () => mocks.loadSourcingRunResultsPage.mockRejectedValue(new Error("db")),
    ],
    [
      "a thrown faces read",
      () => {
        mocks.loadSourcingRunResultsPage.mockResolvedValue(
          page(["a"], "match"),
        );
        mocks.loadSourcingCardProfiles.mockRejectedValue(new Error("db"));
      },
    ],
    [
      "a faces refusal",
      () => {
        mocks.loadSourcingRunResultsPage.mockResolvedValue(
          page(["a"], "match"),
        );
        mocks.loadSourcingCardProfiles.mockResolvedValue({
          outcome: "invalid_request",
        });
      },
    ],
    [
      "a facets refusal",
      () => {
        mocks.loadSourcingRunResultsPage.mockResolvedValue(
          page(["a"], "match"),
        );
        mocks.loadSourcingRunReviewFacets.mockResolvedValue({
          outcome: "invalid_request",
        });
      },
    ],
  ])("is unavailable, never a throw, for %s", async (_name, arrange) => {
    arrange();

    await expect(
      loadSourcingChatCardsData(roleId, threadId, runs),
    ).resolves.toEqual({
      [runId]: { status: "unavailable" },
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable when the database cannot be opened", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no database");
    });

    await expect(
      loadSourcingChatCardsData(roleId, threadId, runs),
    ).resolves.toEqual({
      [runId]: { status: "unavailable" },
    });
  });
});
