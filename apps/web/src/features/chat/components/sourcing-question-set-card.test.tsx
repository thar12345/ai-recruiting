import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ saveCard: vi.fn() }));
vi.mock("@/features/chat/sourcing-brief-actions", () => ({
  saveSourcingBriefAnswerAction: vi.fn(),
  saveSourcingBriefCardAnswersAction: mocks.saveCard,
}));

import {
  emptySourcingBrief,
  sourcingBriefPendingQuestionSchema,
  sourcingBriefSeniorityAnswerSchema,
  type SourcingBrief,
} from "@provena/contracts";

import {
  chatFixtureIds as ids,
  okCall,
  sourcingQuestionCardFixture,
  sourcingQuestionCardToolCallId,
} from "@/features/chat/chat-fixtures";
import {
  SourcingBriefPreviewProvider,
  SourcingBriefProvider,
  type SourcingBriefContextValue,
} from "@/features/chat/sourcing-brief-context";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingQuestionCard } from "./sourcing-question-card";

const companiesText = "Which companies should I look at?";
const typeText = "What kind of companies?";
const seniorityText = "How many years of experience?";

function cardModel() {
  const { view } = toToolCallView(
    okCall("sourcing_question", sourcingQuestionCardFixture),
  );
  if (
    view.state !== "ready" ||
    !("form" in view.model) ||
    view.model.form !== "card"
  ) {
    throw new Error("expected a ready card");
  }
  return view.model;
}

/** The brief waiting on the fixture's card: its questions as the brief stores them. */
function pendingCard() {
  return sourcingBriefPendingQuestionSchema.parse({
    kind: "card",
    questions: sourcingQuestionCardFixture.questions.map((question) =>
      Object.fromEntries(
        Object.entries(question).filter(([key]) => key !== "required"),
      ),
    ),
    toolCallId: sourcingQuestionCardToolCallId,
    turnId: "00000000-0000-4000-8000-000000000e95",
  });
}

function briefWith(
  items: Partial<SourcingBrief["items"]>,
  pending: boolean,
): SourcingBrief {
  const empty = emptySourcingBrief(null);
  return {
    ...empty,
    items: { ...empty.items, ...items },
    pendingQuestion: pending ? pendingCard() : null,
  };
}

function context(
  brief: SourcingBrief,
  overrides: Partial<SourcingBriefContextValue> = {},
): SourcingBriefContextValue {
  return {
    brief,
    canAnswer: true,
    conversationId: "00000000-0000-4000-8000-000000000e93",
    roleId: ids.roleA1,
    versionNumber: 2,
    ...overrides,
  };
}

const waiting = () => context(briefWith({}, true));

function renderCard(
  value: SourcingBriefContextValue | null,
  props: Readonly<{
    onSend?: (message: string) => void;
    sendDisabled?: boolean;
  }> = {},
) {
  const wrap = (children: ReactNode) => (
    <SourcingBriefProvider value={value}>{children}</SourcingBriefProvider>
  );
  return renderWithIntl(
    wrap(
      <SourcingQuestionCard
        model={cardModel()}
        onSend={props.onSend ?? vi.fn()}
        sendDisabled={props.sendDisabled ?? false}
      />,
    ),
  );
}

function posted(call = 0) {
  const form = mocks.saveCard.mock.calls[call]?.[0] as FormData;
  return {
    fields: Object.fromEntries(
      [...form.entries()].filter(([name]) => name !== "answers"),
    ),
    payload: JSON.parse(String(form.get("answers"))) as {
      answers: Record<string, unknown>[];
      toolCallId: string;
    },
  };
}

/**
 * An option's button by its label. A recommended one also names its badge; the
 * two texts are separate inline elements, so no space joins them in this DOM.
 */
const option = (label: string) =>
  screen.getByRole("button", {
    name: new RegExp(
      `^${label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:\\s*Recommended)?$`,
      "u",
    ),
  });
const flag = (kind: "Not sure about" | "Skip", question: string) =>
  screen.getByRole("button", { name: `${kind} ${question}` });

beforeEach(() => {
  mocks.saveCard.mockReset();
  mocks.saveCard.mockResolvedValue({ status: "saved", versionNumber: 3 });
});

describe("SourcingQuestionSetCard while the brief waits on it", () => {
  it("shows the three questions with the recommended answers already pressed and labelled", () => {
    renderCard(waiting());

    expect(
      screen.getByRole("heading", {
        name: "A few questions to sharpen the search",
      }),
    ).toBeVisible();
    expect(screen.getByText("Optional")).toBeVisible();
    expect(
      screen.getByText(
        "Recommended answers are already selected. Change any, skip, or send as is.",
      ),
    ).toBeVisible();
    expect(screen.getByText(`1. ${companiesText}`)).toBeVisible();
    expect(screen.getByText(`2. ${typeText}`)).toBeVisible();
    expect(screen.getByText(`3. ${seniorityText}`)).toBeVisible();

    expect(
      screen.getByText("Recommended from the Company Brain's competitors"),
    ).toBeVisible();
    expect(
      screen.getByText("Recommended from the Role Brain's target background"),
    ).toBeVisible();
    expect(
      screen.getByText("Recommended from the job description"),
    ).toBeVisible();

    for (const name of [
      "Stripe",
      "Plaid",
      "Ramp",
      "Fintech, Series B+",
      "5-8 years",
    ]) {
      expect(option(name)).toHaveAttribute("aria-pressed", "true");
    }
    for (const name of [
      "Brex",
      "Adyen",
      "High-growth startups that raised $100M+",
      "Any",
      "3-5 years",
      "8+ years",
    ]) {
      expect(option(name)).toHaveAttribute("aria-pressed", "false");
    }
    expect(screen.getAllByText("Recommended")).toHaveLength(5);
    expect(screen.getByText("3 of 3 answered")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send answers" })).toBeEnabled();
  });

  it("sends the card unchanged: every recommended answer in one save, then one short message", async () => {
    const onSend = vi.fn();
    renderCard(waiting(), { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("I answered your questions."),
    );
    expect(mocks.saveCard).toHaveBeenCalledTimes(1);
    expect(posted()).toEqual({
      fields: {
        conversationId: "00000000-0000-4000-8000-000000000e93",
        expectedVersion: "2",
        roleId: ids.roleA1,
      },
      payload: {
        answers: [
          { itemKey: "target_companies", mode: "recommended" },
          { itemKey: "company_type", mode: "recommended" },
          { itemKey: "seniority", mode: "recommended" },
        ],
        toolCallId: sourcingQuestionCardToolCallId,
      },
    });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("collapses to Your answers, says Saved, lists the answers and moves focus to the heading", async () => {
    renderCard(waiting());
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    const heading = await screen.findByRole("heading", {
      name: "Your answers",
    });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText("Saved")).toBeVisible();
    const list = screen.getByRole("list");
    expect(within(list).getByText(companiesText)).toBeVisible();
    expect(within(list).getByText("Stripe, Plaid, and Ramp")).toBeVisible();
    expect(within(list).getByText("Fintech, Series B+")).toBeVisible();
    expect(within(list).getByText("5-8 years")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Edit your answers" }),
    ).toBeVisible();
  });

  it("saves a changed choice by option and changed companies by id with the question's quantifier", async () => {
    renderCard(waiting());

    fireEvent.click(option("8+ years"));
    expect(option("5-8 years")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(option("Ramp"));
    fireEvent.click(option("Brex"));
    expect(screen.getByText("3 of 3 answered")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() => expect(mocks.saveCard).toHaveBeenCalled());
    expect(posted().payload.answers).toEqual([
      {
        itemKey: "target_companies",
        mode: "companies",
        providerCompanyIds: ["stripe-com", "plaid-com", "brex-com"],
        quantifier: "any",
      },
      { itemKey: "company_type", mode: "recommended" },
      { itemKey: "seniority", mode: "option", optionIndex: 2 },
    ]);
    expect(await screen.findByText("Stripe, Plaid, and Brex")).toBeVisible();
    expect(screen.getByText("8+ years")).toBeVisible();
  });

  it("skips and marks not sure on any question, clearing its picks and the count", async () => {
    const onSend = vi.fn();
    renderCard(waiting(), { onSend });

    fireEvent.click(flag("Skip", companiesText));
    expect(flag("Skip", companiesText)).toHaveAttribute("aria-pressed", "true");
    expect(option("Stripe")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("2 of 3 answered")).toBeVisible();

    fireEvent.click(flag("Not sure about", seniorityText));
    expect(flag("Not sure about", seniorityText)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("1 of 3 answered")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(posted().payload.answers).toEqual([
      { itemKey: "target_companies", mode: "skip" },
      { itemKey: "company_type", mode: "recommended" },
      { itemKey: "seniority", mode: "unknown" },
    ]);
    expect(await screen.findByText("Skipped")).toBeVisible();
    expect(screen.getByText("Not sure")).toBeVisible();
  });

  it("clears a flag when an option is picked, and the flag again when it is pressed twice", () => {
    renderCard(waiting());

    fireEvent.click(flag("Skip", seniorityText));
    expect(screen.getByText("2 of 3 answered")).toBeVisible();
    fireEvent.click(option("3-5 years"));
    expect(flag("Skip", seniorityText)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(option("3-5 years")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("3 of 3 answered")).toBeVisible();

    fireEvent.click(flag("Not sure about", seniorityText));
    fireEvent.click(flag("Not sure about", seniorityText));
    expect(flag("Not sure about", seniorityText)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("keeps a choice pressed when the pressed option is clicked again, so it is never sent as a skip", async () => {
    renderCard(waiting());

    fireEvent.click(option("5-8 years"));
    expect(option("5-8 years")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("3 of 3 answered")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() => expect(mocks.saveCard).toHaveBeenCalled());
    expect(posted().payload.answers[2]).toEqual({
      itemKey: "seniority",
      mode: "recommended",
    });
  });

  it("moves between the options of a question with the arrow keys, and every control is a native button", async () => {
    renderCard(waiting());

    const skip = flag("Skip", seniorityText);
    const notSure = flag("Not sure about", seniorityText);
    expect(skip.tagName).toBe("BUTTON");
    expect(notSure.tagName).toBe("BUTTON");
    skip.focus();
    fireEvent.keyDown(skip, { key: "ArrowRight" });
    await waitFor(() => expect(notSure).toHaveFocus());
    fireEvent.keyDown(notSure, { key: "ArrowLeft" });
    await waitFor(() => expect(skip).toHaveFocus());
  });

  it("sends the optional note to the agent in the message, after the save, and sends with Ctrl+Enter", async () => {
    const onSend = vi.fn();
    renderCard(waiting(), { onSend });

    expect(screen.queryByLabelText("Note for the agent")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    const note = screen.getByLabelText("Note for the agent");
    fireEvent.change(note, { target: { value: "Prefer Series B." } });
    fireEvent.keyDown(note, { ctrlKey: true, key: "Enter" });

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith(
        "I answered your questions. Prefer Series B.",
      ),
    );
    expect(posted().payload.answers).toHaveLength(3);
  });

  it.each([
    [
      "conflict",
      "The brief changed while this question was open. Reload the chat and answer again.",
    ],
    ["turn_running", "A reply is still running. Answer when it has finished."],
    [
      "invalid",
      "That answer could not be saved. Try again, or answer in your own words.",
    ],
    ["not_found", "This brief is no longer available to answer here."],
    [
      "role_brain_not_ready",
      "Approve the Role's current Role Brain on its Overview before answering.",
    ],
    [
      "unavailable",
      "That answer could not be saved right now. Try again in a moment.",
    ],
  ] as const)(
    "says why a %s save failed, keeps the card open and posts nothing",
    async (code, copy) => {
      mocks.saveCard.mockResolvedValue({ code, status: "error" });
      const onSend = vi.fn();
      renderCard(waiting(), { onSend });

      fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

      expect((await screen.findByRole("alert")).textContent).toBe(copy);
      expect(onSend).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Send answers" }),
        ).toBeEnabled(),
      );
      expect(option("Stripe")).toHaveAttribute("aria-pressed", "true");
    },
  );

  it("disables every control while a reply is running and says to wait", () => {
    renderCard(waiting(), { sendDisabled: true });

    expect(screen.getByRole("button", { name: "Send answers" })).toBeDisabled();
    expect(option("Stripe")).toBeDisabled();
    expect(flag("Skip", companiesText)).toBeDisabled();
    expect(
      screen.getByText("Wait for the reply to finish before answering."),
    ).toBeVisible();
  });
});

describe("SourcingQuestionSetCard once the answers are saved", () => {
  const seniorityOption = sourcingBriefSeniorityAnswerSchema.parse(
    sourcingQuestionCardFixture.questions[2]?.options[1] &&
      "answer" in sourcingQuestionCardFixture.questions[2].options[1]
      ? sourcingQuestionCardFixture.questions[2].options[1].answer
      : null,
  );
  const saved = context(
    briefWith(
      {
        company_type: {
          answer: null,
          citations: [],
          skipReason: "unknown",
          source: "member",
          status: "skipped",
        },
        seniority: {
          answer: seniorityOption,
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
        target_companies: {
          answer: {
            any: false,
            companies: [
              { name: "Ramp", providerCompanyId: "ramp-com" },
              { name: "Mercury", providerCompanyId: "mercury-com" },
            ],
            description: null,
            quantifier: "any",
          },
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
      },
      false,
    ),
  );

  it("rebuilds the summary from the brief after a reload", () => {
    renderCard(saved);

    expect(screen.getByRole("heading", { name: "Your answers" })).toBeVisible();
    expect(screen.getByText("Ramp and Mercury")).toBeVisible();
    expect(screen.getByText("Not sure")).toBeVisible();
    expect(screen.getByText("5-8 years")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
  });

  it("says No answer for an item still open and Skipped for a no-preference skip", () => {
    renderCard(
      context(
        briefWith(
          {
            seniority: {
              answer: null,
              citations: [],
              skipReason: "no_preference",
              source: "member",
              status: "skipped",
            },
          },
          false,
        ),
      ),
    );

    expect(screen.getByText("Skipped")).toBeVisible();
    expect(screen.getAllByText("No answer")).toHaveLength(2);
  });

  it("opens an edit on what the brief holds, with companies it did not offer as pressed chips", () => {
    renderCard(saved);

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));

    expect(option("Ramp")).toHaveAttribute("aria-pressed", "true");
    expect(option("Stripe")).toHaveAttribute("aria-pressed", "false");
    expect(option("Mercury")).toHaveAttribute("aria-pressed", "true");
    expect(flag("Not sure about", typeText)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(option("5-8 years")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("2 of 3 answered")).toBeVisible();
    expect(option("Stripe")).toHaveFocus();
  });

  it("cancels an edit with Escape and returns focus to Edit", async () => {
    renderCard(saved);

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));
    fireEvent.keyDown(option("Ramp"), { key: "Escape" });

    expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit your answers" }),
      ).toHaveFocus(),
    );
  });

  it("saves only what an edit changed by code, and tells the agent a changed choice in words", async () => {
    const onSend = vi.fn();
    renderCard(saved, { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));
    fireEvent.click(option("High-growth startups that raised $100M+"));
    fireEvent.click(flag("Skip", seniorityText));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith(
        `I changed my answers: ${typeText} to High-growth startups that raised $100M+.`,
      ),
    );
    expect(posted().payload).toEqual({
      answers: [{ itemKey: "seniority", mode: "skip" }],
      toolCallId: sourcingQuestionCardToolCallId,
    });
  });

  it("saves nothing when only a choice changed, and just tells the agent", async () => {
    const onSend = vi.fn();
    renderCard(saved, { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));
    fireEvent.click(flag("Not sure about", typeText));
    fireEvent.click(option("Any"));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith(
        `I changed my answers: ${typeText} to Any.`,
      ),
    );
    expect(mocks.saveCard).not.toHaveBeenCalled();

    // Nothing was stored, so the summary still reads the stored brief and does
    // not show the choice that was only sent to the agent.
    const heading = await screen.findByRole("heading", {
      name: "Your answers",
    });
    const list = within(
      heading.closest("[data-slot='card']") as HTMLElement,
    ).getByRole("list");
    expect(within(list).getByText("Not sure")).toBeVisible();
    expect(within(list).queryByText("Any")).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit your answers" }),
      ).toHaveFocus(),
    );
  });

  it("posts only the note, not a change, when an edit changed nothing but added a note", async () => {
    const onSend = vi.fn();
    renderCard(saved, { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    fireEvent.change(screen.getByLabelText("Note for the agent"), {
      target: { value: "Prefer remote teams." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith(
        "A note about my answers: Prefer remote teams.",
      ),
    );
    expect(mocks.saveCard).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Your answers" })).toBeVisible();
  });

  it("keeps an extra company in the list: it can be unpressed and pressed again with focus kept", () => {
    renderCard(saved);

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));
    const mercury = option("Mercury");
    mercury.focus();
    fireEvent.click(mercury);
    expect(mercury).toBeInTheDocument();
    expect(mercury).toHaveFocus();
    expect(mercury).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(mercury);
    expect(mercury).toHaveAttribute("aria-pressed", "true");
    expect(mercury).toHaveFocus();
  });

  it("does not turn Skip taken off again, or every chip unpressed, into a skip of saved companies", () => {
    const onSend = vi.fn();
    renderCard(saved, { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));
    fireEvent.click(flag("Skip", companiesText));
    fireEvent.click(flag("Skip", companiesText));
    expect(option("Mercury")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    expect(onSend).not.toHaveBeenCalled();
    expect(mocks.saveCard).not.toHaveBeenCalled();
    expect(screen.getByText("Ramp and Mercury")).toBeVisible();
  });

  it("closes an edit that changed nothing without saving or posting", () => {
    const onSend = vi.fn();
    renderCard(saved, { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    expect(onSend).not.toHaveBeenCalled();
    expect(mocks.saveCard).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Your answers" })).toBeVisible();
  });

  it("saves changed companies in an edit as ids, extra companies kept", async () => {
    const onSend = vi.fn();
    renderCard(saved, { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Edit your answers" }));
    fireEvent.click(option("Brex"));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("I changed my answers."),
    );
    expect(posted().payload.answers).toEqual([
      {
        itemKey: "target_companies",
        mode: "companies",
        providerCompanyIds: ["ramp-com", "brex-com", "mercury-com"],
        quantifier: "any",
      },
    ]);
  });

  it("can be edited again straight after it was sent, from what was sent", async () => {
    const onSend = vi.fn();
    renderCard(waiting(), { onSend });
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    const edit = await screen.findByRole("button", {
      name: "Edit your answers",
    });
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);

    expect(option("Stripe")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(flag("Skip", seniorityText));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    expect(onSend).toHaveBeenLastCalledWith("I changed my answers.");
    expect(posted(1).payload.answers).toEqual([
      { itemKey: "seniority", mode: "skip" },
    ]);
  });

  it("says a card the brief no longer waits on was not answered here, and offers no form", () => {
    renderCard(context(briefWith({}, false)));

    expect(screen.getByText("Not answered in this chat")).toBeVisible();
    expect(screen.getByText(`1. ${companiesText}`)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is read only for a Member who does not own the chat", () => {
    renderCard(context(briefWith({}, true), { canAnswer: false }));

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("is read only with an Edit-less summary for a Member who does not own the chat", () => {
    renderCard({ ...saved, canAnswer: false });

    expect(screen.getByRole("heading", { name: "Your answers" })).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("SourcingQuestionSetCard outside a saved brief", () => {
  it("in the design-system preview is a live form that only posts the message", async () => {
    const onSend = vi.fn();
    renderWithIntl(
      <SourcingBriefPreviewProvider>
        <SourcingQuestionCard
          model={cardModel()}
          onSend={onSend}
          sendDisabled={false}
        />
      </SourcingBriefPreviewProvider>,
    );

    fireEvent.click(flag("Skip", seniorityText));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    expect(onSend).toHaveBeenCalledWith("I answered your questions.");
    expect(mocks.saveCard).not.toHaveBeenCalled();
    expect(await screen.findByText("Skipped")).toBeVisible();
  });

  it.each([
    ["no provider at all", "none"],
    ["a provider holding no brief", "null"],
  ] as const)("offers no way to answer with %s", (_name, how) => {
    const card = (
      <SourcingQuestionCard
        model={cardModel()}
        onSend={vi.fn()}
        sendDisabled={false}
      />
    );
    renderWithIntl(
      how === "none" ? (
        card
      ) : (
        <SourcingBriefProvider value={null}>{card}</SourcingBriefProvider>
      ),
    );

    expect(screen.getByText(`1. ${companiesText}`)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(mocks.saveCard).not.toHaveBeenCalled();
  });

  it("offers no way to answer for a Role other than the one the brief is for", () => {
    renderCard(
      context(briefWith({}, true), {
        roleId: "00000000-0000-4000-8000-000000000f99",
      }),
    );

    expect(screen.queryByRole("button")).toBeNull();
  });
});
