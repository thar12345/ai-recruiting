// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingRunReviewFacets: vi.fn(),
  loadSourcingRunResultsPage: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadSourcingRunReviewFacets: mocks.loadSourcingRunReviewFacets,
  loadSourcingRunResultsPage: mocks.loadSourcingRunResultsPage,
  loadSourcingWorkspace: mocks.loadSourcingWorkspace,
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
  loadSourcingResultsData,
  loadSourcingReviewActor,
} from "./sourcing-results-data";

const database = { close: mocks.close };
const actor = { id: "member-id", authUserId: "auth-id" };
const page = {
  page: 4,
  pageSize: 25 as const,
  company: "name:later company",
  tier: "2" as const,
  score: "50_to_80" as const,
  band: "all" as const,
  review: "all" as const,
  view: "focus" as const,
  runId: "selected-run",
  runInvalid: false,
};
const read = {
  ok: true as const,
  rows: [],
  companyOptions: [{ value: "name:later company", label: "Later Company" }],
  pagination: {
    page: 4,
    pageSize: 25 as const,
    totalCount: 124,
    totalPages: 5,
    rangeStart: 76,
    rangeEnd: 100,
    hasPrevious: true,
    hasNext: true,
  },
  run: {
    id: "selected-run",
    runNumber: 2,
    status: "completed",
    batchSize: 200,
    returnedCount: 124,
    netNewCount: 124,
    failureCode: null,
    createdAt: new Date("2026-09-23T00:00:00Z"),
    completedAt: new Date("2026-09-23T00:01:00Z"),
    eligibleCount: 124,
    scoredCount: 124,
    missingCount: 0,
    evaluationJobId: null,
    judgementCriteriaCount: 0,
  },
};

const reviewRun = {
  approvedCount: 1,
  readyCount: 1,
  rejectedCount: 0,
  rejectionReasons: {
    brain: [],
    brainVersionId: null,
    standardCatalogVersion: 1,
    standards: ["too_senior"],
  },
  roleActive: true,
  roleBrainApproved: true,
  runId: "selected-run",
  runSuperseded: false,
  undecidedCount: 2,
  unavailableCount: 0,
};
function facetRow(resultId: string) {
  return {
    candidacyId: "candidacy-id",
    candidacyLockVersion: "0",
    decision: null,
    profile: null,
    profileSnapshotId: "snapshot-id",
    resultId,
    reviewable: true,
    reviewDisposition: "pending" as const,
    strategyVersionId: "version-id",
    unavailableReason: null,
  };
}
function facetsOutcome(resultIds: readonly string[]) {
  return {
    outcome: "loaded" as const,
    rows: resultIds.map(facetRow),
    run: reviewRun,
  };
}
const row = {
  alsoIn: null,
  band: null,
  candidacyId: "candidacy-id",
  checklistEvidence: null,
  currentCompanyName: "Ramp",
  currentTitle: "AE",
  displayedScore: 80,
  eligibility: "eligible" as const,
  evaluatedScore: 80,
  evaluationKind: "judgement" as const,
  fullName: "Jane Doe",
  fullyScored: true,
  headline: null,
  linkedinUrl: null,
  matchRank: 1,
  matchScore: 80,
  notFullyScored: false,
  providerRank: 1,
  rankingReason: null,
  resultId: "result-one",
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
  tier: 2,
};

const minimalProfile = {
  collectionEvidence: {
    currentEmployment: {
      invalidWithinLimitCount: 0,
      omittedByLimitCount: 0,
      receivedCount: 0,
    },
    pastEmployment: {
      invalidWithinLimitCount: 0,
      omittedByLimitCount: 0,
      receivedCount: 0,
    },
    schools: {
      invalidWithinLimitCount: 0,
      omittedByLimitCount: 0,
      receivedCount: 0,
    },
  },
  currentCompanyName: null,
  currentEmployment: [],
  currentTitle: null,
  fullName: "Jane Doe",
  headline: null,
  linkedinUrl: null,
  location: null,
  pastEmployment: [],
  photoUrl: null,
  richerDetailsSaved: true,
  schools: [],
};

describe("sourcing results data", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadSourcingRunResultsPage.mockReset().mockResolvedValue(read);
    mocks.loadSourcingRunReviewFacets
      .mockReset()
      .mockResolvedValue(facetsOutcome([]));
    mocks.loadSourcingWorkspace.mockReset().mockResolvedValue({
      ok: true,
      snapshot: { currentVersion: null, strategyId: "strategy-id" },
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
  });

  it("passes the exact filtered page to the protected application read", async () => {
    const result = await loadSourcingResultsData("role-id", null, page);
    expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: "role-id",
      runId: "selected-run",
      page: 4,
      pageSize: 25,
      company: "name:later company",
      tier: "2",
      score: "50_to_80",
      band: "all",
      review: "all",
      strategyId: "strategy-id",
    });
    expect(result).toMatchObject({
      status: "ready",
      view: {
        outcome: "loaded",
        pagination: { page: 4, totalCount: 124 },
        run: { eligibleCount: 124, scoredCount: 124 },
      },
    });
  });

  it("passes the Decision filter to the page read (PRO-329)", async () => {
    await loadSourcingResultsData("role-id", null, {
      ...page,
      review: "undecided",
    });
    expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ review: "undecided" }),
    );
  });

  it("names today's UTC day for the card view (PRO-331)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T23:30:00Z"));

    const loaded = await loadSourcingResultsData("role-id", null, page);
    expect(loaded).toMatchObject({ asOfUtc: "2026-10-09", status: "ready" });

    mocks.loadSourcingRunResultsPage.mockResolvedValue({
      error: {
        code: "sourcing_run_results_no_completed_run",
        kind: "not_found",
      },
      ok: false,
    });
    const empty = await loadSourcingResultsData("role-id", null, page);
    expect(empty).toMatchObject({
      asOfUtc: "2026-10-09",
      status: "ready",
      view: { outcome: "no_completed_run" },
    });
  });

  describe("review facets (PRO-329)", () => {
    it("reads the page's result ids with profiles, for the loaded run", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        rows: [row, { ...row, resultId: "result-two", matchRank: 2 }],
      });
      mocks.loadSourcingRunReviewFacets.mockResolvedValue(
        facetsOutcome(["result-one", "result-two"]),
      );

      await loadSourcingResultsData("role-id", null, page);

      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledWith(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        includeProfiles: true,
        includeCriteria: false,
        resultIds: ["result-one", "result-two"],
        roleId: "role-id",
        runId: "selected-run",
      });
    });

    it("reads profiles for every view (PRO-370)", async () => {
      await loadSourcingResultsData("role-id", null, page);
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenLastCalledWith(
        database,
        expect.objectContaining({ includeProfiles: true }),
      );

      await loadSourcingResultsData("role-id", null, {
        ...page,
        view: "cards",
      });
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenLastCalledWith(
        database,
        expect.objectContaining({ includeProfiles: true }),
      );
    });

    it("reads judged criteria only for a checklist run (PRO-347)", async () => {
      await loadSourcingResultsData("role-id", null, page);
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenLastCalledWith(
        database,
        expect.objectContaining({ includeCriteria: false }),
      );

      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: { ...read.run, kind: "checklist" as const },
      });
      await loadSourcingResultsData("role-id", null, {
        ...page,
        band: "match",
      });
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenLastCalledWith(
        database,
        expect.objectContaining({ includeCriteria: true }),
      );
    });

    it("attaches a loaded profile to its row", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        rows: [row],
      });
      mocks.loadSourcingRunReviewFacets.mockResolvedValue({
        outcome: "loaded",
        rows: [
          {
            ...facetRow("result-one"),
            profile: {
              profile: minimalProfile,
              schemaVersion: 4,
              status: "loaded",
            },
          },
        ],
        run: reviewRun,
      });

      const result = await loadSourcingResultsData("role-id", null, {
        ...page,
        view: "cards",
      });

      if (result.status !== "ready" || result.view.outcome !== "loaded") {
        throw new Error("unreachable");
      }
      expect(result.view.rows[0]?.review?.profile).toMatchObject({
        profile: { fullName: "Jane Doe" },
        status: "loaded",
      });
    });

    it("carries an unsupported profile as such", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        rows: [row],
      });
      mocks.loadSourcingRunReviewFacets.mockResolvedValue({
        outcome: "loaded",
        rows: [
          {
            ...facetRow("result-one"),
            profile: { status: "unsupported_profile" },
          },
        ],
        run: reviewRun,
      });

      const result = await loadSourcingResultsData("role-id", null, {
        ...page,
        view: "cards",
      });

      if (result.status !== "ready" || result.view.outcome !== "loaded") {
        throw new Error("unreachable");
      }
      expect(result.view.rows[0]?.review?.profile).toEqual({
        status: "unsupported_profile",
      });
    });

    it("attaches a loaded facet to its row by id and carries the run facet", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        rows: [row, { ...row, resultId: "result-two", matchRank: 2 }],
      });
      mocks.loadSourcingRunReviewFacets.mockResolvedValue(
        facetsOutcome(["result-one"]),
      );

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(result).toMatchObject({
        review: {
          status: "ready",
          run: { approvedCount: 1, roleActive: true, undecidedCount: 2 },
        },
        status: "ready",
      });
      if (result.status !== "ready" || result.view.outcome !== "loaded") {
        throw new Error("unreachable");
      }
      expect(result.view.rows[0]?.review).toMatchObject({
        candidacyLockVersion: "0",
        reviewable: true,
      });
      expect(result.view.rows[1]?.review).toBeNull();
    });

    it("leaves the results readable when the facet read throws", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        rows: [row],
      });
      mocks.loadSourcingRunReviewFacets.mockRejectedValue(new Error("boom"));

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(result).toMatchObject({
        review: { status: "unavailable" },
        status: "ready",
      });
      if (result.status !== "ready" || result.view.outcome !== "loaded") {
        throw new Error("unreachable");
      }
      expect(result.view.rows[0]?.review).toBeNull();
    });

    it("leaves the results readable when the facet read refuses", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        rows: [row],
      });
      mocks.loadSourcingRunReviewFacets.mockResolvedValue({
        outcome: "run_not_found",
      });

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(result).toMatchObject({ review: { status: "unavailable" } });
    });

    it("does not read facets when no run has completed", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        error: {
          code: "sourcing_run_results_no_completed_run",
          kind: "not_found",
        },
        ok: false,
      });

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(mocks.loadSourcingRunReviewFacets).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        review: { status: "unavailable" },
        view: { outcome: "no_completed_run" },
      });
    });
  });

  it("keeps whole-run review read on an empty filtered page", async () => {
    mocks.loadSourcingRunResultsPage.mockResolvedValue({
      ...read,
      pagination: {
        page: 1,
        pageSize: 25,
        totalCount: 0,
        totalPages: 0,
        rangeStart: 0,
        rangeEnd: 0,
        hasPrevious: false,
        hasNext: false,
      },
    });
    const result = await loadSourcingResultsData("role-id", null, {
      ...page,
      page: 1,
    });
    expect(result).toMatchObject({
      status: "ready",
      view: {
        rows: [],
        run: { eligibleCount: 124 },
        pagination: { totalCount: 0 },
      },
    });
    expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledOnce();
    expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ includeProfiles: true, resultIds: [] }),
    );
  });

  it("loads the latest run when a pinned run was removed", async () => {
    mocks.loadSourcingRunResultsPage
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: "sourcing_run_results_run_not_found",
          kind: "not_found",
        },
      })
      .mockResolvedValueOnce({
        ...read,
        run: { ...read.run, id: "latest-run" },
      });

    const result = await loadSourcingResultsData("role-id", null, page);

    expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledTimes(2);
    expect(mocks.loadSourcingRunResultsPage).toHaveBeenNthCalledWith(
      2,
      database,
      expect.objectContaining({ roleId: "role-id", runId: null }),
    );
    expect(result).toMatchObject({
      status: "ready",
      view: { outcome: "loaded", run: { id: "latest-run" } },
    });
    expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ runId: "latest-run" }),
    );
  });

  it("fails closed for a malformed explicit run before opening a database", async () => {
    expect(
      await loadSourcingResultsData("role-id", null, {
        ...page,
        runInvalid: true,
      }),
    ).toEqual({ status: "unavailable" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  describe("checklist runs (S1, PRO-300)", () => {
    const checklistRun = {
      ...read.run,
      kind: "checklist" as const,
      matchCount: 3,
      nearMissCount: 1,
      hiddenCount: 2,
    };

    it("re-reads once scoped to 'match' when the caller made no band choice", async () => {
      mocks.loadSourcingRunResultsPage
        .mockResolvedValueOnce({ ...read, run: checklistRun })
        .mockResolvedValueOnce({
          ...read,
          run: checklistRun,
          pagination: { ...read.pagination, totalCount: 3 },
        });

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledTimes(2);
      expect(mocks.loadSourcingRunResultsPage).toHaveBeenNthCalledWith(
        1,
        database,
        expect.objectContaining({ band: "all" }),
      );
      expect(mocks.loadSourcingRunResultsPage).toHaveBeenNthCalledWith(
        2,
        database,
        expect.objectContaining({ band: "match", runId: "selected-run" }),
      );
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledWith(
        database,
        expect.objectContaining({ runId: "selected-run" }),
      );
      expect(result).toMatchObject({
        status: "ready",
        view: { pagination: { totalCount: 3 } },
      });
    });

    it("never re-reads when the caller already chose a band", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: checklistRun,
      });

      await loadSourcingResultsData("role-id", null, {
        ...page,
        band: "near_miss",
      });

      expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledTimes(1);
    });

    it("loads the current strategy's requirement labels for a checklist run", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: checklistRun,
      });
      mocks.loadSourcingWorkspace.mockResolvedValue({
        ok: true,
        snapshot: {
          strategyId: "strategy-id",
          currentVersion: {
            spec: {
              kind: "checklist",
              schemaVersion: 1,
              filters: [],
              ranking: [],
              sort: "stable",
              requirements: [
                {
                  id: "worked-at-ramp",
                  label: "Worked at Ramp",
                  rule: {
                    kind: "employer",
                    quantifier: "any",
                    companyIds: [1],
                    values: ["Ramp"],
                  },
                  allowance: { min: null, max: null },
                  origin: "agent",
                },
              ],
              definitions: [],
              notes: { assumptions: [], answers: [] },
            },
          },
        },
      });

      const result = await loadSourcingResultsData("role-id", null, {
        ...page,
        band: "match",
      });

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        "role-id",
        null,
      );
      expect(result).toMatchObject({
        status: "ready",
        requirementLabels: { "worked-at-ramp": "Worked at Ramp" },
      });
    });

    it("falls back to no labels when the current version is not a checklist", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: checklistRun,
      });

      const result = await loadSourcingResultsData("role-id", null, {
        ...page,
        band: "match",
      });

      expect(result).toMatchObject({
        status: "ready",
        requirementLabels: {},
      });
    });
  });

  describe("the Role's thread (PRO-326)", () => {
    it("reads results for the Role's default thread", async () => {
      await loadSourcingResultsData("role-id", null, page);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        "role-id",
        null,
      );
      expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledWith(
        database,
        expect.objectContaining({ strategyId: "strategy-id" }),
      );
    });

    it("has no results to read for a Role with no thread", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({
        ok: true,
        snapshot: { currentVersion: null, strategyId: null },
      });

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(mocks.loadSourcingRunResultsPage).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        status: "ready",
        view: { outcome: "no_completed_run" },
      });
    });

    it("is unavailable when the thread cannot be resolved", async () => {
      mocks.loadSourcingWorkspace.mockRejectedValue(new Error("boom"));

      expect(await loadSourcingResultsData("role-id", null, page)).toEqual({
        status: "unavailable",
      });
      expect(mocks.loadSourcingRunResultsPage).not.toHaveBeenCalled();
    });
  });

  describe("the chat the URL names (PRO-327)", () => {
    const chatId = "30000000-0000-4000-8000-000000000001";

    it("reads the named chat and reads its run through that chat", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({
        ok: true,
        snapshot: { currentVersion: null, strategyId: chatId },
      });

      const result = await loadSourcingResultsData("role-id", chatId, page);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        "role-id",
        chatId,
      );
      expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledWith(
        database,
        expect.objectContaining({ strategyId: chatId }),
      );
      expect(result).toMatchObject({ status: "ready", threadId: chatId });
    });

    it("falls back to the default chat when the named one is not the Role's, and says which", async () => {
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce({
          error: { code: "sourcing_workspace_thread_not_found" },
          ok: false,
        })
        .mockResolvedValueOnce({
          ok: true,
          snapshot: { currentVersion: null, strategyId: "default-chat" },
        });

      const result = await loadSourcingResultsData("role-id", chatId, page);

      expect(mocks.loadSourcingWorkspace).toHaveBeenNthCalledWith(
        2,
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        "role-id",
        null,
      );
      expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledWith(
        database,
        expect.objectContaining({ strategyId: "default-chat" }),
      );
      expect(result).toMatchObject({ threadId: "default-chat" });
    });

    it("shows the empty state, with no chat, for a Role that has none", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({
        ok: true,
        snapshot: { currentVersion: null, strategyId: null },
      });

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(mocks.loadSourcingRunResultsPage).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        status: "ready",
        threadId: null,
        view: { outcome: "no_completed_run" },
      });
    });
  });
});

describe("loadSourcingReviewActor", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockReset();
  });

  it("names the signed-in Member by id and display name only", async () => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: "auth-id",
      avatarUrl: null,
      displayName: "Synthetic Operator",
      email: "operator@example.test",
      id: "member-id",
    });
    const result = await loadSourcingReviewActor();
    expect(result).toEqual({
      displayName: "Synthetic Operator",
      memberId: "member-id",
    });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("keeps a Member with no display name as none, never a placeholder", async () => {
    mocks.requireActiveMember.mockResolvedValue({
      displayName: null,
      id: "member-id",
    });
    await expect(loadSourcingReviewActor()).resolves.toEqual({
      displayName: null,
      memberId: "member-id",
    });
  });

  it("does not catch a refused session, so its redirect still happens", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirect"));
    await expect(loadSourcingReviewActor()).rejects.toThrow("redirect");
  });
});
