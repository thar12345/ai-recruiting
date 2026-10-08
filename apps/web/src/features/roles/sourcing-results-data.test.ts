// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCandidateReviewQueue: vi.fn(),
  loadSourcingRunResultsPage: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadCandidateReviewQueue: mocks.loadCandidateReviewQueue,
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

import { loadSourcingResultsData } from "./sourcing-results-data";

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
  view: "table" as const,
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

describe("sourcing results data", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadSourcingRunResultsPage.mockReset().mockResolvedValue(read);
    mocks.loadCandidateReviewQueue
      .mockReset()
      .mockResolvedValue({ outcome: "no_pending_candidates" });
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
    expect(mocks.loadCandidateReviewQueue).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: "role-id",
      runId: "selected-run",
      resultId: null,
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
    expect(mocks.loadCandidateReviewQueue).toHaveBeenCalledOnce();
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
    expect(mocks.loadCandidateReviewQueue).toHaveBeenCalledWith(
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
