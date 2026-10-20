// @vitest-environment node

import { soleThreadView } from "@/test/sourcing-thread-view";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { describe, expect, it, vi } from "vitest";
import type { CandidateReviewRunSummary } from "@provena/application";
import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import type { RoleWorkspaceDataState } from "@/features/roles/role-workspace-data";
import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";
import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import {
  CalibrationCardSkeleton,
  LinkedInImportCardSkeleton,
  SourcingResultsSkeleton,
} from "@/features/roles/components/sourcing/sourcing-skeleton";
import type {
  LinkedInImportsData,
  LinkedInImportStatusData,
} from "@/features/roles/linkedin-import-data";

const roleId = "10000000-0000-4000-8000-000000000001";

const readyWorkspace = {
  status: "ready",
  view: {
    companyId: "20000000-0000-4000-8000-000000000001",
    companyName: "Synthetic Company",
    companySlug: "synthetic-company",
    readiness: {
      checklist: [],
      tabGate: { state: "unlocked" as const },
    },
    setup: {
      hiringManagerEmail: null,
      hiringManagerName: null,
      jobDescription: null,
      schedulingUrl: null,
      slackChannelConfigured: false,
      weeklyApprovalTarget: 0,
    },
    roleId,
    status: "active" as const,
    title: "Synthetic Role",
  },
} satisfies RoleWorkspaceDataState;

const readySourcing = {
  status: "ready",
  view: {
    ...soleThreadView,
    analysis: null,
    analyzeBlockedReason: "empty_strategy",
    approval: { kind: "unavailable" },
    approveBlockedReason: "empty_strategy",
    brainApproved: true,
    checklistDefinitions: [],
    checklistRequirements: [],
    currentVersionId: null,
    filterGroups: [],
    hasActiveTurn: false,
    hasStrategy: false,
    isChecklist: false,
    latestEstimate: null,
    latestRun: null,
    lockVersion: null,
    ranking: [],
    roleId,
    runActive: false,
    runBlockedReason: "not_approved" as const,
    undoBlockedReason: null,
    sort: "stable" as const,
    turns: [],
    versionMeta: null,
  },
} satisfies SourcingWorkspaceData;

const noRuns = {
  status: "ready",
  result: { outcome: "loaded", runs: [], hasMore: false },
} satisfies CandidateReviewRunsData;

const mocks = vi.hoisted(() => ({
  loadSourcingActivationData: vi.fn<
    (
      roleId: string,
      threadId: string | null,
    ) => Promise<{
      status: "unavailable";
    }>
  >(async () => ({ status: "unavailable" })),
  loadCandidateReviewRunsData: vi.fn<
    (
      roleId: string,
      beforeRunNumber: number | null,
    ) => Promise<CandidateReviewRunsData>
  >(async () => noRuns),
  loadRoleWorkspaceData: vi.fn<() => Promise<RoleWorkspaceDataState>>(),
  loadSourcingCalibrationData: vi.fn<
    (roleId: string, runId: string | null) => Promise<SourcingCalibrationData>
  >(async () => ({ status: "hidden" })),
  loadLinkedInImportsData: vi.fn<
    (roleId: string) => Promise<LinkedInImportsData>
  >(async () => ({ imports: [], status: "ready" })),
  loadLinkedInImportStatusData: vi.fn<
    (roleId: string) => Promise<LinkedInImportStatusData>
  >(async () => ({ active: null, status: "ready" })),
  loadSourcingReviewActor: vi.fn(async () => ({
    displayName: "Synthetic Operator",
    memberId: "member-id",
  })),
  loadSourcingResultsData: vi.fn(async () => ({
    status: "ready" as const,
    view: { outcome: "no_completed_run" as const },
  })),
  loadSourcingWorkspaceData:
    vi.fn<
      (
        roleId: string,
        threadId: string | null,
      ) => Promise<SourcingWorkspaceData>
    >(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  requireMember: vi.fn(async () => undefined),
}));

vi.mock("@/features/roles/candidate-review-runs-data", () => ({
  loadCandidateReviewRunsData: mocks.loadCandidateReviewRunsData,
}));
vi.mock("@/features/roles/linkedin-import-data", () => ({
  loadLinkedInImportsData: mocks.loadLinkedInImportsData,
  loadLinkedInImportStatusData: mocks.loadLinkedInImportStatusData,
}));
vi.mock("@/features/roles/components/sourcing/linkedin-import-card", () => ({
  LinkedInImportCard: () => null,
}));
vi.mock("@/features/roles/role-workspace-data", () => ({
  loadRoleWorkspaceData: mocks.loadRoleWorkspaceData,
}));
vi.mock("@/features/roles/sourcing-data", () => ({
  loadSourcingWorkspaceData: mocks.loadSourcingWorkspaceData,
}));
vi.mock("@/features/roles/sourcing-activation-data", () => ({
  loadSourcingActivationData: mocks.loadSourcingActivationData,
}));
vi.mock("@/features/roles/sourcing-results-data", () => ({
  loadSourcingResultsData: mocks.loadSourcingResultsData,
  loadSourcingReviewActor: mocks.loadSourcingReviewActor,
}));
vi.mock("@/features/roles/components/sourcing/sourcing-results", () => ({
  SourcingResults: () => null,
}));
vi.mock("@/features/roles/components/sourcing/sourcing-screen", () => ({
  SourcingScreen: (props: unknown) => ({
    $$typeof: Symbol.for("react.transitional.element"),
    props,
    type: "sourcing-screen-stub",
  }),
}));
vi.mock("@/features/roles/components/sourcing/sourcing-skeleton", () => ({
  CalibrationCardSkeleton: () => null,
  LinkedInImportCardSkeleton: () => null,
  SourcingResultsSkeleton: () => null,
  SourcingSkeleton: () => null,
}));
vi.mock("@/features/roles/sourcing-calibration-data", () => ({
  loadSourcingCalibrationData: mocks.loadSourcingCalibrationData,
}));
vi.mock("@/features/roles/components/sourcing/calibration-card", () => ({
  CalibrationCard: () => null,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));

import RoleSourcingPage from "./page";

async function renderPage(
  searchParams: Readonly<Record<string, string | string[] | undefined>> = {},
) {
  const result = await RoleSourcingPage({
    params: Promise.resolve({ roleId }),
    searchParams: Promise.resolve(searchParams),
  });
  expect(isValidElement(result)).toBe(true);
  return result as ReactElement<{ children: ReactNode }>;
}

async function renderSection(
  searchParams: Readonly<Record<string, string | string[] | undefined>> = {},
) {
  const page = await renderPage(searchParams);
  const suspense = Children.toArray(page.props.children)[0];
  expect(isValidElement(suspense)).toBe(true);
  const section = (suspense as ReactElement<{ children: ReactElement }>).props
    .children;
  return (section.type as (props: unknown) => Promise<unknown>)(section.props);
}

/** Lets every promise chain that can already settle settle. */
async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function pending<Value>() {
  let resolve: (value: Value) => void = () => undefined;
  const promise = new Promise<Value>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("Role Sourcing route", () => {
  it("requires an active Member before reading anything", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    await renderSection();
    expect(mocks.requireMember).toHaveBeenCalledOnce();
  });

  it("passes the archived flag and the sourcing read into the screen", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce({
      status: "ready",
      view: { ...readyWorkspace.view, status: "archived" },
    });
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const screen = (await renderSection()) as ReactElement<{
      archived: boolean;
      data: unknown;
    }>;
    expect(screen.props.archived).toBe(true);
    expect(screen.props.data).toEqual(readySourcing);
  });

  it("reads active as not archived", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const screen = (await renderSection()) as ReactElement<{
      archived: boolean;
    }>;
    expect(screen.props.archived).toBe(false);
  });

  it("404s when the Role identity is not found", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce({
      status: "not_found",
    });
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    await expect(renderSection()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.notFound).toHaveBeenCalledOnce();
  });

  it("404s when the sourcing read reports the Role as not found", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce({
      status: "not_found",
    });
    await expect(renderSection()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("throws rather than silently hiding an unavailable Role identity", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce({
      status: "unavailable",
    });
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    await expect(renderSection()).rejects.toThrow(
      "Role workspace data is unavailable.",
    );
  });

  it("passes an independent, Suspense-wrapped results section into the screen", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const screen = (await renderSection({ step: "review" })) as ReactElement<{
      resultsSection: ReactElement<{ children: ReactElement }>;
    }>;
    const resultsSuspense = screen.props.resultsSection;
    expect(isValidElement(resultsSuspense)).toBe(true);
    const resultsSection = resultsSuspense.props.children;
    expect(resultsSection.props).toMatchObject({
      page: { page: 1, pageSize: 25, company: null, tier: "all", score: "all" },
      roleId,
    });
  });

  it("passes an independent, Suspense-wrapped Calibration section on the Review step, scoped to the pinned run", async () => {
    const runId = "40000000-0000-4000-8000-000000000001";
    mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValue(readySourcing);
    mocks.loadSourcingCalibrationData.mockClear();
    const pinned = (await renderSection({
      run: runId.toUpperCase(),
      step: "review",
    })) as ReactElement<{
      calibrationSection: ReactElement<{ children: ReactElement }>;
    }>;
    expect(isValidElement(pinned.props.calibrationSection)).toBe(true);
    expect(pinned.props.calibrationSection.props.children.props).toEqual({
      data: expect.any(Promise),
      roleId,
    });
    expect(mocks.loadSourcingCalibrationData).toHaveBeenLastCalledWith(
      roleId,
      runId,
    );
    const unpinned = (await renderSection({
      step: "review",
    })) as ReactElement<{
      calibrationSection: ReactElement<{ children: ReactElement }>;
    }>;
    expect(unpinned.props.calibrationSection.props.children.props).toEqual({
      data: expect.any(Promise),
      roleId,
    });
    expect(mocks.loadSourcingCalibrationData).toHaveBeenLastCalledWith(
      roleId,
      null,
    );
    mocks.loadRoleWorkspaceData.mockReset();
    mocks.loadSourcingWorkspaceData.mockReset();
  });

  it("holds the Calibration card's place with its skeleton while it loads", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const screen = (await renderSection({ step: "review" })) as ReactElement<{
      calibrationSection: ReactElement<{ fallback: ReactElement }>;
      resultsSection: ReactElement<{ fallback: ReactElement }>;
    }>;
    expect(screen.props.calibrationSection.props.fallback.type).toBe(
      CalibrationCardSkeleton,
    );
    expect(screen.props.resultsSection.props.fallback.type).toBe(
      SourcingResultsSkeleton,
    );
    // The results boundary is deliberately not keyed on the URL.
    expect(screen.props.resultsSection.key).toBeNull();
  });

  it("passes an independent, Suspense-wrapped Imports section on the Review step and none on Set up", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValue(readySourcing);
    mocks.loadLinkedInImportsData.mockClear();
    const review = (await renderSection({ step: "review" })) as ReactElement<{
      importsSection: ReactElement<{
        children: ReactElement;
        fallback: ReactElement;
      }>;
    }>;
    expect(review.props.importsSection.props.fallback.type).toBe(
      LinkedInImportCardSkeleton,
    );
    expect(review.props.importsSection.props.children.props).toEqual({
      data: expect.any(Promise),
      importActive: false,
      roleId,
    });
    expect(mocks.loadLinkedInImportsData).toHaveBeenCalledOnce();
    expect(mocks.loadLinkedInImportsData).toHaveBeenCalledWith(roleId);

    mocks.loadLinkedInImportsData.mockClear();
    const setup = (await renderSection({ step: "setup" })) as ReactElement<{
      importsSection: unknown;
    }>;
    expect(setup.props.importsSection).toBeNull();
    expect(mocks.loadLinkedInImportsData).not.toHaveBeenCalled();
    mocks.loadRoleWorkspaceData.mockReset();
    mocks.loadSourcingWorkspaceData.mockReset();
  });

  it("tells the screen, the results and the Imports card about an import in flight", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValue(readySourcing);
    mocks.loadLinkedInImportStatusData.mockResolvedValueOnce({
      active: {
        importId: "50000000-0000-4000-8000-000000000001",
        rowCount: 4,
        runId: "50000000-0000-4000-8000-000000000002",
        runStatus: "running",
        settledRowCount: 1,
      },
      status: "ready",
    });
    const screen = (await renderSection({ step: "review" })) as ReactElement<{
      activeImport: unknown;
      importsSection: ReactElement<{ children: ReactElement }>;
      resultsSection: ReactElement<{ children: ReactElement }>;
    }>;
    expect(screen.props.activeImport).toEqual({
      id: "50000000-0000-4000-8000-000000000001",
      status: "running",
    });
    expect(screen.props.importsSection.props.children.props).toMatchObject({
      importActive: true,
    });
    expect(screen.props.resultsSection.props.children.props).toMatchObject({
      importActive: true,
    });
    mocks.loadRoleWorkspaceData.mockReset();
    mocks.loadSourcingWorkspaceData.mockReset();
  });

  it("reads an unreadable import status as no import in flight", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    mocks.loadLinkedInImportStatusData.mockResolvedValueOnce({
      status: "unavailable",
    });
    const screen = (await renderSection({ step: "review" })) as ReactElement<{
      activeImport: unknown;
      resultsSection: ReactElement<{ children: ReactElement }>;
    }>;
    expect(screen.props.activeImport).toBeNull();
    expect(screen.props.resultsSection.props.children.props).toMatchObject({
      importActive: false,
    });
  });

  it("starts the Review actor read once with the results read", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    mocks.loadSourcingReviewActor.mockClear();
    const screen = (await renderSection({ step: "review" })) as ReactElement<{
      resultsSection: ReactElement<{ children: ReactElement }>;
    }>;
    expect(mocks.loadSourcingReviewActor).toHaveBeenCalledTimes(1);
    expect(screen.props.resultsSection.props.children.props).toMatchObject({
      actor: expect.any(Promise),
      data: expect.any(Promise),
    });
  });

  it("passes no Calibration section on the Set up step", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const screen = (await renderSection({ step: "setup" })) as ReactElement<{
      calibrationSection: unknown;
    }>;
    expect(screen.props.calibrationSection).toBeNull();
  });

  it("parses a direct filtered page into the results section", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const screen = (await renderSection({
      step: "review",
      resultsPage: "3",
      resultsPageSize: "50",
      resultsCompany: "name:Ramp",
      resultsTier: "2",
      resultsScore: "50_to_80",
    })) as ReactElement<{
      resultsSection: ReactElement<{ children: ReactElement }>;
    }>;
    const resultsSection = screen.props.resultsSection.props.children;
    expect(resultsSection.props).toMatchObject({
      page: {
        page: 3,
        pageSize: 50,
        company: "name:Ramp",
        tier: "2",
        score: "50_to_80",
      },
      roleId,
    });
  });

  it("ignores legacy cursors and invalid new filters", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const screen = (await renderSection({
      step: "review",
      resultsAfter: "40",
      resultsBefore: "10",
      resultsPage: "0",
      resultsTier: "99",
      resultsScore: "fake",
    })) as ReactElement<{
      resultsSection: ReactElement<{ children: ReactElement }>;
    }>;
    const resultsSection = screen.props.resultsSection.props.children;
    expect(resultsSection.props).toMatchObject({
      page: { page: 1, pageSize: 25, company: null, tier: "all", score: "all" },
      roleId,
    });
  });

  describe("the step and the open candidate (PRO-357)", () => {
    const candidate = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    async function resultsPageFor(
      searchParams: Readonly<Record<string, string | string[] | undefined>>,
    ) {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      const screen = (await renderSection({
        run: candidate,
        ...searchParams,
      })) as ReactElement<{
        resultsSection: ReactElement<{ children: ReactElement }>;
      }>;
      return screen.props.resultsSection.props.children.props as {
        page: {
          step: string | null;
          candidateId: string | null;
          querySignature: string;
        };
      };
    }

    it("reads neither when the URL names none", async () => {
      expect((await resultsPageFor({})).page).toMatchObject({
        step: null,
        candidateId: null,
      });
    });

    it("reads step=review", async () => {
      expect((await resultsPageFor({ step: "review" })).page.step).toBe(
        "review",
      );
    });

    it.each(["Review", "", "results", ["review"]])(
      "reads step=%j as no choice",
      async (step) => {
        expect((await resultsPageFor({ step })).page.step).toBeNull();
      },
    );

    it("reads a candidate id lowercased", async () => {
      expect(
        (await resultsPageFor({ candidate: candidate.toUpperCase() })).page
          .candidateId,
      ).toBe(candidate);
    });

    it.each(["not-a-candidate", "", [candidate]])(
      "reads candidate=%j as none",
      async (value) => {
        expect(
          (await resultsPageFor({ candidate: value })).page.candidateId,
        ).toBeNull();
      },
    );

    it("does not change the results signature", async () => {
      const plain = await resultsPageFor({ run: candidate });
      const withBoth = await resultsPageFor({
        run: candidate,
        step: "review",
        candidate,
      });
      expect(withBoth.page.querySignature).toBe(plain.page.querySignature);
    });
  });

  describe("the step the server picks (PRO-358)", () => {
    const chatA = "30000000-0000-4000-8000-00000000000a";
    const chatB = "30000000-0000-4000-8000-00000000000b";
    const runA = "40000000-0000-4000-8000-00000000000a";
    const completedAt = new Date("2026-10-11T12:00:00Z");

    function summary(
      overrides: Partial<CandidateReviewRunSummary>,
    ): CandidateReviewRunSummary {
      return {
        runId: runA,
        runNumber: 4,
        completedAt,
        storedCount: 10,
        pendingCount: 3,
        skippedCount: 0,
        approvedCount: 7,
        rejectedCount: 0,
        unavailableCount: 0,
        entryPass: "pending",
        entryResultId: "50000000-0000-4000-8000-000000000001",
        strategyId: chatA,
        threadTitle: null,
        threadNumber: 1,
        source: "crust_search",
        ...overrides,
      };
    }

    function reviewRuns(
      ...runs: CandidateReviewRunSummary[]
    ): CandidateReviewRunsData {
      return {
        status: "ready",
        result: { outcome: "loaded", runs, hasMore: false },
      };
    }

    type ScreenProps = {
      step: string;
      reviewCount: number;
      pinStep: boolean;
      resultsSection: ReactElement<{ children: ReactElement }> | null;
    };

    async function screenFor(
      searchParams: Readonly<Record<string, string | string[] | undefined>>,
      options: Readonly<{
        runs?: CandidateReviewRunsData;
        viewedThreadId?: string | null;
      }> = {},
    ) {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce({
        ...readySourcing,
        view: {
          ...readySourcing.view,
          threadId:
            options.viewedThreadId === undefined
              ? chatA
              : options.viewedThreadId,
        },
      });
      mocks.loadCandidateReviewRunsData.mockResolvedValueOnce(
        options.runs ?? noRuns,
      );
      return (await renderSection(searchParams)) as ReactElement<ScreenProps>;
    }

    it("opens Set up for a chat with nothing to review", async () => {
      const screen = await screenFor({});
      expect(screen.props).toMatchObject({
        step: "setup",
        reviewCount: 0,
        resultsSection: null,
      });
    });

    it("opens Review, with the count, for the viewed chat's undecided run", async () => {
      const screen = await screenFor(
        {},
        { runs: reviewRuns(summary({ pendingCount: 3, skippedCount: 2 })) },
      );
      expect(screen.props.step).toBe("review");
      expect(screen.props.reviewCount).toBe(5);
      expect(isValidElement(screen.props.resultsSection)).toBe(true);
    });

    it("follows the chat on screen, not only the one the URL names", async () => {
      const runs = reviewRuns(summary({ strategyId: chatA }));
      expect(
        (await screenFor({}, { runs, viewedThreadId: chatA })).props.step,
      ).toBe("review");
      expect(
        (await screenFor({}, { runs, viewedThreadId: chatB })).props.step,
      ).toBe("setup");
      expect(
        (await screenFor({}, { runs, viewedThreadId: null })).props.step,
      ).toBe("setup");
    });

    it("keeps Set up when the viewed chat's runs are all decided", async () => {
      const screen = await screenFor(
        {},
        {
          runs: reviewRuns(
            summary({ pendingCount: 0, skippedCount: 0, approvedCount: 10 }),
          ),
        },
      );
      expect(screen.props).toMatchObject({ step: "setup", reviewCount: 0 });
    });

    it("keeps Set up when the review runs are unavailable", async () => {
      const screen = await screenFor({}, { runs: { status: "unavailable" } });
      expect(screen.props).toMatchObject({ step: "setup", reviewCount: 0 });
    });

    it("lets an explicit step win over the default", async () => {
      const runs = reviewRuns(summary({}));
      const setup = await screenFor({ step: "setup" }, { runs });
      expect(setup.props).toMatchObject({
        step: "setup",
        reviewCount: 3,
        resultsSection: null,
      });
      const review = await screenFor({ step: "review" }, { runs: noRuns });
      expect(review.props.step).toBe("review");
      expect(isValidElement(review.props.resultsSection)).toBe(true);
    });

    it("opens Review for a run, even a malformed one", async () => {
      expect((await screenFor({ run: runA })).props.step).toBe("review");
      expect((await screenFor({ run: "not-a-run" })).props.step).toBe("review");
    });

    it("counts the pinned run, and a pinned run that is not listed has nothing to review", async () => {
      const other = "40000000-0000-4000-8000-00000000000b";
      const runs = reviewRuns(
        summary({ runId: runA, pendingCount: 3 }),
        summary({ runId: other, runNumber: 5, pendingCount: 9 }),
      );
      expect(
        (await screenFor({ run: other }, { runs })).props.reviewCount,
      ).toBe(9);
      expect(
        (
          await screenFor(
            { run: "40000000-0000-4000-8000-0000000000ff" },
            { runs },
          )
        ).props.reviewCount,
      ).toBe(0);
    });

    it("pins the default only when the URL names neither a step nor a run", async () => {
      expect((await screenFor({})).props.pinStep).toBe(true);
      expect((await screenFor({ thread: chatA })).props.pinStep).toBe(true);
      expect((await screenFor({ step: "setup" })).props.pinStep).toBe(false);
      expect((await screenFor({ step: "bogus" })).props.pinStep).toBe(true);
      expect((await screenFor({ run: runA })).props.pinStep).toBe(false);
      expect((await screenFor({ run: "not-a-run" })).props.pinStep).toBe(false);
    });

    it("reads the unfinished runs once, with the cursor, in the section's reads", async () => {
      mocks.loadCandidateReviewRunsData.mockClear();
      await screenFor({ reviewRunsBefore: "3" });
      expect(mocks.loadCandidateReviewRunsData).toHaveBeenCalledOnce();
      expect(mocks.loadCandidateReviewRunsData).toHaveBeenCalledWith(roleId, 3);
    });

    it.each(["0", "03", "abc", "-1", "12345678901", ["3"]])(
      "reads reviewRunsBefore=%j as no cursor",
      async (value) => {
        mocks.loadCandidateReviewRunsData.mockClear();
        await screenFor({ reviewRunsBefore: value });
        expect(mocks.loadCandidateReviewRunsData).toHaveBeenCalledWith(
          roleId,
          null,
        );
      },
    );

    it("hands the results, and so the run picker, the same read the default came from", async () => {
      const runs = reviewRuns(summary({}));
      const screen = await screenFor({ thread: chatA }, { runs });
      expect(screen.props.step).toBe("review");
      expect(screen.props).not.toHaveProperty("reviewRuns");
      expect(screen.props.resultsSection?.props.children.props).toMatchObject({
        reviewRuns: runs,
        roleId,
      });
    });

    it("hands the results a failed read as it came, so the picker can say so", async () => {
      const screen = await screenFor(
        { step: "review" },
        { runs: { status: "unavailable" } },
      );
      expect(screen.props.resultsSection?.props.children.props).toMatchObject({
        reviewRuns: { status: "unavailable" },
      });
    });

    it("never reads results, the actor or Calibration on Set up", async () => {
      mocks.loadSourcingResultsData.mockClear();
      mocks.loadSourcingReviewActor.mockClear();
      mocks.loadSourcingCalibrationData.mockClear();
      const screen = await screenFor({ step: "setup" });
      expect(screen.props.resultsSection).toBeNull();
      expect(mocks.loadSourcingResultsData).not.toHaveBeenCalled();
      expect(mocks.loadSourcingReviewActor).not.toHaveBeenCalled();
      expect(mocks.loadSourcingCalibrationData).not.toHaveBeenCalled();
    });

    it("never reads results or Calibration when the default lands on Set up", async () => {
      mocks.loadSourcingResultsData.mockClear();
      mocks.loadSourcingCalibrationData.mockClear();
      const screen = await screenFor({});
      expect(screen.props.step).toBe("setup");
      await flush();
      expect(mocks.loadSourcingResultsData).not.toHaveBeenCalled();
      expect(mocks.loadSourcingCalibrationData).not.toHaveBeenCalled();
    });
  });

  describe("the chat the URL names (PRO-327)", () => {
    const chatId = "30000000-0000-4000-8000-000000000001";
    const unknownThreadId = "00000000-0000-0000-0000-000000000000";

    async function sectionFor(
      searchParams: Readonly<Record<string, string | string[] | undefined>>,
    ) {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      return (await renderSection({
        step: "review",
        ...searchParams,
      })) as ReactElement<{
        resultsSection: ReactElement<{ children: ReactElement }>;
      }>;
    }

    it("reads the Role's default chat when the URL names none", async () => {
      mocks.loadSourcingWorkspaceData.mockClear();
      mocks.loadSourcingActivationData.mockClear();
      await sectionFor({});
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        null,
      );
      expect(mocks.loadSourcingActivationData).toHaveBeenCalledWith(
        roleId,
        null,
      );
      expect(mocks.loadSourcingResultsData).toHaveBeenLastCalledWith(
        roleId,
        null,
        expect.anything(),
      );
    });

    it("scopes the strategy, activation and results reads to the named chat", async () => {
      mocks.loadSourcingWorkspaceData.mockClear();
      mocks.loadSourcingActivationData.mockClear();
      await sectionFor({ thread: chatId.toUpperCase() });
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        chatId,
      );
      expect(mocks.loadSourcingActivationData).toHaveBeenCalledWith(
        roleId,
        chatId,
      );
      expect(mocks.loadSourcingResultsData).toHaveBeenLastCalledWith(
        roleId,
        chatId,
        expect.anything(),
      );
    });

    it("reads a malformed chat id as a chat that does not exist", async () => {
      mocks.loadSourcingWorkspaceData.mockClear();
      await sectionFor({ thread: "not-a-chat" });
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        unknownThreadId,
      );
      expect(mocks.loadSourcingResultsData).toHaveBeenLastCalledWith(
        roleId,
        unknownThreadId,
        expect.anything(),
      );
    });
  });

  describe("one start for every read (PRO-427)", () => {
    const chatA = "30000000-0000-4000-8000-00000000000a";
    const runA = "40000000-0000-4000-8000-00000000000a";
    const undecidedRuns = {
      status: "ready",
      result: {
        outcome: "loaded",
        runs: [
          {
            runId: runA,
            runNumber: 4,
            completedAt: new Date("2026-10-11T12:00:00Z"),
            storedCount: 10,
            pendingCount: 3,
            skippedCount: 0,
            approvedCount: 7,
            rejectedCount: 0,
            unavailableCount: 0,
            entryPass: "pending",
            entryResultId: "50000000-0000-4000-8000-000000000001",
            strategyId: chatA,
            threadTitle: null,
            threadNumber: 1,
            source: "crust_search" as const,
          },
        ],
        hasMore: false,
      },
    } satisfies CandidateReviewRunsData;
    const viewingChatA = {
      ...readySourcing,
      view: { ...readySourcing.view, threadId: chatA },
    } satisfies SourcingWorkspaceData;

    function clearLoaders() {
      mocks.loadRoleWorkspaceData.mockReset();
      mocks.loadSourcingWorkspaceData.mockReset();
      mocks.loadSourcingActivationData.mockClear();
      mocks.loadCandidateReviewRunsData.mockClear();
      mocks.loadSourcingResultsData.mockClear();
      mocks.loadSourcingCalibrationData.mockClear();
    }

    it("starts results and Calibration with the section's reads when the URL asks for Review", async () => {
      clearLoaders();
      const sourcing = pending<SourcingWorkspaceData>();
      mocks.loadRoleWorkspaceData.mockReturnValueOnce(new Promise(() => {}));
      mocks.loadSourcingWorkspaceData.mockReturnValueOnce(sourcing.promise);

      await renderPage({ step: "review" });

      expect(mocks.loadSourcingResultsData).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingResultsData).toHaveBeenCalledWith(
        roleId,
        null,
        expect.objectContaining({ page: 1, step: "review" }),
      );
      expect(mocks.loadSourcingCalibrationData).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingCalibrationData).toHaveBeenCalledWith(
        roleId,
        null,
      );
    });

    it("starts them for a pinned run too, scoped to it", async () => {
      clearLoaders();
      mocks.loadRoleWorkspaceData.mockReturnValueOnce(new Promise(() => {}));
      mocks.loadSourcingWorkspaceData.mockReturnValueOnce(
        new Promise(() => {}),
      );

      await renderPage({ run: runA });

      expect(mocks.loadSourcingResultsData).toHaveBeenCalledWith(
        roleId,
        null,
        expect.objectContaining({ runId: runA }),
      );
      expect(mocks.loadSourcingCalibrationData).toHaveBeenCalledWith(
        roleId,
        runA,
      );
    });

    it("waits for the strategy and unfinished-runs reads when the default picks the step, not for activation", async () => {
      clearLoaders();
      const sourcing = pending<SourcingWorkspaceData>();
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockReturnValueOnce(sourcing.promise);
      mocks.loadCandidateReviewRunsData.mockResolvedValueOnce(undecidedRuns);
      mocks.loadSourcingActivationData.mockReturnValueOnce(
        new Promise(() => {}),
      );

      await renderPage({});
      await flush();
      expect(mocks.loadSourcingResultsData).not.toHaveBeenCalled();
      expect(mocks.loadSourcingCalibrationData).not.toHaveBeenCalled();

      sourcing.resolve(viewingChatA);
      await vi.waitFor(() => {
        expect(mocks.loadSourcingResultsData).toHaveBeenCalledOnce();
      });
      expect(mocks.loadSourcingCalibrationData).toHaveBeenCalledOnce();
    });

    it("starts each read once per render and hands the section the very reads it started", async () => {
      clearLoaders();
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(viewingChatA);
      mocks.loadCandidateReviewRunsData.mockResolvedValueOnce(undecidedRuns);

      const screen = (await renderSection({})) as ReactElement<{
        step: string;
        resultsSection: ReactElement<{ children: ReactElement }>;
        calibrationSection: ReactElement<{ children: ReactElement }>;
      }>;

      expect(screen.props.step).toBe("review");
      for (const loader of [
        mocks.loadRoleWorkspaceData,
        mocks.loadSourcingWorkspaceData,
        mocks.loadSourcingActivationData,
        mocks.loadCandidateReviewRunsData,
        mocks.loadSourcingResultsData,
        mocks.loadSourcingCalibrationData,
      ]) {
        expect(loader).toHaveBeenCalledOnce();
      }
      const results = screen.props.resultsSection.props.children.props as {
        data: Promise<unknown>;
      };
      await expect(results.data).resolves.toEqual({
        status: "ready",
        view: { outcome: "no_completed_run" },
      });
      const calibration = screen.props.calibrationSection.props.children
        .props as { data: Promise<unknown> };
      await expect(calibration.data).resolves.toEqual({ status: "hidden" });
    });

    it("handles the rejection of a read no section awaits, so it cannot go unhandled", async () => {
      clearLoaders();
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce({
        status: "not_found",
      });
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      const results = Promise.reject(new Error("NEXT_REDIRECT"));
      const calibration = Promise.reject(new Error("NEXT_REDIRECT"));
      const resultsCatch = vi.spyOn(results, "catch");
      const calibrationCatch = vi.spyOn(calibration, "catch");
      mocks.loadSourcingResultsData.mockReturnValueOnce(results);
      mocks.loadSourcingCalibrationData.mockReturnValueOnce(calibration);

      await expect(renderSection({ step: "review" })).rejects.toThrow(
        "NEXT_NOT_FOUND",
      );

      expect(resultsCatch).toHaveBeenCalledOnce();
      expect(calibrationCatch).toHaveBeenCalledOnce();
    });

    it("still lets the section that awaits a read see its rejection", async () => {
      clearLoaders();
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadSourcingResultsData.mockRejectedValueOnce(
        new Error("NEXT_REDIRECT"),
      );

      const screen = (await renderSection({ step: "review" })) as ReactElement<{
        resultsSection: ReactElement<{ children: ReactElement }>;
      }>;
      const results = screen.props.resultsSection.props.children;

      await expect(
        (results.type as (props: unknown) => Promise<unknown>)(results.props),
      ).rejects.toThrow("NEXT_REDIRECT");
    });
  });
});
