// @vitest-environment node

import { soleThreadView } from "@/test/sourcing-thread-view";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { describe, expect, it, vi } from "vitest";
import type { RoleWorkspaceDataState } from "@/features/roles/role-workspace-data";
import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";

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

const mocks = vi.hoisted(() => ({
  loadSourcingActivationData: vi.fn<
    (
      roleId: string,
      threadId: string | null,
    ) => Promise<{
      status: "unavailable";
    }>
  >(async () => ({ status: "unavailable" })),
  loadCandidateReviewRunsData: vi.fn(async () => ({
    status: "ready" as const,
    result: {
      outcome: "loaded" as const,
      runs: [],
      hasMore: false,
    },
  })),
  loadRoleWorkspaceData: vi.fn<() => Promise<RoleWorkspaceDataState>>(),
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
  SourcingResultsSkeleton: () => null,
  SourcingSkeleton: () => null,
}));
vi.mock("@/features/roles/components/sourcing/unfinished-review-runs", () => ({
  UnfinishedReviewRuns: () => null,
}));
vi.mock("@/features/roles/sourcing-calibration-data", () => ({
  loadSourcingCalibrationData: vi.fn(),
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
    const screen = (await renderSection()) as ReactElement<{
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

  it("passes an independent, Suspense-wrapped Calibration section scoped to the pinned run", async () => {
    const runId = "40000000-0000-4000-8000-000000000001";
    mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValue(readySourcing);
    const pinned = (await renderSection({
      run: runId.toUpperCase(),
    })) as ReactElement<{
      calibrationSection: ReactElement<{ children: ReactElement }>;
    }>;
    expect(isValidElement(pinned.props.calibrationSection)).toBe(true);
    expect(pinned.props.calibrationSection.props.children.props).toEqual({
      roleId,
      runId,
    });
    const unpinned = (await renderSection()) as ReactElement<{
      calibrationSection: ReactElement<{ children: ReactElement }>;
    }>;
    expect(unpinned.props.calibrationSection.props.children.props).toEqual({
      roleId,
      runId: null,
    });
    mocks.loadRoleWorkspaceData.mockReset();
    mocks.loadSourcingWorkspaceData.mockReset();
  });

  it("parses a direct filtered page into the results section", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const screen = (await renderSection({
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
      const screen = (await renderSection(searchParams)) as ReactElement<{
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

    it.each(["setup", "review"])("reads step=%s", async (step) => {
      expect((await resultsPageFor({ step })).page.step).toBe(step);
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

  describe("the chat the URL names (PRO-327)", () => {
    const chatId = "30000000-0000-4000-8000-000000000001";
    const unknownThreadId = "00000000-0000-0000-0000-000000000000";

    async function sectionFor(
      searchParams: Readonly<Record<string, string | string[] | undefined>>,
    ) {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      return (await renderSection(searchParams)) as ReactElement<{
        resultsSection: ReactElement<{ children: ReactElement }>;
      }>;
    }

    it("reads the Role's default chat when the URL names none", async () => {
      mocks.loadSourcingWorkspaceData.mockClear();
      mocks.loadSourcingActivationData.mockClear();
      const screen = await sectionFor({});
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        null,
      );
      expect(mocks.loadSourcingActivationData).toHaveBeenCalledWith(
        roleId,
        null,
      );
      expect(screen.props.resultsSection.props.children.props).toMatchObject({
        threadId: null,
      });
    });

    it("scopes the strategy, activation and results reads to the named chat", async () => {
      mocks.loadSourcingWorkspaceData.mockClear();
      mocks.loadSourcingActivationData.mockClear();
      const screen = await sectionFor({ thread: chatId.toUpperCase() });
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        chatId,
      );
      expect(mocks.loadSourcingActivationData).toHaveBeenCalledWith(
        roleId,
        chatId,
      );
      expect(screen.props.resultsSection.props.children.props).toMatchObject({
        threadId: chatId,
      });
    });

    it("reads a malformed chat id as a chat that does not exist", async () => {
      mocks.loadSourcingWorkspaceData.mockClear();
      const screen = await sectionFor({ thread: "not-a-chat" });
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        unknownThreadId,
      );
      expect(screen.props.resultsSection.props.children.props).toMatchObject({
        threadId: unknownThreadId,
      });
    });

    it("keeps the chat on the Role-wide unfinished-reviews list", async () => {
      const page = await renderPage({ thread: chatId });
      const review = Children.toArray(page.props.children)[1] as ReactElement<{
        children: ReactElement<{ threadParam: string | null }>;
      }>;
      expect(review.props.children.props.threadParam).toBe(chatId);
      const bare = await renderPage({ thread: "nope" });
      const bareReview = Children.toArray(
        bare.props.children,
      )[1] as ReactElement<{
        children: ReactElement<{ threadParam: string | null }>;
      }>;
      expect(bareReview.props.children.props.threadParam).toBeNull();
    });
  });
});
