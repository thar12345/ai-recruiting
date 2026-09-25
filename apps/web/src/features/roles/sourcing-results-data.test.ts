// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCandidateReviewQueue: vi.fn(),
  loadSourcingRunResultsPage: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadCandidateReviewQueue: mocks.loadCandidateReviewQueue,
  loadSourcingRunResultsPage: mocks.loadSourcingRunResultsPage,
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
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
  });

  it("passes the exact filtered page to the protected application read", async () => {
    const result = await loadSourcingResultsData("role-id", page);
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
    const result = await loadSourcingResultsData("role-id", {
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

    const result = await loadSourcingResultsData("role-id", page);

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
      await loadSourcingResultsData("role-id", { ...page, runInvalid: true }),
    ).toEqual({ status: "unavailable" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
