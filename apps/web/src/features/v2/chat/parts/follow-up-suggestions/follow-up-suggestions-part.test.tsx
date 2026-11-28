import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { v2ChatReply } from "@/features/v2/sample-data/chat/helpers";
import { followUpSuggestionsSample } from "@/features/v2/sample-data/chat/follow-up-suggestions";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatAssistantMessageView } from "../assistant-message";
import { recordingV2ChatPartActions } from "../recording-actions";
import { FollowUpSuggestionsPart } from "./follow-up-suggestions-part";

const copy = englishMessages.V2.Chat.parts.followUpSuggestions;
const prompts = followUpSuggestionsSample.prompts;

function renderRow(count: number, options: Readonly<{ busy?: boolean }> = {}) {
  const recorder = recordingV2ChatPartActions({}, options);

  renderWithIntl(
    <FollowUpSuggestionsPart
      data={{ prompts: prompts.slice(0, count) }}
      actions={recorder.actions}
    />,
  );

  return recorder;
}

describe("FollowUpSuggestionsPart", () => {
  it.each([3, 2, 1])("shows the Next label and %i chips in order", (count) => {
    renderRow(count);

    expect(screen.getByText(copy.next)).toBeInTheDocument();
    const list = screen.getByRole("list", { name: copy.label });

    expect(
      within(list)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(prompts.slice(0, count));
  });

  it("sends the exact prompt of the chip that was clicked", () => {
    const { calls } = renderRow(3);

    fireEvent.click(screen.getByRole("button", { name: prompts[1] ?? "" }));

    expect(calls.sendPrompt).toEqual([prompts[1]]);
  });

  it("keeps chips focusable and inert while an answer is being written", () => {
    const { calls } = renderRow(2, { busy: true });
    const chip = screen.getByRole("button", { name: prompts[0] ?? "" });

    chip.focus();
    fireEvent.click(chip);

    expect(chip).toHaveAttribute("aria-disabled", "true");
    expect(chip).not.toBeDisabled();
    expect(chip).toHaveFocus();
    expect(calls.sendPrompt).toEqual([]);
  });

  it("opens no confirmation and no link: a chip only asks a question", () => {
    const { calls } = renderRow(3);

    for (const button of screen.getAllByRole("button")) fireEvent.click(button);

    expect(calls.openConfirmation).toEqual([]);
    expect(calls.confirm).toEqual([]);
    expect(calls.linkTo).toEqual([]);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("follow-ups in an assistant message", () => {
  it("renders the row after Open in, inside its own slot", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <V2ChatAssistantMessageView
        actions={actions}
        message={v2ChatReply({
          text: "An answer.",
          openIn: [{ screen: "metrics" }],
          followUps: prompts,
        })}
      />,
    );
    const slot = container.querySelector(
      "[data-part-kind='follow-up-suggestions']",
    );
    const openIn = screen.getByText(englishMessages.V2.Chat.message.openIn);

    expect(slot).not.toBeNull();
    expect(
      Boolean(
        openIn.compareDocumentPosition(slot as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(within(slot as HTMLElement).getAllByRole("button")).toHaveLength(3);
  });

  it("renders no row when the message has no follow-ups", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <V2ChatAssistantMessageView
        actions={actions}
        message={v2ChatReply({ text: "An answer." })}
      />,
    );

    expect(
      container.querySelector("[data-part-kind='follow-up-suggestions']"),
    ).toBeNull();
    expect(screen.queryByText(copy.next)).not.toBeInTheDocument();
  });
});
