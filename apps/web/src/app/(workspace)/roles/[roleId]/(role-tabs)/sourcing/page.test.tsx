// @vitest-environment node

import { soleThreadView } from "@/test/sourcing-thread-view";
import {
  Children,
  isValidElement,
  Suspense,
  type ReactElement,
  type ReactNode,
} from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleWorkspaceDataState } from "@/features/roles/role-workspace-data";
import type { SourcingActivationData } from "@/features/roles/sourcing-activation-data";
import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import type {
  LinkedInImportsData,
  LinkedInImportStatusData,
} from "@/features/roles/linkedin-import-data";
import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";
import type { LinkedInImportView } from "@provena/application";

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
    brainApproved: true,
    currentVersionId: null,
    hasActiveTurn: false,
    latestRun: null,
    lockVersion: null,
    roleId,
    runActive: false,
    turns: [],
    versionMeta: null,
  },
} satisfies SourcingWorkspaceData;

const mocks = vi.hoisted(() => ({
  loadLinkedInImportsData: vi.fn<
    (roleId: string, threadId: string | null) => Promise<LinkedInImportsData>
  >(async () => ({ imports: [], status: "ready" })),
  loadSourcingCalibrationData: vi.fn<
    (roleId: string, runId: string | null) => Promise<SourcingCalibrationData>
  >(async () => ({ status: "hidden" })),
  loadSourcingActivationData: vi.fn<
    (roleId: string, threadId: string | null) => Promise<SourcingActivationData>
  >(async () => ({ status: "unavailable" })),
  loadLinkedInImportStatusData: vi.fn<
    (roleId: string) => Promise<LinkedInImportStatusData>
  >(async () => ({ active: null, status: "ready" })),
  loadRoleWorkspaceData: vi.fn<() => Promise<RoleWorkspaceDataState>>(),
  loadSourcingChatCardsData: vi.fn(async () => ({})),
  loadSourcingReviewActor: vi.fn(async () => ({
    displayName: "Synthetic Operator",
    memberId: "member-id",
  })),
  loadSourcingWorkspaceData:
    vi.fn<
      (
        roleId: string,
        threadId: string | null,
      ) => Promise<SourcingWorkspaceData>
    >(),
  loadRoleChatConversation: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  readCurrentMemberChatPilot: vi.fn(),
  requireMember: vi.fn(async () => undefined),
  unknownThreadId: "00000000-0000-0000-0000-000000000000",
}));

vi.mock("@/features/chat/chat-pilot.server", () => ({
  readCurrentMemberChatPilot: mocks.readCurrentMemberChatPilot,
}));
vi.mock("@/features/roles/role-chat-conversation-data", () => ({
  loadRoleChatConversation: mocks.loadRoleChatConversation,
}));
vi.mock("@/features/roles/components/sourcing-chat-landing", () => ({
  SourcingChatLanding: (props: unknown) => ({
    $$typeof: Symbol.for("react.transitional.element"),
    props,
    type: "sourcing-chat-landing-stub",
  }),
  SourcingChatLandingSkeleton: () => null,
}));
vi.mock(
  "@/features/roles/components/sourcing/sourcing-unavailable-card",
  () => ({
    SourcingUnavailableCard: () => null,
  }),
);
vi.mock("@/features/roles/linkedin-import-data", () => ({
  loadLinkedInImportsData: mocks.loadLinkedInImportsData,
  loadLinkedInImportStatusData: mocks.loadLinkedInImportStatusData,
}));
vi.mock("@/features/roles/sourcing-calibration-data", () => ({
  loadSourcingCalibrationData: mocks.loadSourcingCalibrationData,
}));
vi.mock("@/features/roles/role-workspace-data", () => ({
  loadRoleWorkspaceData: mocks.loadRoleWorkspaceData,
}));
vi.mock("@/features/roles/sourcing-chat-cards-data", () => ({
  loadSourcingChatCardsData: mocks.loadSourcingChatCardsData,
}));
vi.mock("@/features/roles/sourcing-cards-data", () => ({
  loadSourcingReviewActor: mocks.loadSourcingReviewActor,
}));
vi.mock("@/features/roles/sourcing-activation-data", () => ({
  loadSourcingActivationData: mocks.loadSourcingActivationData,
}));
vi.mock("@/features/roles/sourcing-data", () => ({
  loadSourcingWorkspaceData: mocks.loadSourcingWorkspaceData,
  unknownThreadId: mocks.unknownThreadId,
}));
vi.mock("@/features/roles/components/sourcing/sourcing-chat-screen", () => ({
  SourcingChatScreen: (props: unknown) => ({
    $$typeof: Symbol.for("react.transitional.element"),
    props,
    type: "sourcing-chat-screen-stub",
  }),
}));
vi.mock("@/features/roles/components/sourcing/sourcing-skeleton", () => ({
  CalibrationRowSkeleton: () => null,
  SourcingSkeleton: () => null,
}));
vi.mock("@/features/roles/components/calibration/calibration-slot", () => ({
  CalibrationSlot: () => null,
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
  beforeEach(() => {
    mocks.readCurrentMemberChatPilot.mockResolvedValue("not_enrolled");
  });

  it("requires an active Member before reading anything", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    await renderSection();
    expect(mocks.requireMember).toHaveBeenCalledOnce();
  });

  it("wraps the tab in a Suspense boundary with the chat skeleton", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    const page = await renderPage();
    const suspense = Children.toArray(page.props.children)[0] as ReactElement<{
      fallback: ReactElement;
    }>;
    expect(isValidElement(suspense.props.fallback)).toBe(true);
  });

  it("passes the archived flag and the sourcing read into the chat screen", async () => {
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

  describe("candidate cards", () => {
    const cardsRun = {
      runId: "30000000-0000-4000-8000-000000000001",
      strategyVersionId: "30000000-0000-4000-8000-000000000002",
      banded: true,
      turnId: null,
    };

    it("reads no cards, and no actor, for a chat with none to show", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadSourcingChatCardsData.mockClear();
      mocks.loadSourcingReviewActor.mockClear();

      const screen = (await renderSection()) as ReactElement<{
        actor: unknown;
        cards: unknown;
      }>;

      expect(mocks.loadSourcingChatCardsData).not.toHaveBeenCalled();
      expect(mocks.loadSourcingReviewActor).not.toHaveBeenCalled();
      expect(screen.props.cards).toEqual({});
      expect(screen.props.actor).toBeUndefined();
    });

    it("reads no run's cards, but still names the Member, for a chat that only has earlier searches", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce({
        status: "ready",
        view: {
          ...readySourcing.view,
          earlierCards: [
            {
              runId: "30000000-0000-4000-8000-000000000009",
              runNumber: 1,
              turnId: null,
              undecidedCount: 2,
            },
          ],
        },
      });
      mocks.loadSourcingChatCardsData.mockClear();

      const screen = (await renderSection()) as ReactElement<{
        actor: unknown;
        cards: unknown;
      }>;

      expect(mocks.loadSourcingChatCardsData).not.toHaveBeenCalled();
      expect(screen.props.cards).toEqual({});
      expect(screen.props.actor).toEqual({
        displayName: "Synthetic Operator",
        memberId: "member-id",
      });
    });

    it("reads the newest run's cards for the viewed chat and hands them to the screen with the Member", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce({
        status: "ready",
        view: { ...readySourcing.view, cardsRun },
      });
      const cards = { [cardsRun.runId]: { status: "unavailable" as const } };
      mocks.loadSourcingChatCardsData.mockResolvedValueOnce(cards);

      const screen = (await renderSection()) as ReactElement<{
        actor: unknown;
        asOfUtc: string;
        cards: unknown;
      }>;

      expect(mocks.loadSourcingChatCardsData).toHaveBeenLastCalledWith(
        roleId,
        soleThreadView.threadId,
        [
          {
            banded: true,
            runId: cardsRun.runId,
            strategyVersionId: cardsRun.strategyVersionId,
          },
        ],
      );
      expect(screen.props.asOfUtc).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      expect(screen.props.cards).toEqual(cards);
      expect(screen.props.actor).toEqual({
        displayName: "Synthetic Operator",
        memberId: "member-id",
      });
    });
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

  it("hands an unreadable sourcing read to the screen, which says so", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce({
      status: "unavailable",
    });
    const screen = (await renderSection()) as ReactElement<{ data: unknown }>;
    expect(screen.props.data).toEqual({ status: "unavailable" });
  });

  describe("the activation facts the proposal card approves with", () => {
    const readyActivation = {
      status: "ready",
      view: {
        companyBrainVersionId: null,
        companyId: "20000000-0000-4000-8000-000000000001",
        readiness: "ready",
        roleBrainVersionId: "60000000-0000-4000-8000-000000000001",
        roleId,
        roleLockVersion: "7",
        roleStatus: "draft",
        strategyId: null,
        strategyLockVersion: null,
        strategyVersionId: null,
        timeZone: null,
      },
    } as const satisfies SourcingActivationData;

    it("reads them for the same chat as the transcript", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadSourcingActivationData.mockClear();
      mocks.loadSourcingActivationData.mockResolvedValueOnce(readyActivation);
      await renderSection({ thread: "30000000-0000-4000-8000-000000000001" });
      expect(mocks.loadSourcingActivationData).toHaveBeenCalledWith(
        roleId,
        "30000000-0000-4000-8000-000000000001",
      );
    });

    it("hands the screen the Role's status, lock and stored zone, and nothing it should not", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadSourcingActivationData.mockResolvedValueOnce(readyActivation);
      const screen = (await renderSection()) as ReactElement<{
        data: { status: string; view: { activation: unknown } };
      }>;
      expect(screen.props.data.view.activation).toEqual({
        roleLockVersion: "7",
        roleStatus: "draft",
        status: "ready",
        timeZone: null,
      });
    });

    it("never reads an unreadable Role as active", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadSourcingActivationData.mockResolvedValueOnce({
        status: "not_found",
      });
      const screen = (await renderSection()) as ReactElement<{
        data: { view: { activation: unknown } };
      }>;
      expect(screen.props.data.view.activation).toEqual({
        status: "unavailable",
      });
    });
  });

  describe("an import in flight", () => {
    it("tells the screen about it, so the poller keeps running until it settles", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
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
      const screen = (await renderSection()) as ReactElement<{
        activeImport: unknown;
      }>;
      expect(screen.props.activeImport).toEqual({
        id: "50000000-0000-4000-8000-000000000001",
        status: "running",
      });
    });

    it("reads an unreadable import status as no import in flight", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadLinkedInImportStatusData.mockResolvedValueOnce({
        status: "unavailable",
      });
      const screen = (await renderSection()) as ReactElement<{
        activeImport: unknown;
      }>;
      expect(screen.props.activeImport).toBeNull();
    });
  });

  describe("the Calibration samples (PRO-491)", () => {
    const calibration = {
      asOfUtc: "2026-10-31",
      status: "ready",
      view: {
        expiredCount: 0,
        labellable: true,
        labelledByYouCount: 0,
        remainingCount: 0,
        roleActive: true,
        roleBrainApproved: true,
        sampleCount: 0,
        samples: [],
      },
    } satisfies SourcingCalibrationData;

    it("reads the Role's samples for no run, whichever chat is in view", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadSourcingCalibrationData.mockClear();
      mocks.loadSourcingCalibrationData.mockResolvedValueOnce(calibration);

      await renderSection({ thread: "30000000-0000-4000-8000-000000000001" });

      expect(mocks.loadSourcingCalibrationData).toHaveBeenCalledExactlyOnceWith(
        roleId,
        null,
      );
    });

    it("hands the screen the row inside a Suspense boundary of its own, so the samples never hold up the chat", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      // A read that never answers: the screen must still be returned.
      mocks.loadSourcingCalibrationData.mockReturnValueOnce(
        new Promise<SourcingCalibrationData>(() => undefined),
      );

      const screen = (await renderSection()) as ReactElement<{
        calibration: ReactElement<{
          children: ReactElement<{ roleId: string }>;
        }>;
      }>;

      expect(screen.props.calibration.type).toBe(Suspense);
      expect(screen.props.calibration.props.children.props.roleId).toBe(roleId);
    });
  });

  describe("LinkedIn imports in the chat (PRO-491)", () => {
    const threadId = soleThreadView.threadId;
    const importRunId = "70000000-0000-4000-8000-000000000001";

    function importView(
      overrides: Partial<LinkedInImportView> = {},
    ): LinkedInImportView {
      return {
        completedAt: "2026-10-31T10:05:00.000Z",
        createdAt: "2026-10-31T10:00:00.000Z",
        failedRowCount: 0,
        failureCode: null,
        importId: "70000000-0000-4000-8000-0000000000a1",
        importedByName: null,
        rowCount: 1,
        rows: [
          {
            band: "match",
            candidacyId: null,
            candidacyState: "surfaced",
            eligibility: "eligible",
            errorCode: null,
            exclusionReason: null,
            fullName: "Synthetic Person",
            headline: null,
            linkedinUrl: "https://www.linkedin.com/in/synthetic-person",
            outcome: "imported",
            resultId: null,
            reviewDisposition: "pending",
            rowNumber: 1,
          },
        ],
        runId: importRunId,
        runNumber: 5,
        runStatus: "completed",
        status: "completed",
        strategyId: threadId,
        succeededRowCount: 1,
        ...overrides,
      };
    }

    it("keeps the viewed chat's imports and reads their cards by run, with no version of their own", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadLinkedInImportsData.mockResolvedValueOnce({
        imports: [
          importView(),
          importView({
            importId: "70000000-0000-4000-8000-0000000000a2",
            runId: "70000000-0000-4000-8000-000000000002",
            strategyId: "99999999-9999-4999-8999-999999999990",
          }),
        ],
        status: "ready",
      });
      mocks.loadSourcingChatCardsData.mockClear();

      const screen = (await renderSection()) as ReactElement<{
        actor: unknown;
        data: { view: { imports: { runId: string }[] } };
      }>;

      expect(
        screen.props.data.view.imports.map((entry) => entry.runId),
      ).toEqual([importRunId]);
      expect(mocks.loadLinkedInImportsData).toHaveBeenCalledWith(
        roleId,
        threadId,
      );
      expect(mocks.loadSourcingChatCardsData).toHaveBeenCalledExactlyOnceWith(
        roleId,
        threadId,
        [{ banded: true, runId: importRunId, strategyVersionId: null }],
      );
      expect(screen.props.actor).toEqual({
        displayName: "Synthetic Operator",
        memberId: "member-id",
      });
    });

    it("reads only the newest import's cards, and leaves an older import's to its group", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      const olderRunId = "70000000-0000-4000-8000-000000000009";
      mocks.loadLinkedInImportsData.mockResolvedValueOnce({
        imports: [
          importView(),
          importView({
            createdAt: "2026-10-31T09:00:00.000Z",
            importId: "70000000-0000-4000-8000-0000000000a9",
            runId: olderRunId,
          }),
        ],
        status: "ready",
      });
      mocks.loadSourcingChatCardsData.mockClear();

      await renderSection();

      expect(mocks.loadSourcingChatCardsData).toHaveBeenCalledExactlyOnceWith(
        roleId,
        threadId,
        [{ banded: true, runId: importRunId, strategyVersionId: null }],
      );
    });

    it("reads the cards of an import whose judging ran out, which are still readable", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadLinkedInImportsData.mockResolvedValueOnce({
        imports: [
          importView({
            failureCode: "sourcing_scoring_incomplete",
            runStatus: "failed",
            status: "completed",
          }),
        ],
        status: "ready",
      });
      mocks.loadSourcingChatCardsData.mockClear();

      const screen = (await renderSection()) as ReactElement<{
        data: { view: { earlierCards: unknown[]; imports: unknown[] } };
      }>;

      expect(mocks.loadSourcingChatCardsData).toHaveBeenCalledExactlyOnceWith(
        roleId,
        threadId,
        [{ banded: true, runId: importRunId, strategyVersionId: null }],
      );
      expect(screen.props.data.view.imports).toHaveLength(1);
    });

    it("draws an import's candidates once: its run leaves the earlier searches", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce({
        status: "ready",
        view: {
          ...readySourcing.view,
          earlierCards: [
            {
              runId: importRunId,
              runNumber: 5,
              turnId: null,
              undecidedCount: 1,
            },
            {
              runId: "70000000-0000-4000-8000-000000000003",
              runNumber: 2,
              turnId: null,
              undecidedCount: 4,
            },
          ],
        },
      });
      mocks.loadLinkedInImportsData.mockResolvedValueOnce({
        imports: [importView()],
        status: "ready",
      });

      const screen = (await renderSection()) as ReactElement<{
        data: { view: { earlierCards: { runId: string }[] } };
      }>;

      expect(
        screen.props.data.view.earlierCards.map((run) => run.runId),
      ).toEqual(["70000000-0000-4000-8000-000000000003"]);
    });

    it("reads no cards for an import still running or one that imported no one", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadLinkedInImportsData.mockResolvedValueOnce({
        imports: [
          importView({ runStatus: "running", status: "processing" }),
          importView({
            importId: "70000000-0000-4000-8000-0000000000a3",
            rows: [
              {
                ...importView().rows[0]!,
                errorCode: "profile_not_found",
                outcome: "failed",
              },
            ],
          }),
        ],
        status: "ready",
      });
      mocks.loadSourcingChatCardsData.mockClear();

      await renderSection();

      expect(mocks.loadSourcingChatCardsData).not.toHaveBeenCalled();
    });

    it("reads an unreadable import list as none", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadLinkedInImportsData.mockResolvedValueOnce({
        status: "unavailable",
      });

      const screen = (await renderSection()) as ReactElement<{
        data: { view: { imports: unknown[] } };
      }>;

      expect(screen.props.data.view.imports).toEqual([]);
    });
  });

  describe("the chat the URL names (PRO-327)", () => {
    const chatId = "30000000-0000-4000-8000-000000000001";

    async function sectionFor(
      searchParams: Readonly<Record<string, string | string[] | undefined>>,
    ) {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadSourcingWorkspaceData.mockClear();
      return renderSection(searchParams);
    }

    it("reads the Role's default chat when the URL names none", async () => {
      await sectionFor({});
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        null,
      );
    });

    it("scopes the read to the named chat", async () => {
      await sectionFor({ thread: chatId.toUpperCase() });
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        chatId,
      );
    });

    it("reads a malformed chat id as a chat that does not exist", async () => {
      await sectionFor({ thread: "not-a-chat" });
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        mocks.unknownThreadId,
      );
    });

    it("ignores every parameter the two-step layout used", async () => {
      await sectionFor({
        candidate: "60000000-0000-4000-8000-000000000001",
        resultsBand: "near_miss",
        resultsPage: "3",
        resultsView: "cards",
        reviewRunsBefore: "4",
        run: "40000000-0000-4000-8000-000000000001",
        step: "review",
      });
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledWith(
        roleId,
        null,
      );
    });

    it("renders the chat for a stale ?step=review&run= link, not a Review step", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      const screen = (await renderSection({
        run: "40000000-0000-4000-8000-000000000001",
        step: "review",
      })) as ReactElement<{ data: unknown }>;
      expect(screen.props.data).toEqual(readySourcing);
    });
  });

  describe("one start for every read (PRO-427)", () => {
    it("starts the three reads once per render, before the section awaits any", async () => {
      mocks.loadRoleWorkspaceData.mockReset();
      mocks.loadSourcingWorkspaceData.mockReset();
      mocks.loadLinkedInImportStatusData.mockClear();
      mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValue(readySourcing);

      await renderPage();

      expect(mocks.loadRoleWorkspaceData).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingWorkspaceData).toHaveBeenCalledOnce();
      expect(mocks.loadLinkedInImportStatusData).toHaveBeenCalledOnce();
    });

    describe("the chat's imports", () => {
      function deferred<Value>() {
        let resolve!: (value: Value) => void;
        const promise = new Promise<Value>((done) => {
          resolve = done;
        });
        return { promise, resolve };
      }

      it("start once the sourcing read answers, before activation and import status do, for the chat it resolved", async () => {
        const activation = deferred<SourcingActivationData>();
        const importStatus = deferred<LinkedInImportStatusData>();
        mocks.loadRoleWorkspaceData.mockReset();
        mocks.loadSourcingWorkspaceData.mockReset();
        mocks.loadLinkedInImportsData.mockClear();
        mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
        mocks.loadSourcingWorkspaceData.mockResolvedValue(readySourcing);
        mocks.loadSourcingActivationData.mockReturnValueOnce(
          activation.promise,
        );
        mocks.loadLinkedInImportStatusData.mockReturnValueOnce(
          importStatus.promise,
        );

        await renderPage();
        await vi.waitFor(() => {
          expect(mocks.loadLinkedInImportsData).toHaveBeenCalledOnce();
        });

        expect(mocks.loadLinkedInImportsData).toHaveBeenCalledWith(
          roleId,
          soleThreadView.threadId,
        );
        activation.resolve({ status: "unavailable" });
        importStatus.resolve({ active: null, status: "ready" });
      });

      it.each([
        ["not found", { status: "not_found" } as const],
        ["unavailable", { status: "unavailable" } as const],
      ])("are not read when the sourcing read is %s", async (_name, read) => {
        mocks.loadRoleWorkspaceData.mockReset();
        mocks.loadSourcingWorkspaceData.mockReset();
        mocks.loadLinkedInImportsData.mockClear();
        mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
        mocks.loadSourcingWorkspaceData.mockResolvedValue(read);

        await renderPage();
        await new Promise((done) => setTimeout(done, 0));

        expect(mocks.loadLinkedInImportsData).not.toHaveBeenCalled();
      });

      it("are read once per render", async () => {
        mocks.loadRoleWorkspaceData.mockReset();
        mocks.loadSourcingWorkspaceData.mockReset();
        mocks.loadLinkedInImportsData.mockClear();
        mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
        mocks.loadSourcingWorkspaceData.mockResolvedValue(readySourcing);

        await renderSection();

        expect(mocks.loadLinkedInImportsData).toHaveBeenCalledOnce();
      });
    });

    it("handles the rejection of a read no section awaits, so it cannot go unhandled", async () => {
      mocks.loadRoleWorkspaceData.mockReset();
      mocks.loadSourcingWorkspaceData.mockReset();
      const imports = Promise.reject<LinkedInImportStatusData>(
        new Error("NEXT_REDIRECT"),
      );
      const importsCatch = vi.spyOn(imports, "catch");
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce({
        status: "not_found",
      });
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadLinkedInImportStatusData.mockReturnValueOnce(imports);

      await expect(renderSection()).rejects.toThrow();

      expect(importsCatch).toHaveBeenCalledOnce();
    });

    it("still lets the section that awaits a read see its rejection", async () => {
      mocks.loadRoleWorkspaceData.mockReset();
      mocks.loadSourcingWorkspaceData.mockReset();
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
      mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
      mocks.loadLinkedInImportStatusData.mockRejectedValueOnce(
        new Error("NEXT_REDIRECT"),
      );

      await expect(renderSection()).rejects.toThrow("NEXT_REDIRECT");
    });
  });

  describe("for a Member who gets the chat", () => {
    const conversationId = "30000000-0000-4000-8000-000000000001";

    function startedReads() {
      return [
        mocks.loadSourcingWorkspaceData,
        mocks.loadSourcingActivationData,
        mocks.loadLinkedInImportStatusData,
        mocks.loadLinkedInImportsData,
        mocks.loadSourcingChatCardsData,
        mocks.loadSourcingReviewActor,
      ];
    }

    async function renderLandingSection() {
      const page = await renderPage();
      const suspense = Children.toArray(page.props.children)[0];
      const section = (suspense as ReactElement<{ children: ReactElement }>)
        .props.children;
      return (section.type as (props: unknown) => Promise<unknown>)(
        section.props,
      ) as Promise<ReactElement<{ view: unknown }>>;
    }

    beforeEach(() => {
      mocks.readCurrentMemberChatPilot.mockResolvedValue("enrolled");
      mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
      mocks.loadRoleChatConversation.mockResolvedValue({
        conversationId,
        status: "ready",
      });
      for (const read of startedReads()) read.mockClear();
      mocks.loadSourcingCalibrationData.mockClear();
    });

    it("starts no read of the old tab, only Calibration", async () => {
      await renderLandingSection();

      for (const read of startedReads()) expect(read).not.toHaveBeenCalled();
      expect(mocks.loadSourcingCalibrationData).toHaveBeenCalledExactlyOnceWith(
        roleId,
        null,
      );
    });

    it("hands the landing the Member's chat about the Role", async () => {
      const landing = await renderLandingSection();

      expect(landing.props.view).toEqual({
        href: `/chat/${conversationId}`,
        kind: "continue",
      });
    });

    it("offers to start a chat when there is none, and reads an archived Role as archived", async () => {
      mocks.loadRoleChatConversation.mockResolvedValue({
        conversationId: null,
        status: "ready",
      });
      expect((await renderLandingSection()).props.view).toEqual({
        href: `/chat?role=${roleId}`,
        kind: "start",
        lookupFailed: false,
      });

      mocks.loadRoleWorkspaceData.mockResolvedValue({
        status: "ready",
        view: { ...readyWorkspace.view, status: "archived" },
      });
      expect((await renderLandingSection()).props.view).toEqual({
        kind: "archived",
      });
    });

    it("404s for a Role that is not found, and throws for an unreadable one", async () => {
      mocks.loadRoleWorkspaceData.mockResolvedValue({ status: "not_found" });
      await expect(renderLandingSection()).rejects.toThrow("NEXT_NOT_FOUND");

      mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
      mocks.loadRoleChatConversation.mockResolvedValue({
        status: "not_found",
      });
      await expect(renderLandingSection()).rejects.toThrow("NEXT_NOT_FOUND");

      mocks.loadRoleChatConversation.mockResolvedValue({
        conversationId: null,
        status: "ready",
      });
      mocks.loadRoleWorkspaceData.mockResolvedValue({ status: "unavailable" });
      await expect(renderLandingSection()).rejects.toThrow(
        "Role workspace data is unavailable.",
      );
    });
  });

  describe("when the chat state cannot be read", () => {
    it("shows the unavailable card and starts no read, never the old composer", async () => {
      mocks.readCurrentMemberChatPilot.mockResolvedValue("unavailable");
      mocks.loadSourcingWorkspaceData.mockClear();
      mocks.loadRoleWorkspaceData.mockClear();

      const page = await renderPage();

      expect(Children.toArray(page.props.children)).toHaveLength(1);
      expect(mocks.loadSourcingWorkspaceData).not.toHaveBeenCalled();
      expect(mocks.loadRoleWorkspaceData).not.toHaveBeenCalled();
    });
  });

  it("reads the chat state once, before anything else", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValueOnce(readyWorkspace);
    mocks.loadSourcingWorkspaceData.mockResolvedValueOnce(readySourcing);
    mocks.readCurrentMemberChatPilot.mockClear();
    await renderSection();
    expect(mocks.readCurrentMemberChatPilot).toHaveBeenCalledOnce();
  });
});
