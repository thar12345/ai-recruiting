import { fireEvent, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";
import { renderWithIntl } from "@/test/render-with-intl";
import { soleThreadView, soleThreadViewId } from "@/test/sourcing-thread-view";

const { pollerProps } = vi.hoisted(() => ({
  pollerProps: [] as Record<string, unknown>[],
}));

vi.mock("@/features/roles/sourcing-actions", () => ({
  archiveSourcingChatThreadAction: vi.fn(async () => ({ status: "idle" })),
  createSourcingChatThreadAction: vi.fn(async () => ({ status: "idle" })),
  renameSourcingChatThreadAction: vi.fn(async () => ({ status: "idle" })),
  restoreSourcingChatThreadAction: vi.fn(async () => ({ status: "idle" })),
  sendSourcingMessageAction: vi.fn(async () => ({ status: "sent" })),
  stopSourcingMessageAction: vi.fn(async () => ({
    memberMessage: null,
    status: "stopped",
  })),
}));
vi.mock("@/features/roles/linkedin-import-actions", () => ({
  importLinkedInProfilesAction: vi.fn(async () => ({ status: "idle" })),
}));
vi.mock("@/features/roles/sourcing-calibration-actions", () => ({
  labelSourcingSampleAction: vi.fn(async () => ({ status: "idle" })),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("./sourcing-status-poller", () => ({
  SourcingStatusPoller: function Poller({
    children,
    ...props
  }: { children: ReactNode } & Record<string, unknown>) {
    pollerProps.push(props);
    return <div data-testid="poller">{children}</div>;
  },
  useSourcingConnectionLost: () => false,
  useSourcingLiveRunCost: () => null,
  useSourcingLiveTurnProgress: () => null,
  useSourcingPollHold: () => undefined,
  useSourcingPollingStalled: () => false,
  useSourcingStatusRun: () => undefined,
}));

import {
  loaded,
  reviewRow,
  reviewRun,
  row as cardRow,
  run as cardsRun,
} from "@/features/roles/components/candidate-review/results-test-fixtures";
import { CalibrationDisclosure } from "@/features/roles/components/calibration/calibration-disclosure";
import { SourcingChatScreen } from "./sourcing-chat-screen";

const roleId = "11111111-1111-4111-8111-111111111111";
const otherChat = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function ready(
  overrides: Partial<SourcingWorkspaceView> = {},
): SourcingWorkspaceData {
  return {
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
      ...overrides,
    },
  };
}

function renderScreen(
  data: SourcingWorkspaceData = ready(),
  extra: Partial<Parameters<typeof SourcingChatScreen>[0]> = {},
) {
  return renderWithIntl(
    <SourcingChatScreen archived={false} data={data} {...extra} />,
  );
}

describe("SourcingChatScreen", () => {
  beforeEach(() => {
    pollerProps.length = 0;
  });

  it("says so when the read failed, and draws no chat", () => {
    renderScreen({ status: "unavailable" });
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByRole("log")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("is one region named for the chat, holding the list, the strip and the chat", () => {
    renderScreen();

    const region = screen.getByRole("region", { name: "Sourcing agent" });
    expect(region).toHaveAttribute("data-slot", "sourcing-workspace");
    expect(
      within(region).getByRole("navigation", { name: "Chats" }),
    ).toBeInTheDocument();
    expect(
      within(region).getByRole("button", { name: /^Open chat list/u }),
    ).toBeInTheDocument();
    expect(
      within(region).getByRole("log", { name: "Sourcing chat" }),
    ).toBeInTheDocument();
    expect(
      within(region).getByRole("heading", { name: "Who are we looking for?" }),
    ).toBeInTheDocument();
  });

  it("says an unknown chat was swapped in the chat pane, not in the list column", () => {
    renderScreen(ready({ threadNotFound: true }));

    const notice = screen.getByText(
      "That chat wasn't found, so the most recent chat is shown.",
    );
    expect(
      within(screen.getByRole("navigation", { name: "Chats" })).queryByText(
        /That chat wasn't found/u,
      ),
    ).toBeNull();
    expect(
      screen.getByRole("log").parentElement?.parentElement,
    ).toContainElement(notice);
    expect(notice.closest("[class*='lg:hidden']")).toBeNull();
    expect(notice.closest("[class*='hidden']")).toBeNull();
  });

  it("has no Set up or Review step, checklist, strategy card, footer or results", () => {
    renderScreen();

    expect(screen.queryByRole("navigation", { name: "Steps" })).toBeNull();
    expect(screen.queryByText("Set up search")).toBeNull();
    expect(screen.queryByText("Review candidates")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Run/u })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Analy[sz]e/u })).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  describe("the Calibration row (PRO-491)", () => {
    const calibrationData = {
      asOfUtc: "2026-10-31",
      status: "ready",
      view: {
        expiredCount: 0,
        labellable: true,
        labelledByYouCount: 0,
        remainingCount: 3,
        roleActive: true,
        roleBrainApproved: true,
        sampleCount: 3,
        samples: [],
      },
    } as const;
    const calibration = (
      <CalibrationDisclosure data={calibrationData} roleId={roleId} />
    );

    it("closes the chat list column, beneath the chats", () => {
      renderScreen(ready(), { calibration });

      const list = screen.getByRole("navigation", { name: "Chats" });
      const row = within(list).getByRole("region", { name: "Calibration" });
      expect(
        within(row).getAllByRole("button", {
          name: "Calibration (3 to label)",
        }),
      ).not.toHaveLength(0);
      expect(
        list.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_CONTAINED_BY,
      ).toBeTruthy();
      expect(
        within(list)
          .getByRole("link", { name: "Fintech SDRs" })
          .compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("is there in whichever chat is in view", () => {
      renderScreen(
        ready({ threadId: otherChat, threadTitle: "Another chat" }),
        { calibration },
      );
      expect(
        screen.getByRole("region", { name: "Calibration" }),
      ).toBeInTheDocument();
    });

    it("rides in the phone drawer's list too", async () => {
      renderScreen(ready(), { calibration });

      fireEvent.click(screen.getByRole("button", { name: /^Open chat list/u }));

      const drawer = await screen.findByRole("dialog", { name: "Chats" });
      expect(
        within(drawer).getByRole("region", { name: "Calibration" }),
      ).toBeInTheDocument();
    });

    it("is absent for a Role the tab does not show it for", () => {
      renderScreen(ready(), { calibration: null });
      expect(screen.queryByRole("region", { name: "Calibration" })).toBeNull();
    });

    it("is absent when the caller reads no samples", () => {
      renderScreen();
      expect(screen.queryByRole("region", { name: "Calibration" })).toBeNull();
    });
  });

  it("is two columns from the desktop breakpoint: a fixed-width list beside the chat", () => {
    renderScreen();

    const column = screen.getByRole("navigation", {
      name: "Chats",
    }).parentElement!;
    expect(column).toHaveClass("hidden", "lg:flex", "lg:border-r");
    expect(column.parentElement).toHaveClass(
      "grid",
      "lg:grid-cols-[16rem_minmax(0,1fr)]",
    );
    expect(column.nextElementSibling).toContainElement(screen.getByRole("log"));
  });

  it("shows the strip only below the desktop breakpoint", () => {
    renderScreen();
    expect(
      screen.getByRole("button", { name: /^Open chat list/u }).parentElement,
    ).toHaveClass("lg:hidden");
    expect(
      screen.getByRole("button", { name: /^Open chat list/u }),
    ).toHaveClass("lg:hidden");
  });

  it("keys the chat by thread, so a draft never carries to another chat", () => {
    const { rerender } = renderScreen();
    fireEvent.change(screen.getByLabelText("Message the sourcing agent"), {
      target: { value: "half a thought" },
    });
    expect(screen.getByLabelText("Message the sourcing agent")).toHaveValue(
      "half a thought",
    );

    const other = ready({ threadId: otherChat });
    rerender(<SourcingChatScreen archived={false} data={other} />);

    expect(screen.getByLabelText("Message the sourcing agent")).toHaveValue("");
  });

  it("locks a Crust-era chat: the notice ends the transcript and the composer is disabled", () => {
    renderScreen(ready({ locked: true }));

    expect(
      within(screen.getByRole("log")).getByText(
        "This chat was made with the previous search. Start a new persona to search again.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
  });

  describe("candidate cards (PRO-489)", () => {
    const runId = "33333333-3333-4333-8333-333333333333";
    const cards: Record<string, SourcingChatCardsData> = {
      [runId]: {
        asOfUtc: "2026-01-15",
        matches: {
          pagination: {
            hasNext: false,
            hasPrevious: false,
            page: 1,
            pageSize: 100,
            rangeEnd: 1,
            rangeStart: 1,
            totalCount: 1,
            totalPages: 1,
          },
          rows: [
            {
              ...cardRow,
              band: "match",
              fullName: "River Bista",
              review: reviewRow(cardRow.resultId, { profile: loaded() }),
            },
          ],
        },
        nearMisses: {
          pagination: {
            hasNext: false,
            hasPrevious: false,
            page: 1,
            pageSize: 100,
            rangeEnd: 0,
            rangeStart: 0,
            totalCount: 0,
            totalPages: 0,
          },
          rows: [],
        },
        requirementLabels: {},
        review: reviewRun,
        run: { ...cardsRun, id: runId, kind: "checklist" },
        status: "ready",
      },
    };
    const cardsRunView = {
      runId,
      banded: true,
      strategyVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      turnId: null,
    };

    it("draws the cards the page read inside the chat, decided as the signed-in Member", () => {
      renderScreen(ready({ cardsRun: cardsRunView }), {
        actor: { displayName: "Synthetic Operator", memberId: "member-id" },
        asOfUtc: "2026-01-15",
        cards,
      });

      const log = screen.getByRole("log");
      expect(
        within(log).getByRole("article", { name: "River Bista" }),
      ).toBeVisible();
      expect(
        within(log).getByRole("button", { name: "Approve" }),
      ).toBeEnabled();
    });

    it("keeps the cards of a locked chat decidable while its composer stays closed", () => {
      renderScreen(ready({ cardsRun: cardsRunView, locked: true }), {
        actor: { displayName: null, memberId: "member-id" },
        asOfUtc: "2026-01-15",
        cards,
      });

      expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
      expect(
        screen.getByLabelText("Message the sourcing agent"),
      ).toBeDisabled();
    });
  });

  it("disables the composer of an archived Role", () => {
    renderScreen(ready(), { archived: true });
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
    expect(screen.getByRole("button", { name: "New persona" })).toBeDisabled();
  });

  describe("the one status poller", () => {
    it("is mounted once around the list and the chat", () => {
      renderScreen();
      expect(screen.getAllByTestId("poller")).toHaveLength(1);
      expect(
        within(screen.getByTestId("poller")).getByRole("log"),
      ).toBeInTheDocument();
    });

    it("tells the poller what the page shows: the chat, the Role's search and the viewed chat's run", () => {
      renderScreen(
        ready({
          activeRun: {
            ownedByViewedThread: true,
            runId: "run-1",
            runNumber: 2,
            status: "running",
            strategyId: soleThreadViewId,
            threadNumber: 1,
            threadTitle: null,
          },
          currentVersionId: "version-1",
          latestRun: {
            cardCount: null,
            completedAt: null,
            costCapMicroUsd: 2_500_000,
            costMicroUsd: 97_000,
            createdAt: "2026-10-30T00:00:00.000Z",
            evaluationJobId: null,
            failureCode: null,
            findMoreAvailable: false,
            id: "run-1",
            queryVariantCap: 3,
            runNumber: 2,
            source: "exa_search",
            status: "running",
            stopReason: null,
            strategyVersionId: "version-1",
          },
          runActive: true,
        }),
      );

      expect(pollerProps.at(-1)).toMatchObject({
        activeRun: { id: "run-1", status: "running" },
        currentVersionId: "version-1",
        otherChatBusy: false,
        roleId,
        runActive: true,
        threadId: soleThreadViewId,
        turn: null,
        viewedThreadRun: {
          cardCount: null,
          id: "run-1",
          source: "exa_search",
          status: "running",
        },
      });
      // Spend moves in place from the poller's answers, so it is not a prop.
      expect(pollerProps.at(-1)?.viewedThreadRun).not.toHaveProperty(
        "costMicroUsd",
      );
    });

    it("hands it the viewed chat's turn in flight", () => {
      renderScreen(
        ready({
          activeTurn: {
            id: "turn-1",
            progressDetail: "Ramp",
            progressLabel: "looking_up",
            status: "processing",
          },
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              answers: null,
              assumptions: [],
              components: [],
              costMicroUsd: 0,
              createdAt: "2026-10-30T00:00:00.000Z",
              envelopeVersion: 6,
              errorCode: null,
              estimate: null,
              id: "turn-1",
              intent: null,
              isActive: true,
              isSystem: false,
              memberMessage: "Find AEs",
              preview: null,
              progressDetail: "Ramp",
              progressLabel: "looking_up",
              proposalNumber: null,
              proposalState: null,
              questions: null,
              resultVersionId: null,
              runStatus: null,
              searchStartable: false,
              status: "processing",
              webSources: [],
            },
          ],
        }),
      );
      expect(pollerProps.at(-1)).toMatchObject({
        turn: { id: "turn-1", status: "processing" },
      });
      // Progress moves in place from the poller's answers, so it is not a prop.
      expect(pollerProps.at(-1)?.turn).not.toHaveProperty("progressLabel");
    });

    it("hands it a turn in flight that the transcript leaves out, so it polls for it", () => {
      renderScreen(
        ready({
          activeTurn: {
            id: "analysis-turn",
            progressDetail: null,
            progressLabel: "queued",
            status: "pending",
          },
          hasActiveTurn: true,
          turns: [],
        }),
      );
      expect(pollerProps.at(-1)).toMatchObject({
        turn: { id: "analysis-turn", status: "pending" },
      });
    });

    it("says when another open chat is busy, and ignores an archived one", () => {
      const busy = {
        ...soleThreadView.threads[0]!,
        hasActiveTurn: true,
        id: otherChat,
        running: true,
      };
      renderScreen(ready({ threads: [...soleThreadView.threads, busy] }));
      expect(pollerProps.at(-1)).toMatchObject({ otherChatBusy: true });

      renderScreen(
        ready({
          threads: [
            ...soleThreadView.threads,
            { ...busy, archivedAt: "2026-10-01T00:00:00.000Z" },
          ],
        }),
      );
      expect(pollerProps.at(-1)).toMatchObject({ otherChatBusy: false });
    });

    it("passes the LinkedIn import in flight through", () => {
      renderScreen(ready(), { activeImport: { id: "i1", status: "running" } });
      expect(pollerProps.at(-1)).toMatchObject({
        activeImport: { id: "i1", status: "running" },
      });
    });
  });
});
