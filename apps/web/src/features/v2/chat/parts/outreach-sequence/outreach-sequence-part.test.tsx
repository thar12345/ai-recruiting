import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  outreachSequenceAwaitingSample,
  outreachSequenceSample,
} from "@/features/v2/sample-data/chat/outreach-sequence";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { OutreachSequencePart } from "./outreach-sequence-part";

const copy = englishMessages.V2.Chat.parts.outreachSequence;
const stepCopy = (step: number) =>
  copy.step.replace("{step, number}", `${step}`);

function stepButton(step: number) {
  return screen.getByRole("button", { name: stepCopy(step) });
}

describe("OutreachSequencePart", () => {
  it("shows an approved sequence on step 1 with the status in words", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <OutreachSequencePart data={outreachSequenceSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Founding Engineer · String · Version 2",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.label)).toBeInTheDocument();
    expect(screen.getByText(copy.status.approved)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: copy.steps })).toBeInTheDocument();
    expect(stepButton(1)).toHaveAttribute("aria-pressed", "true");
    expect(stepButton(2)).toHaveAttribute("aria-pressed", "false");
    expect(stepButton(3)).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(copy.sentFirst)).toBeInTheDocument();
    expect(screen.getByText("Founding engineer at String")).toBeInTheDocument();
  });

  it("writes placeholders as plain text", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <OutreachSequencePart data={outreachSequenceSample} actions={actions} />,
    );

    expect(screen.getByText("Hi {first_name},")).toBeInTheDocument();
    expect(screen.getByText("{personalised line}")).toBeInTheDocument();
  });

  it("moves to step 2 on click and says how long it waits", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <OutreachSequencePart data={outreachSequenceSample} actions={actions} />,
    );

    fireEvent.click(stepButton(2));

    expect(stepButton(2)).toHaveAttribute("aria-pressed", "true");
    expect(stepButton(1)).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByText("Sent 4 days after step 1 if there's no reply"),
    ).toBeInTheDocument();
    expect(screen.queryByText(copy.sentFirst)).not.toBeInTheDocument();
    expect(
      screen.getByText("Re: Founding engineer at String"),
    ).toBeInTheDocument();
  });

  it("makes each step a focusable button, so the keyboard operates it", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <OutreachSequencePart data={outreachSequenceSample} actions={actions} />,
    );

    for (const step of [1, 2, 3]) {
      const button = stepButton(step);

      expect(button.tagName).toBe("BUTTON");
      expect(button).toHaveAttribute("type", "button");
      button.focus();
      expect(button).toHaveFocus();
    }

    fireEvent.click(stepButton(3));

    expect(stepButton(3)).toHaveFocus();
    expect(
      screen.getByText("Sent 6 days after step 2 if there's no reply"),
    ).toBeInTheDocument();
  });

  it("shows an awaiting sequence as not yet approved", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <OutreachSequencePart
        data={outreachSequenceAwaitingSample}
        actions={actions}
      />,
    );

    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Senior Account Executive · Northwind · Version 1",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.awaitingApproval)).toBeInTheDocument();
    expect(screen.queryByText(copy.status.approved)).not.toBeInTheDocument();
  });

  it("shows the approved status once its proposal is confirmed", () => {
    const { actions } = recordingV2ChatPartActions({
      [outreachSequenceAwaitingSample.status === "awaitingApproval"
        ? outreachSequenceAwaitingSample.proposalId
        : ""]: { status: "done", summary: "Approved." },
    });
    renderWithIntl(
      <OutreachSequencePart
        data={outreachSequenceAwaitingSample}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.status.approved)).toBeInTheDocument();
    expect(
      screen.queryByText(copy.status.awaitingApproval),
    ).not.toBeInTheDocument();
  });

  it("calls no action itself: approval runs through the confirmation card", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <OutreachSequencePart
        data={outreachSequenceAwaitingSample}
        actions={actions}
      />,
    );

    fireEvent.click(stepButton(2));
    fireEvent.click(stepButton(3));

    expect(calls.sendPrompt).toEqual([]);
    expect(calls.openConfirmation).toEqual([]);
    expect(calls.confirm).toEqual([]);
    expect(calls.cancel).toEqual([]);
    expect(calls.showToast).toEqual([]);
  });
});
