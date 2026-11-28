import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { clarifyingQuestionSample } from "@/features/v2/sample-data/chat/clarifying-question";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "../chat-part";
import { recordingV2ChatPartActions } from "../recording-actions";
import { ClarifyingQuestionPart } from "./clarifying-question-part";
import type { ClarifyingQuestionData } from "./schema";

const withoutSub: ClarifyingQuestionData = {
  question: "Which one?",
  options: [
    { label: "First", prompt: "Pick the first" },
    { label: "Second", sub: "The other one", prompt: "Pick the second" },
  ],
};

function renderQuestion(
  data: ClarifyingQuestionData,
  options: Readonly<{ busy?: boolean }> = {},
) {
  const recorded = recordingV2ChatPartActions({}, options);

  renderWithIntl(
    <ClarifyingQuestionPart data={data} actions={recorded.actions} />,
  );

  return recorded.calls;
}

function option(name: string) {
  return screen.getByRole("button", { name });
}

describe("ClarifyingQuestionPart", () => {
  it("asks the question and lists every option unpressed, with its sub-line as the description", () => {
    renderQuestion(clarifyingQuestionSample);

    expect(
      screen.getByRole("heading", { name: clarifyingQuestionSample.question }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: clarifyingQuestionSample.question }),
    ).toHaveAccessibleDescription("Choose one");

    for (const { label, sub } of clarifyingQuestionSample.options) {
      expect(option(label)).toHaveAttribute("aria-pressed", "false");
      expect(option(label)).not.toHaveAttribute("aria-disabled");
      expect(option(label)).toHaveAccessibleDescription(sub);
    }
  });

  it("gives an option without a sub-line no description", () => {
    renderQuestion(withoutSub);

    expect(option("First")).not.toHaveAccessibleDescription();
  });

  it("sends the chosen prompt once and marks the choice", () => {
    const calls = renderQuestion(clarifyingQuestionSample);

    fireEvent.click(option("Approval rate trend"));

    expect(calls.sendPrompt).toEqual(["Show the approval rate trend"]);
    expect(option("Approval rate trend")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(option("Pipeline")).toHaveAttribute("aria-pressed", "false");
    for (const { label } of clarifyingQuestionSample.options) {
      expect(option(label)).toHaveAttribute("aria-disabled", "true");
    }
  });

  it("ignores a second click on another option and a double click", () => {
    const calls = renderQuestion(clarifyingQuestionSample);

    fireEvent.click(option("Pipeline"));
    fireEvent.click(option("Pipeline"));
    fireEvent.click(option("Approval rate trend"));

    expect(calls.sendPrompt).toEqual(["Show the pipeline for this role"]);
    expect(option("Pipeline")).toHaveAttribute("aria-pressed", "true");
    expect(option("Approval rate trend")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("does nothing while a turn is in flight and stays focusable", () => {
    const calls = renderQuestion(clarifyingQuestionSample, { busy: true });

    option("Pipeline").focus();
    fireEvent.click(option("Pipeline"));

    expect(calls.sendPrompt).toEqual([]);
    expect(option("Pipeline")).toHaveFocus();
    expect(option("Pipeline")).toHaveAttribute("aria-disabled", "true");
    for (const { label } of clarifyingQuestionSample.options) {
      expect(option(label)).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("shows the unsupported card, and none of the payload, for a single option", () => {
    const { actions } = recordingV2ChatPartActions();

    renderWithIntl(
      <V2ChatPart
        part={{
          kind: "clarifying-question",
          data: {
            question: "Only one way?",
            options: [{ label: "Lonely option", prompt: "Pick it" }],
          },
        }}
        actions={actions}
      />,
    );

    expect(screen.queryByText("Only one way?")).toBeNull();
    expect(screen.queryByText("Lonely option")).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
  });
});
