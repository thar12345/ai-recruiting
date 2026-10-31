import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SourcingChatTurnComponent } from "@provena/application";
import { sourcingChatComponentKinds } from "@provena/contracts";

import { renderWithIntl } from "@/test/render-with-intl";

import { ChatComponent } from "./chat-component";

const runId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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
      "candidate_cards",
      { kind: "candidate_cards", runId, strategyVersionId: runId },
      "Candidate cards aren't shown here yet.",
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
