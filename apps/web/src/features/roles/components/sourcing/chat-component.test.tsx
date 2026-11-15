import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SourcingChatTurnComponent } from "@provena/application";
import { sourcingChatComponentKinds } from "@provena/contracts";

import { renderWithIntl } from "@/test/render-with-intl";

import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";
import type { SourcingChatTurnView } from "@/features/roles/sourcing-view-model";

import { ChatComponent, type ChatComponentCards } from "./chat-component";
import {
  runId,
  turnView,
  workspaceView,
} from "./components/component-test-fixtures";
import {
  loaded,
  reviewRow,
  reviewRun,
  roleId as cardsRoleId,
  row,
  run,
  threadId,
} from "@/features/roles/components/candidate-review/results-test-fixtures";

vi.mock("@/features/roles/sourcing-actions", () => ({
  answerSourcingChatQuestionsAction: vi.fn(),
  approveSourcingProposalAction: vi.fn(),
  findMoreSourcingMatchesAction: vi.fn(),
  requestSourcingRunRescoreAction: vi.fn(),
  runSourcingSearchAction: vi.fn(),
  stopSourcingRunAction: vi.fn(),
}));

vi.mock("./sourcing-status-poller", () => ({
  useSourcingLiveRunCost: () => null,
  useSourcingPollHold: () => undefined,
  useSourcingStatusRun: () => undefined,
}));

vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));

function renderComponent(
  component: SourcingChatTurnComponent,
  props: {
    cards?: ChatComponentCards;
    isNewestTurn?: boolean;
    onSend?: (message: string) => void;
    sendDisabled?: boolean;
    turn?: SourcingChatTurnView | null;
  } = {},
) {
  const onSend = props.onSend ?? vi.fn();
  return renderWithIntl(
    <ChatComponent
      cards={props.cards}
      component={component}
      isNewestTurn={props.isNewestTurn ?? true}
      onSend={onSend}
      readOnly={false}
      sendDisabled={props.sendDisabled ?? false}
      turn={props.turn === undefined ? turnView() : props.turn}
      view={workspaceView()}
    />,
  );
}

describe("ChatComponent", () => {
  it("renders a text component as one paragraph each, with no markup", () => {
    const { container } = renderComponent({
      kind: "text",
      paragraphs: ["First <b>idea</b>.", "Second idea."],
    });

    expect(screen.getByText("First <b>idea</b>.")).toBeInTheDocument();
    expect(screen.getByText("Second idea.")).toBeInTheDocument();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelectorAll("p")).toHaveLength(2);
  });

  it("renders a fact list as a description list under its title", () => {
    renderComponent({
      kind: "fact_list",
      title: "What we know",
      facts: [
        { label: "Location", value: "New York" },
        { label: "Experience", value: "1 to 3 years" },
      ],
    });

    expect(screen.getByText("What we know")).toBeInTheDocument();
    const term = screen.getByText("Location");
    expect(term.tagName).toBe("DT");
    expect(term.nextElementSibling).toHaveTextContent("New York");
    expect(screen.getByText("1 to 3 years").tagName).toBe("DD");
  });

  it("gives an untitled fact list a name from the catalog", () => {
    renderComponent({
      kind: "fact_list",
      title: null,
      facts: [{ label: "Location", value: "New York" }],
    });
    expect(screen.getByText("Details")).toBeInTheDocument();
  });

  it("renders a company list with headcount and note when it has them", () => {
    renderComponent({
      kind: "company_list",
      title: "Competitors",
      companies: [
        {
          providerCompanyId: "1",
          name: "Ramp",
          headcount: 1,
          note: "Spend management",
        },
        { providerCompanyId: "2", name: "Brex", headcount: 800, note: null },
        {
          providerCompanyId: "3",
          name: "Mercury",
          headcount: null,
          note: null,
        },
      ],
    });

    const list = screen.getByRole("list", { name: "Competitors" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Ramp");
    expect(items[0]).toHaveTextContent("1 person");
    expect(items[0]).toHaveTextContent("Spend management");
    expect(items[1]).toHaveTextContent("800 people");
    expect(items[2]).not.toHaveTextContent("people");
  });

  it("draws a citation in a company note and in a paragraph as a link", () => {
    renderComponent({
      kind: "company_list",
      title: "Competitors",
      companies: [
        {
          providerCompanyId: "1",
          name: "Ramp",
          headcount: null,
          note: "Spend management. ([ramp.com](https://ramp.com/?utm_source=openai))",
        },
      ],
    });
    renderComponent({
      kind: "text",
      paragraphs: [
        "Cited ([brex.com](https://www.brex.com/?utm_source=openai)).",
      ],
    });

    expect(
      screen.getByRole("link", { name: "Opens ramp.com in a new tab" }),
    ).toHaveAttribute("href", "https://ramp.com/");
    expect(
      screen.getByRole("link", { name: "Opens brex.com in a new tab" }),
    ).toHaveAttribute("href", "https://www.brex.com/");
    expect(document.body).not.toHaveTextContent("utm_source");
  });

  it("gives an untitled company list a name from the catalog", () => {
    renderComponent({
      kind: "company_list",
      title: null,
      companies: [
        { providerCompanyId: "1", name: "Ramp", headcount: null, note: null },
      ],
    });
    expect(screen.getByRole("list", { name: "Companies" })).toBeInTheDocument();
  });

  it("renders suggested actions as buttons that send their own words", () => {
    const onSend = vi.fn();
    renderComponent(
      {
        kind: "suggested_actions",
        actions: [
          { id: "a", label: "Narrow it", message: "Only New York" },
          { id: "b", label: "Widen it", message: "Include Boston" },
        ],
      },
      { onSend },
    );

    const group = screen.getByRole("list", { name: "Suggested replies" });
    expect(within(group).getAllByRole("button")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Widen it" }));
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Include Boston");
  });

  it("disables suggested actions when sending is not possible", () => {
    const onSend = vi.fn();
    renderComponent(
      {
        kind: "suggested_actions",
        actions: [{ id: "a", label: "Narrow it", message: "Only New York" }],
      },
      { onSend, sendDisabled: true },
    );
    const button = screen.getByRole("button", { name: "Narrow it" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("renders the locked notice as a neutral status", () => {
    renderComponent({ kind: "locked_notice", reason: "crust_era" });
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent(
      "This chat was made with the previous search. Start a new persona to search again.",
    );
    expect(notice).not.toHaveAttribute("data-variant", "destructive");
  });

  it.each<[string, SourcingChatTurnComponent, string]>([
    [
      "unsupported",
      { kind: "unsupported" },
      "This message has content this version can't show.",
    ],
  ] as const)(
    "renders a neutral line for a %s component",
    (_kind, component, text) => {
      const { container } = renderComponent(component);
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(container.querySelectorAll("button")).toHaveLength(0);
    },
  );

  describe("candidate cards", () => {
    const component = {
      kind: "candidate_cards",
      runId: run.id,
      strategyVersionId: runId,
    } as const;
    const pagination = (count: number) => ({
      hasNext: false,
      hasPrevious: false,
      page: 1,
      pageSize: 100 as const,
      rangeEnd: count,
      rangeStart: count === 0 ? 0 : 1,
      totalCount: count,
      totalPages: count === 0 ? 0 : 1,
    });
    const data: SourcingChatCardsData = {
      asOfUtc: "2026-01-15",
      matches: {
        pagination: pagination(1),
        rows: [
          {
            ...row,
            band: "match",
            fullName: "River Bista",
            review: reviewRow(row.resultId, { profile: loaded() }),
          },
        ],
      },
      nearMisses: { pagination: pagination(0), rows: [] },
      requirementLabels: {},
      review: reviewRun,
      run: { ...run, kind: "checklist" },
      status: "ready",
    };
    const cards: ChatComponentCards = {
      data: { [run.id]: data },
      env: {
        actor: { displayName: "Synthetic Operator", memberId: "member-id" },
        asOfUtc: "2026-01-15",
        locked: false,
        roleId: cardsRoleId,
        threadId,
      },
    };

    it("draws the cards the page read for the run it names", () => {
      renderComponent(component, { cards });

      expect(
        screen.getByRole("region", {
          name: "1 person matches. Approve the ones you want to reach out to.",
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("article", { name: "River Bista" }),
      ).toBeInTheDocument();
    });

    it("says the cards are unavailable when the page read none for the run", () => {
      renderComponent(component, { cards: { ...cards, data: {} } });

      expect(
        screen.getByText(
          "The candidates from this search couldn't be loaded. Reload the page to try again.",
        ),
      ).toBeInTheDocument();
    });

    it("says the cards are unavailable when it was given no cards at all", () => {
      renderComponent(component);

      expect(
        screen.getByText(/couldn't be loaded\. Reload the page/u),
      ).toBeInTheDocument();
    });
  });

  describe("a proposal while something else is going on", () => {
    const proposal: SourcingChatTurnComponent = {
      kind: "proposal",
      promptText: "Find AEs",
      additions: [],
      assumptions: [],
    };
    const pendingTurn = () =>
      turnView({
        proposalNumber: 1,
        proposalState: "pending",
        resultVersionId: "22222222-2222-4222-8222-222222222222",
      });
    const renderProposal = (
      view: ReturnType<typeof workspaceView>,
      turnInFlight = false,
    ) =>
      renderWithIntl(
        <ChatComponent
          component={proposal}
          isNewestTurn
          onSend={vi.fn()}
          readOnly={false}
          sendDisabled={false}
          turn={pendingTurn()}
          turnInFlight={turnInFlight}
          view={view}
        />,
      );

    it("can be approved when nothing else is going on", () => {
      renderProposal(workspaceView());
      expect(
        screen.getByRole("button", { name: "Approve proposal 1" }),
      ).toBeEnabled();
    });

    it("cannot be approved while the agent answers the chat, or the Member's message is on its way", () => {
      const { unmount } = renderProposal(
        workspaceView({ hasActiveTurn: true }),
      );
      expect(
        screen.getByRole("button", { name: "Approve proposal 1" }),
      ).toBeDisabled();
      expect(
        screen.getByText(
          "The agent is answering. Approve once it has finished.",
        ),
      ).toBeInTheDocument();
      unmount();
      renderProposal(workspaceView(), true);
      expect(
        screen.getByRole("button", { name: "Approve proposal 1" }),
      ).toBeDisabled();
    });

    it.each([
      [
        true,
        "A search is running on this Role. Approve once it has finished or been stopped.",
      ],
      [
        false,
        "Another chat on this Role is searching. Approve once it has finished or been stopped.",
      ],
    ])(
      "cannot be approved while a search runs (this chat's: %s)",
      (owned, reason) => {
        renderProposal(
          workspaceView({
            activeRun: {
              ownedByViewedThread: owned,
              runId,
              runNumber: 1,
              status: "running",
              strategyId: "99999999-9999-4999-8999-999999999999",
              threadNumber: 1,
              threadTitle: null,
            },
            runActive: true,
          }),
        );
        expect(
          screen.getByRole("button", { name: "Approve proposal 1" }),
        ).toBeDisabled();
        expect(screen.getByText(reason)).toBeInTheDocument();
      },
    );
  });

  it("places every kind the contract can store", () => {
    // Each stored kind has a case above: rendering all of them on a turn that
    // carries its facts must not throw and must never render nothing, so no
    // component can disappear silently.
    const samples: Record<
      (typeof sourcingChatComponentKinds)[number],
      SourcingChatTurnComponent
    > = {
      candidate_cards: {
        kind: "candidate_cards",
        runId,
        strategyVersionId: runId,
      },
      company_list: {
        kind: "company_list",
        title: null,
        companies: [
          { providerCompanyId: "1", name: "Ramp", headcount: null, note: null },
        ],
      },
      fact_list: {
        kind: "fact_list",
        title: null,
        facts: [{ label: "A", value: "B" }],
      },
      locked_notice: { kind: "locked_notice", reason: "crust_era" },
      proposal: {
        kind: "proposal",
        promptText: "Find AEs",
        additions: [],
        assumptions: [],
      },
      question_options: {
        kind: "question_options",
        questions: [
          {
            id: "q",
            prompt: "Which?",
            options: [
              { id: "a", label: "A" },
              { id: "b", label: "B" },
            ],
            defaultOptionId: null,
            allowFreeText: false,
          },
        ],
      },
      run_status: {
        kind: "run_status",
        runId,
        steps: [{ code: "done", detailCount: 3 }],
      },
      suggested_actions: {
        kind: "suggested_actions",
        actions: [{ id: "a", label: "Go", message: "Go" }],
      },
      text: { kind: "text", paragraphs: ["Hello"] },
    };
    const turn = turnView({
      proposalNumber: 1,
      proposalState: "pending",
      resultVersionId: "22222222-2222-4222-8222-222222222222",
      runStatus: {
        outcome: "in_progress",
        run: null,
        runId,
        steps: [{ code: "searching", detailCount: null, inFlight: true }],
        stoppable: false,
      },
    });
    for (const kind of sourcingChatComponentKinds) {
      const { container, unmount } = renderComponent(samples[kind], { turn });
      expect(container).not.toBeEmptyDOMElement();
      unmount();
    }
  });
});
