// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleSourcingActivation: vi.fn(),
  loadSourcingRunReviewFacets: vi.fn(),
  loadSourcingRunResultsPage: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  requireActiveMember: vi.fn(),
  toSourcingWorkspaceView: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: (await import("@/test/memoising-react-cache")).memoisingReactCache
    .cache,
}));
vi.mock("@/features/roles/sourcing-view-model", () => ({
  toSourcingWorkspaceView: mocks.toSourcingWorkspaceView,
}));
vi.mock("@provena/application", () => ({
  loadRoleSourcingActivation: mocks.loadRoleSourcingActivation,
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

import { memoisingReactCache } from "@/test/memoising-react-cache";

import { loadSourcingActivationData } from "./sourcing-activation-data";
import { loadSourcingWorkspaceData } from "./sourcing-data";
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
    memoisingReactCache.reset();
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadSourcingRunResultsPage.mockReset().mockResolvedValue(read);
    mocks.loadSourcingRunReviewFacets
      .mockReset()
      .mockResolvedValue(facetsOutcome([]));
    mocks.loadSourcingWorkspace.mockReset().mockResolvedValue({
      ok: true,
      snapshot: {
        currentVersion: null,
        latestRun: null,
        strategyId: "strategy-id",
      },
    });
    mocks.loadRoleSourcingActivation.mockReset().mockResolvedValue({
      outcome: "not_found",
    });
    mocks.toSourcingWorkspaceView.mockReset().mockReturnValue({});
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
    it("reads the page's result ids without profiles for a Focus page, for the loaded run", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        rows: [row, { ...row, resultId: "result-two", matchRank: 2 }],
      });
      mocks.loadSourcingRunReviewFacets.mockResolvedValue(
        facetsOutcome(["result-one", "result-two"]),
      );

      await loadSourcingResultsData("role-id", null, page);

      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenNthCalledWith(
        1,
        database,
        {
          actorAuthUserId: actor.authUserId,
          actorMemberId: actor.id,
          includeProfiles: false,
          includeCriteria: false,
          resultIds: ["result-one", "result-two"],
          roleId: "role-id",
          runId: "selected-run",
        },
      );
    });

    it("reads every row's profile for the Cards view in the one facet read, and no other (PRO-435)", async () => {
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        rows: [row],
      });
      mocks.loadSourcingRunReviewFacets.mockResolvedValue(
        facetsOutcome(["result-one"]),
      );

      const result = await loadSourcingResultsData("role-id", null, {
        ...page,
        view: "cards",
      });

      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledWith(
        database,
        expect.objectContaining({
          includeProfiles: true,
          resultIds: ["result-one"],
        }),
      );
      expect(result).toMatchObject({ selectedProfile: null, status: "ready" });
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

    describe("the Focus view's selected profile (PRO-435)", () => {
      const two = { ...row, resultId: "result-two", matchRank: 2 };
      const three = { ...row, resultId: "result-three", matchRank: 3 };
      const loadedProfile = {
        profile: minimalProfile,
        schemaVersion: 4,
        status: "loaded" as const,
      };
      function facetsWith(
        decided: readonly string[],
        resultIds: readonly string[] = [
          "result-one",
          "result-two",
          "result-three",
        ],
      ) {
        return {
          outcome: "loaded" as const,
          rows: resultIds.map((id) =>
            decided.includes(id)
              ? {
                  ...facetRow(id),
                  reviewable: false,
                  reviewDisposition: "approved" as const,
                }
              : facetRow(id),
          ),
          run: reviewRun,
        };
      }
      function selectedRead(resultId: string) {
        return {
          outcome: "loaded" as const,
          rows: [{ ...facetRow(resultId), profile: loadedProfile }],
          run: reviewRun,
        };
      }
      /** The page's database is closed once its last read has answered, not
       * between the page's facets and the selected profile. */
      function closedAfterEveryRead() {
        const lastRead = Math.max(
          ...mocks.loadSourcingRunReviewFacets.mock.invocationCallOrder,
        );
        return Math.max(...mocks.close.mock.invocationCallOrder) > lastRead;
      }
      beforeEach(() => {
        mocks.loadSourcingRunResultsPage.mockResolvedValue({
          ...read,
          rows: [row, two, three],
        });
      });

      it("reads the first undecided candidate's profile alone, after the page's facets", async () => {
        mocks.loadSourcingRunReviewFacets
          .mockResolvedValueOnce(facetsWith(["result-one"]))
          .mockResolvedValueOnce(selectedRead("result-two"));

        const result = await loadSourcingResultsData("role-id", null, page);

        expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledTimes(2);
        expect(mocks.loadSourcingRunReviewFacets).toHaveBeenNthCalledWith(
          2,
          database,
          {
            actorAuthUserId: actor.authUserId,
            actorMemberId: actor.id,
            includeProfiles: true,
            includeCriteria: false,
            resultIds: ["result-two"],
            roleId: "role-id",
            runId: "selected-run",
          },
        );
        expect(result).toMatchObject({
          selectedProfile: { profile: loadedProfile, resultId: "result-two" },
          status: "ready",
        });
        expect(closedAfterEveryRead()).toBe(true);
      });

      it("opens on the first row when every candidate is decided", async () => {
        mocks.loadSourcingRunReviewFacets
          .mockResolvedValueOnce(
            facetsWith(["result-one", "result-two", "result-three"]),
          )
          .mockResolvedValueOnce(selectedRead("result-one"));

        await loadSourcingResultsData("role-id", null, page);

        expect(mocks.loadSourcingRunReviewFacets).toHaveBeenLastCalledWith(
          database,
          expect.objectContaining({ resultIds: ["result-one"] }),
        );
      });

      it("opens on the candidate the URL names when the page holds it", async () => {
        mocks.loadSourcingRunReviewFacets
          .mockResolvedValueOnce(facetsWith([]))
          .mockResolvedValueOnce(selectedRead("result-three"));

        const result = await loadSourcingResultsData("role-id", null, {
          ...page,
          candidateId: "result-three",
        });

        expect(mocks.loadSourcingRunReviewFacets).toHaveBeenLastCalledWith(
          database,
          expect.objectContaining({ resultIds: ["result-three"] }),
        );
        expect(result).toMatchObject({
          selectedProfile: { resultId: "result-three" },
        });
      });

      it("falls back to the first undecided candidate for one the page does not hold", async () => {
        mocks.loadSourcingRunReviewFacets
          .mockResolvedValueOnce(facetsWith(["result-one"]))
          .mockResolvedValueOnce(selectedRead("result-two"));

        await loadSourcingResultsData("role-id", null, {
          ...page,
          candidateId: "result-elsewhere",
        });

        expect(mocks.loadSourcingRunReviewFacets).toHaveBeenLastCalledWith(
          database,
          expect.objectContaining({ resultIds: ["result-two"] }),
        );
      });

      it("carries an unsupported profile as the selected one", async () => {
        mocks.loadSourcingRunReviewFacets
          .mockResolvedValueOnce(facetsWith([]))
          .mockResolvedValueOnce({
            outcome: "loaded" as const,
            rows: [
              {
                ...facetRow("result-one"),
                profile: { status: "unsupported_profile" as const },
              },
            ],
            run: reviewRun,
          });

        const result = await loadSourcingResultsData("role-id", null, page);

        expect(result).toMatchObject({
          selectedProfile: {
            profile: { status: "unsupported_profile" },
            resultId: "result-one",
          },
        });
      });

      it.each([
        [
          "throws",
          () =>
            mocks.loadSourcingRunReviewFacets.mockRejectedValueOnce(
              new Error("connection reset"),
            ),
        ],
        [
          "is refused",
          () =>
            mocks.loadSourcingRunReviewFacets.mockResolvedValueOnce({
              outcome: "actor_forbidden",
            }),
        ],
        [
          "returns no row for the candidate",
          () =>
            mocks.loadSourcingRunReviewFacets.mockResolvedValueOnce({
              outcome: "loaded",
              rows: [],
              run: reviewRun,
            }),
        ],
      ])(
        "leaves the page ready with no selected profile when the extra read %s",
        async (_name, failSecondRead) => {
          mocks.loadSourcingRunReviewFacets.mockResolvedValueOnce(
            facetsWith([]),
          );
          failSecondRead();

          const result = await loadSourcingResultsData("role-id", null, page);

          expect(result).toMatchObject({
            review: { status: "ready" },
            selectedProfile: null,
            status: "ready",
            view: { outcome: "loaded" },
          });
          expect(closedAfterEveryRead()).toBe(true);
        },
      );

      it("makes no second read when the page's own facets failed", async () => {
        mocks.loadSourcingRunReviewFacets.mockResolvedValueOnce({
          outcome: "actor_forbidden",
        });

        const result = await loadSourcingResultsData("role-id", null, page);

        expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledOnce();
        expect(result).toMatchObject({
          review: { status: "unavailable" },
          selectedProfile: null,
        });
      });

      it("makes no second read for an empty page", async () => {
        mocks.loadSourcingRunResultsPage.mockResolvedValue({
          ...read,
          rows: [],
        });

        const result = await loadSourcingResultsData("role-id", null, page);

        expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledOnce();
        expect(result).toMatchObject({ selectedProfile: null });
      });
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
      expect.objectContaining({ includeProfiles: false, resultIds: [] }),
    );
    expect(result).toMatchObject({ selectedProfile: null });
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

    it("re-reads once scoped to 'match' when the workspace gave no usable hint", async () => {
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
        expect.objectContaining({
          band: "match",
          runId: "selected-run",
          tier: "all",
        }),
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
          latestRun: null,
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

  describe("the checklist band, resolved from the workspace (PRO-427)", () => {
    const checklistRun = { ...read.run, kind: "checklist" as const };
    const legacyRun = { ...read.run, kind: "legacy" as const };
    const latestRunBase = {
      failureCode: null,
      hiddenCount: 0,
      id: "latest-run",
      resultMatchCount: 3,
      resultNearMissCount: 1,
      status: "completed",
    };
    const unpinned = { ...page, runId: null };

    function workspaceWithLatestRun(latestRun: object | null) {
      mocks.loadSourcingWorkspace.mockResolvedValue({
        ok: true,
        snapshot: {
          currentVersion: null,
          latestRun,
          strategyId: "strategy-id",
        },
      });
    }

    function bandsAsked() {
      return mocks.loadSourcingRunResultsPage.mock.calls.map(([, command]) => ({
        band: command.band,
        runId: command.runId,
        tier: command.tier,
      }));
    }

    it("reads a checklist run's Matches in one page read, with no stale tier", async () => {
      workspaceWithLatestRun(latestRunBase);
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: { ...checklistRun, id: "latest-run" },
      });

      const result = await loadSourcingResultsData("role-id", null, unpinned);

      expect(bandsAsked()).toEqual([
        { band: "match", runId: null, tier: "all" },
      ]);
      expect(result).toMatchObject({ status: "ready" });
    });

    it("applies the hint to a run the URL pins when it is the newest", async () => {
      workspaceWithLatestRun(latestRunBase);
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: { ...checklistRun, id: "latest-run" },
      });

      await loadSourcingResultsData("role-id", null, {
        ...page,
        runId: "latest-run",
      });

      expect(bandsAsked()).toEqual([
        { band: "match", runId: "latest-run", tier: "all" },
      ]);
    });

    it.each([
      ["completed", null],
      ["evaluating", null],
      ["failed", "sourcing_scoring_incomplete"],
    ])(
      "hints Matches for a %s run (%s) the results door shows",
      async (status, failureCode) => {
        workspaceWithLatestRun({ ...latestRunBase, failureCode, status });
        mocks.loadSourcingRunResultsPage.mockResolvedValue({
          ...read,
          run: { ...checklistRun, id: "latest-run" },
        });

        await loadSourcingResultsData("role-id", null, unpinned);

        expect(bandsAsked()).toEqual([
          { band: "match", runId: null, tier: "all" },
        ]);
      },
    );

    it.each([
      ["queued", null],
      ["running", null],
      ["partially_completed", null],
      ["failed", "sourcing_provider_failed"],
      ["failed", null],
    ])(
      "keeps 'all' for a %s run (%s) the results door does not show, then corrects a checklist run",
      async (status, failureCode) => {
        workspaceWithLatestRun({ ...latestRunBase, failureCode, status });
        mocks.loadSourcingRunResultsPage.mockResolvedValue({
          ...read,
          run: checklistRun,
        });

        await loadSourcingResultsData("role-id", null, unpinned);

        expect(bandsAsked()).toEqual([
          { band: "all", runId: null, tier: "2" },
          { band: "match", runId: "selected-run", tier: "all" },
        ]);
      },
    );

    it("counts hidden rows as a banded run, and a run with no rows as legacy", async () => {
      workspaceWithLatestRun({
        ...latestRunBase,
        hiddenCount: 4,
        resultMatchCount: 0,
        resultNearMissCount: 0,
      });
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: { ...checklistRun, id: "latest-run" },
      });
      await loadSourcingResultsData("role-id", null, unpinned);
      expect(bandsAsked()).toEqual([
        { band: "match", runId: null, tier: "all" },
      ]);

      mocks.loadSourcingRunResultsPage.mockClear();
      workspaceWithLatestRun({
        ...latestRunBase,
        hiddenCount: null,
        resultMatchCount: 0,
        resultNearMissCount: 0,
      });
      memoisingReactCache.reset();
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: { ...legacyRun, id: "latest-run" },
      });
      await loadSourcingResultsData("role-id", null, unpinned);
      expect(bandsAsked()).toEqual([{ band: "all", runId: null, tier: "2" }]);
    });

    it("reads 'all' first for a run the URL pins that is not the newest, then corrects a checklist run", async () => {
      workspaceWithLatestRun(latestRunBase);
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: checklistRun,
      });

      await loadSourcingResultsData("role-id", null, page);

      expect(bandsAsked()).toEqual([
        { band: "all", runId: "selected-run", tier: "2" },
        { band: "match", runId: "selected-run", tier: "all" },
      ]);
    });

    it("reads a legacy run once when nothing in the workspace suggests a band", async () => {
      workspaceWithLatestRun({
        ...latestRunBase,
        resultMatchCount: 0,
        resultNearMissCount: 0,
      });
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: { ...legacyRun, id: "latest-run" },
      });

      await loadSourcingResultsData("role-id", null, unpinned);

      expect(bandsAsked()).toEqual([{ band: "all", runId: null, tier: "2" }]);
    });

    it("falls back to the whole run, with the page's tier, when a legacy run was hinted as banded", async () => {
      workspaceWithLatestRun(latestRunBase);
      mocks.loadSourcingRunResultsPage
        .mockResolvedValueOnce({
          ...read,
          run: { ...legacyRun, id: "latest-run" },
          pagination: { ...read.pagination, totalCount: 0 },
        })
        .mockResolvedValueOnce({
          ...read,
          run: { ...legacyRun, id: "latest-run" },
        });

      const result = await loadSourcingResultsData("role-id", null, unpinned);

      expect(bandsAsked()).toEqual([
        { band: "match", runId: null, tier: "all" },
        { band: "all", runId: "latest-run", tier: "2" },
      ]);
      expect(result).toMatchObject({
        view: { pagination: { totalCount: 124 } },
      });
      expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledOnce();
    });

    it("keeps the whole-run first page when the checklist correction is refused", async () => {
      mocks.loadSourcingRunResultsPage
        .mockResolvedValueOnce({ ...read, run: checklistRun })
        .mockResolvedValueOnce({
          error: { code: "sourcing_run_results_run_not_found", kind: "x" },
          ok: false,
        });

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(bandsAsked()).toHaveLength(2);
      expect(result).toMatchObject({
        status: "ready",
        view: { outcome: "loaded" },
      });
    });

    it.each([
      ["a missing run", "sourcing_run_results_run_not_found", "not_found"],
      ["a forbidden actor", "sourcing_run_results_forbidden", "forbidden"],
    ])(
      "is unavailable, not an empty page, when the whole-run re-read of a legacy run hinted as banded is refused for %s",
      async (_name, code, kind) => {
        workspaceWithLatestRun(latestRunBase);
        mocks.loadSourcingRunResultsPage
          .mockResolvedValueOnce({
            ...read,
            run: { ...legacyRun, id: "latest-run" },
            pagination: { ...read.pagination, totalCount: 0 },
          })
          .mockResolvedValueOnce({ error: { code, kind }, ok: false });

        const result = await loadSourcingResultsData("role-id", null, unpinned);

        expect(result).toEqual({ status: "unavailable" });
        expect(bandsAsked()).toEqual([
          { band: "match", runId: null, tier: "all" },
          { band: "all", runId: "latest-run", tier: "2" },
        ]);
        expect(mocks.loadSourcingRunReviewFacets).not.toHaveBeenCalled();
        // One handle for the shared workspace read, one for the results.
        expect(mocks.close).toHaveBeenCalledTimes(2);
      },
    );

    it("never overrides a band the caller chose, and never sends it with a tier", async () => {
      workspaceWithLatestRun(latestRunBase);
      mocks.loadSourcingRunResultsPage.mockResolvedValue({
        ...read,
        run: { ...legacyRun, id: "latest-run" },
      });

      await loadSourcingResultsData("role-id", null, {
        ...unpinned,
        band: "match",
        tier: "all",
      });

      expect(bandsAsked()).toEqual([
        { band: "match", runId: null, tier: "all" },
      ]);
    });

    it("no longer fails a checklist run on a stale tier in the URL", async () => {
      mocks.loadSourcingRunResultsPage.mockImplementation(
        async (_database, command) => {
          if (command.band !== "all" && command.tier !== "all") {
            throw new Error("the port refuses a band with a tier");
          }
          return { ...read, run: checklistRun };
        },
      );

      const result = await loadSourcingResultsData("role-id", null, {
        ...page,
        tier: "3",
      });

      expect(result).toMatchObject({ status: "ready" });
      expect(bandsAsked()).toEqual([
        { band: "all", runId: "selected-run", tier: "3" },
        { band: "match", runId: "selected-run", tier: "all" },
      ]);
    });

    it("hints from the newest run again when the pinned run was removed", async () => {
      workspaceWithLatestRun(latestRunBase);
      mocks.loadSourcingRunResultsPage
        .mockResolvedValueOnce({
          error: {
            code: "sourcing_run_results_run_not_found",
            kind: "not_found",
          },
          ok: false,
        })
        .mockResolvedValueOnce({
          ...read,
          run: { ...checklistRun, id: "latest-run" },
        });

      const result = await loadSourcingResultsData("role-id", null, page);

      expect(bandsAsked()).toEqual([
        { band: "all", runId: "selected-run", tier: "2" },
        { band: "match", runId: null, tier: "all" },
      ]);
      expect(result).toMatchObject({
        view: { outcome: "loaded", run: { id: "latest-run" } },
      });
    });
  });

  describe("one workspace read per request (PRO-427)", () => {
    const chatId = "30000000-0000-4000-8000-000000000001";

    it("makes one workspace read for the strategy, activation and results of one chat", async () => {
      mocks.loadRoleSourcingActivation.mockResolvedValue({
        outcome: "not_found",
      });

      await Promise.all([
        loadSourcingWorkspaceData("role-id", chatId),
        loadSourcingActivationData("role-id", chatId),
        loadSourcingResultsData("role-id", chatId, page),
      ]);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledOnce();
    });

    it("re-reads the default chat once for all three when the named chat is stale", async () => {
      mocks.loadSourcingWorkspace.mockReset();
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce({
          error: { code: "sourcing_workspace_thread_not_found" },
          ok: false,
        })
        .mockResolvedValueOnce({
          ok: true,
          snapshot: {
            currentVersion: null,
            latestRun: null,
            strategyId: "default-chat",
          },
        });

      const [, , results] = await Promise.all([
        loadSourcingWorkspaceData("role-id", chatId),
        loadSourcingActivationData("role-id", chatId),
        loadSourcingResultsData("role-id", chatId, page),
      ]);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledTimes(2);
      expect(results).toMatchObject({ threadId: "default-chat" });
    });

    it("reads a failed shared read as unavailable in every loader", async () => {
      mocks.loadSourcingWorkspace.mockRejectedValue(new Error("down"));

      await expect(
        Promise.all([
          loadSourcingWorkspaceData("role-id", chatId),
          loadSourcingActivationData("role-id", chatId),
          loadSourcingResultsData("role-id", chatId, page),
        ]),
      ).resolves.toEqual([
        { status: "unavailable" },
        { status: "unavailable" },
        { status: "unavailable" },
      ]);
      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingRunResultsPage).not.toHaveBeenCalled();
      expect(mocks.loadRoleSourcingActivation).not.toHaveBeenCalled();
    });

    it("refuses to read anything for a Member the guard redirects", async () => {
      mocks.requireActiveMember.mockRejectedValue(new Error("NEXT_REDIRECT"));

      await expect(
        loadSourcingResultsData("role-id", chatId, page),
      ).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.createDatabase).not.toHaveBeenCalled();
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
        snapshot: { currentVersion: null, latestRun: null, strategyId: chatId },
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
          snapshot: {
            currentVersion: null,
            latestRun: null,
            strategyId: "default-chat",
          },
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
