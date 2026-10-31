import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingChatTurnComponent } from "@provena/application";

import type { SourcingChatAnswerActionState } from "@/features/roles/sourcing-action-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { roleId } from "./component-test-fixtures";
import { QuestionOptions } from "./question-options";

const answerAction = vi.fn<
  (
    previous: SourcingChatAnswerActionState,
    formData: FormData,
  ) => Promise<SourcingChatAnswerActionState>
>(async () => ({ status: "sent" }));
const pollHold = vi.fn<(pending: boolean) => void>();

vi.mock("@/features/roles/sourcing-actions", () => ({
  answerSourcingChatQuestionsAction: (
    previous: SourcingChatAnswerActionState,
    formData: FormData,
  ) => answerAction(previous, formData),
}));

vi.mock("../sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => pollHold(pending),
}));

const threadId = "99999999-9999-4999-8999-999999999999";
const turnId = "33333333-3333-4333-8333-333333333333";

const component: Extract<
  SourcingChatTurnComponent,
  { kind: "question_options" }
> = {
  kind: "question_options",
  questions: [
    {
      allowFreeText: false,
      defaultOptionId: "one-to-three",
      id: "experience",
      options: [
        { id: "under-two", label: "Under 2 years" },
        { id: "one-to-three", label: "1 to 3 years" },
        { id: "three-to-five", label: "3 to 5 years" },
      ],
      prompt: "How much experience?",
    },
    {
      allowFreeText: true,
      defaultOptionId: null,
      id: "location",
      options: [
        { id: "nyc", label: "New York" },
        { id: "remote", label: "Remote" },
      ],
      prompt: "Where should they be?",
    },
  ],
};

function renderQuestions(sendDisabled = false) {
  return renderWithIntl(
    <QuestionOptions
      component={component}
      roleId={roleId}
      sendDisabled={sendDisabled}
      threadId={threadId}
      turnId={turnId}
    />,
  );
}

const freeText = () =>
  screen.getByRole("textbox", {
    name: "Your own answer to: Where should they be?",
  });

beforeEach(() => {
  answerAction.mockClear();
  answerAction.mockResolvedValue({ status: "sent" });
  pollHold.mockClear();
});

describe("QuestionOptions", () => {
  it("draws a radio group per question under its prompt, with the default chosen", () => {
    renderQuestions();

    const experience = screen.getByRole("group", {
      name: "How much experience?",
    });
    expect(within(experience).getAllByRole("radio")).toHaveLength(3);
    expect(
      within(experience).getByRole("radio", { name: "1 to 3 years" }),
    ).toBeChecked();
    const location = screen.getByRole("group", {
      name: "Where should they be?",
    });
    expect(within(location).getAllByRole("radio")).toHaveLength(2);
    // Only a question that allows it has a field for the Member's own words.
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(freeText()).toHaveAttribute("maxlength", "500");
  });

  it("sends nothing until every question has an answer", () => {
    renderQuestions();
    expect(screen.getByRole("button", { name: "Send answers" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Remote" }));
    expect(screen.getByRole("button", { name: "Send answers" })).toBeEnabled();
  });

  it("sends a chosen option and typed words together on Enter, as ids and words only", async () => {
    renderQuestions();

    fireEvent.click(screen.getByRole("radio", { name: "Under 2 years" }));
    fireEvent.change(freeText(), {
      target: { value: "  New York or willing to move " },
    });
    fireEvent.keyDown(freeText(), { key: "Enter" });

    await waitFor(() => expect(answerAction).toHaveBeenCalledOnce());
    const formData = answerAction.mock.calls[0]![1];
    expect(Array.from(formData.keys()).sort()).toEqual([
      "answers",
      "idempotencyKey",
      "questionTurnId",
      "roleId",
      "threadId",
    ]);
    expect(formData.get("questionTurnId")).toBe(turnId);
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("threadId")).toBe(threadId);
    expect(formData.get("idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/u);
    expect(JSON.parse(String(formData.get("answers")))).toEqual([
      { optionId: "under-two", questionId: "experience", text: null },
      {
        optionId: null,
        questionId: "location",
        text: "New York or willing to move",
      },
    ]);
  });

  it("clears the typed words when an option is chosen, and the option when words are typed", async () => {
    renderQuestions();

    fireEvent.change(freeText(), { target: { value: "Boston" } });
    expect(screen.getByRole("radio", { name: "New York" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "New York" }));
    expect(freeText()).toHaveValue("");
    expect(screen.getByRole("radio", { name: "New York" })).toBeChecked();

    fireEvent.change(freeText(), { target: { value: "Boston" } });
    expect(screen.getByRole("radio", { name: "New York" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    await waitFor(() => expect(answerAction).toHaveBeenCalledOnce());
    expect(
      JSON.parse(String(answerAction.mock.calls[0]![1].get("answers"))),
    ).toEqual([
      { optionId: "one-to-three", questionId: "experience", text: null },
      { optionId: null, questionId: "location", text: "Boston" },
    ]);
  });

  it("puts back the agent's default when typed words are cleared, and leaves no option when there is none", () => {
    renderQuestions();
    // The location question has no default: clearing leaves it unanswered.
    fireEvent.change(freeText(), { target: { value: "Boston" } });
    fireEvent.change(freeText(), { target: { value: "  " } });
    expect(screen.getByRole("radio", { name: "New York" })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "Remote" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Send answers" })).toBeDisabled();
  });

  it("restores a question's default option when the words typed over it are cleared", () => {
    renderWithIntl(
      <QuestionOptions
        component={{
          kind: "question_options",
          questions: [
            {
              allowFreeText: true,
              defaultOptionId: "a",
              id: "q",
              options: [
                { id: "a", label: "Option A" },
                { id: "b", label: "Option B" },
              ],
              prompt: "Which?",
            },
          ],
        }}
        roleId={roleId}
        sendDisabled={false}
        threadId={threadId}
        turnId={turnId}
      />,
    );
    const field = screen.getByRole("textbox", {
      name: "Your own answer to: Which?",
    });
    fireEvent.click(screen.getByRole("radio", { name: "Option B" }));
    fireEvent.change(field, { target: { value: "Neither" } });
    expect(screen.getByRole("radio", { name: "Option A" })).not.toBeChecked();
    fireEvent.change(field, { target: { value: "" } });
    expect(screen.getByRole("radio", { name: "Option A" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Send answers" })).toBeEnabled();
  });

  it("sends on Enter from a radio too, but not while an answer is missing", async () => {
    renderQuestions();
    const experience = screen.getByRole("radio", { name: "1 to 3 years" });
    fireEvent.keyDown(experience, { key: "Enter" });
    expect(answerAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("radio", { name: "Remote" }));
    fireEvent.keyDown(experience, { key: "Enter" });
    await waitFor(() => expect(answerAction).toHaveBeenCalledOnce());
  });

  it("holds the poll while the answers are sent", async () => {
    let finish: (state: SourcingChatAnswerActionState) => void = () =>
      undefined;
    answerAction.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderQuestions();
    fireEvent.click(screen.getByRole("radio", { name: "Remote" }));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(true));
    expect(screen.getByRole("button", { name: "Sending" })).toBeDisabled();
    finish({ status: "sent" });
    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(false));
  });

  it("says a bundle that was already answered or replaced is stale", async () => {
    answerAction.mockResolvedValue({
      code: "question-turn-stale",
      status: "error",
    });
    renderQuestions();
    fireEvent.click(screen.getByRole("radio", { name: "Remote" }));
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "These questions were already answered or replaced. Reload the chat to see the latest.",
    );
  });

  it("is closed while the composer is", () => {
    renderQuestions(true);
    expect(screen.getByRole("button", { name: "Send answers" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Remote" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});
