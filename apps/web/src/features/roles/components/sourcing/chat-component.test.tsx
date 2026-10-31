import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SourcingChatTurnComponent } from "@provena/application";
import { sourcingChatComponentKinds } from "@provena/contracts";

import { renderWithIntl } from "@/test/render-with-intl";

import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";

import { ChatComponent, type ChatComponentCards } from "./chat-component";
import {
  loaded,
  reviewRow,
  reviewRun,
  roleId,
  row,
  run,
  threadId,
} from "./results-test-fixtures";

const runId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));

function renderComponent(
  component: SourcingChatTurnComponent,
  props: { onSend?: (message: string) => void; sendDisabled?: boolean } = {},
) {
  const onSend = props.onSend ?? vi.fn();
  return renderWithIntl(
    <ChatComponent
      component={component}
      onSend={onSend}
      sendDisabled={props.sendDisabled ?? false}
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
      "question_options",
      {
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
      "Questions from the agent aren't shown here yet.",
    ],
    [
      "proposal",
      {
        kind: "proposal",
        promptText: "Find AEs",
        additions: [],
        assumptions: [],
      },
      "The proposed search isn't shown here yet.",
    ],
    [
      "run_status",
      {
        kind: "run_status",
        runId,
        steps: [{ code: "searching", detailCount: null }],
      },
      "Search progress isn't shown here yet.",
    ],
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
    const data: SourcingChatCardsData = {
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
            ...row,
            band: "match",
            fullName: "River Bista",
            review: reviewRow(row.resultId, { profile: loaded() }),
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
      run: { ...run, kind: "checklist" },
      status: "ready",
    };
    const cards: ChatComponentCards = {
      data: { [run.id]: data },
      env: {
        actor: { displayName: "Synthetic Operator", memberId: "member-id" },
        locked: false,
        roleId,
        threadId,
      },
    };

    it("draws the cards the page read for the run it names", () => {
      renderWithIntl(
        <ChatComponent
          cards={cards}
          component={component}
          onSend={vi.fn()}
          sendDisabled={false}
          turnId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        />,
      );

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
      renderWithIntl(
        <ChatComponent
          cards={{ ...cards, data: {} }}
          component={component}
          onSend={vi.fn()}
          sendDisabled={false}
        />,
      );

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

  it("places every kind the contract can store", () => {
    // Each stored kind has a case above: rendering all of them must not throw
    // and must never render nothing, so no component can disappear silently.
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
    for (const kind of sourcingChatComponentKinds) {
      const { container, unmount } = renderComponent(samples[kind]);
      expect(container).not.toBeEmptyDOMElement();
      unmount();
    }
  });
});
