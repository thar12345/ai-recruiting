// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingRunResultsPage: vi.fn(),
  loadSourcingRunReviewFacets: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadSourcingRunResultsPage: mocks.loadSourcingRunResultsPage,
  loadSourcingRunReviewFacets: mocks.loadSourcingRunReviewFacets,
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

import {
  requirementLabelsForRun,
  loadSourcingChatCardsData,
  loadSourcingReviewActor,
  readSourcingCardsPage,
} from "./sourcing-chat-cards-data";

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
      hasNext: totalCount > pageNumber * 100,
      hasPrevious: pageNumber > 1,
      page: pageNumber,
      pageSize: 100 as const,
      rangeEnd: ids.length,
      rangeStart: ids.length === 0 ? 0 : 1,
      totalCount,
      totalPages: Math.ceil(totalCount / 100),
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

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.createDatabase.mockReturnValue(database);
  mocks.close.mockResolvedValue(undefined);
});

const runs = [{ banded: true, runId, strategyVersionId }];
/** What the chat knows of its current version: the pinned one, here. */
const current = {
  currentVersionId: strategyVersionId,
  labels: { "req-1": "SDR title", "req-2": "New York based" },
} as const;

describe("loadSourcingReviewActor", () => {
  it("names the signed-in Member", async () => {
    await expect(loadSourcingReviewActor()).resolves.toEqual({
      displayName: "Synthetic Operator",
      memberId: "member-id",
    });
  });
});

describe("readSourcingCardsPage", () => {
  it("reads one hundred rows of the band with their profiles and, for a checklist run, criteria", async () => {
    mocks.loadSourcingRunResultsPage.mockResolvedValue(page(["a"], "match"));
    mocks.loadSourcingRunReviewFacets.mockResolvedValue(facets(["a"]));

    const read = await readSourcingCardsPage(database as never, actor, {
      band: "match",
      page: 2,
      roleId,
      runId,
      strategyId: threadId,
    });

    expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: "auth-id",
        actorMemberId: "member-id",
        band: "match",
        company: null,
        page: 2,
        pageSize: 100,
        review: "all",
        roleId,
        runId,
        score: "all",
        strategyId: threadId,
        tier: "all",
      },
    );
    expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: "auth-id",
        actorMemberId: "member-id",
        includeCriteria: true,
        includeProfiles: true,
        resultIds: ["a"],
        roleId,
        runId,
      },
    );
    expect(read).toMatchObject({ ok: true, review: { runId } });
    if (!read.ok) throw new Error("expected a page");
    expect(read.rows[0]?.review?.reviewable).toBe(true);
  });

  it("asks for no criteria on a run written before the checklist", async () => {
    mocks.loadSourcingRunResultsPage.mockResolvedValue(
      page(["a"], null, "legacy"),
    );
    mocks.loadSourcingRunReviewFacets.mockResolvedValue(facets(["a"]));

    await readSourcingCardsPage(database as never, actor, {
      band: "all",
      page: 1,
      roleId,
      runId,
      strategyId: threadId,
    });

    expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ includeCriteria: false }),
    );
  });

  it.each([
    ["forbidden", { error: { code: "x", kind: "forbidden" }, ok: false }],
    ["not_found", { error: { code: "x", kind: "not_found" }, ok: false }],
  ])("reads a %s results refusal as that refusal", async (refusal, result) => {
    mocks.loadSourcingRunResultsPage.mockResolvedValue(result);

    await expect(
      readSourcingCardsPage(database as never, actor, {
        band: "match",
        page: 1,
        roleId,
        runId,
        strategyId: threadId,
      }),
    ).resolves.toEqual({ ok: false, refusal });
    expect(mocks.loadSourcingRunReviewFacets).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["role_not_found", "not_found"],
    ["run_not_found", "not_found"],
    ["invalid_request", "failed"],
  ])("reads the facets outcome %s as %s", async (outcome, refusal) => {
    mocks.loadSourcingRunResultsPage.mockResolvedValue(page(["a"], "match"));
    mocks.loadSourcingRunReviewFacets.mockResolvedValue({ outcome });

    await expect(
      readSourcingCardsPage(database as never, actor, {
        band: "match",
        page: 1,
        roleId,
        runId,
        strategyId: threadId,
      }),
    ).resolves.toEqual({ ok: false, refusal });
  });
});

describe("requirementLabelsForRun", () => {
  it("gives a run written before the checklist no labels to show", () => {
    expect(
      requirementLabelsForRun({ kind: "legacy" }, "other", current),
    ).toEqual({});
  });

  it("labels a checklist run pinned to the chat's current version from it", () => {
    expect(
      requirementLabelsForRun(
        { kind: "checklist" },
        strategyVersionId,
        current,
      ),
    ).toEqual(current.labels);
  });

  it.each([
    ["an earlier version", "version-1", current],
    ["no known version", null, current],
    [
      "a current version that is not a checklist",
      strategyVersionId,
      { ...current, labels: null },
    ],
    [
      "a chat with no current version",
      strategyVersionId,
      { currentVersionId: null, labels: null },
    ],
  ])(
    "labels a checklist run pinned to %s from nothing",
    (_name, version, source) => {
      expect(
        requirementLabelsForRun({ kind: "checklist" }, version, source),
      ).toBeNull();
    },
  );
});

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
      loadSourcingChatCardsData(roleId, threadId, runs, current),
    ).rejects.toThrow("auth redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reads nothing when there are no runs or no chat", async () => {
    await expect(
      loadSourcingChatCardsData(roleId, threadId, [], current),
    ).resolves.toEqual({});
    await expect(
      loadSourcingChatCardsData(roleId, null, runs, current),
    ).resolves.toEqual({});
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reads each band's first hundred and facets once, and labels from the version the run is pinned to", async () => {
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
      (await loadSourcingChatCardsData(roleId, threadId, runs, current))[runId],
    );

    expect(data.matches.rows.map((row) => row.resultId)).toEqual(["m1", "m2"]);
    expect(data.nearMisses.rows.map((row) => row.resultId)).toEqual(["n1"]);
    expect(data.requirementLabels).toEqual(current.labels);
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

    const loading = loadSourcingChatCardsData(roleId, threadId, runs, current);
    await vi.waitFor(() => {
      expect(started.sort()).toEqual(["match", "near_miss"]);
    });
    release?.();
    await loading;
  });

  it("never lends the current version's labels to a run pinned to an earlier one", async () => {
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

    // The persona was refined: the same requirement id now reads "10+ years".
    const loaded = await loadSourcingChatCardsData(roleId, threadId, runs, {
      currentVersionId: "version-2",
      labels: { "req-1": "10+ years of experience" },
    });

    expect(loaded[runId]).toEqual({
      reason: "requirements",
      status: "unavailable",
    });
    expect(JSON.stringify(loaded)).not.toContain("10+ years");
  });

  it("shows a run with nobody to show whatever version the chat is on", async () => {
    mocks.loadSourcingRunResultsPage.mockImplementation(
      async (_database: unknown, command: { band: string }) =>
        page([], command.band === "match" ? "match" : "near_miss"),
    );
    mocks.loadSourcingRunReviewFacets.mockResolvedValue(facets([]));

    const data = readyFor(
      (
        await loadSourcingChatCardsData(roleId, threadId, runs, {
          currentVersionId: "version-2",
          labels: null,
        })
      )[runId],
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
      (await loadSourcingChatCardsData(roleId, threadId, runs, current))[runId],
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
        await loadSourcingChatCardsData(
          roleId,
          threadId,
          [{ banded: false, runId, strategyVersionId }],
          current,
        )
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
      (await loadSourcingChatCardsData(roleId, threadId, runs, current))[runId],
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
        await loadSourcingChatCardsData(
          roleId,
          threadId,
          [{ banded: false, runId, strategyVersionId }],
          current,
        )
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
      loadSourcingChatCardsData(roleId, threadId, runs, current),
    ).resolves.toEqual({
      [runId]: { reason: "read", status: "unavailable" },
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable when the database cannot be opened", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no database");
    });

    await expect(
      loadSourcingChatCardsData(roleId, threadId, runs, current),
    ).resolves.toEqual({
      [runId]: { reason: "read", status: "unavailable" },
    });
  });
});
