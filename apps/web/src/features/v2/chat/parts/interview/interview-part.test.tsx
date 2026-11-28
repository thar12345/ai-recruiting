import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  interviewSample,
  interviewWaitingSample,
} from "@/features/v2/sample-data/chat/interview";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { InterviewPart } from "./interview-part";

const copy = englishMessages.V2.Chat.parts.interview;
const reminderLabel = { name: copy.sendReminder };

describe("InterviewPart", () => {
  it("shows a booked interview with its time zone and a safe booking link", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(<InterviewPart data={interviewSample} actions={actions} />);

    expect(
      screen.getByRole("heading", { name: "Lena Vogt" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.booked)).toBeInTheDocument();
    expect(screen.getByText("Head of Design · Lumen")).toBeInTheDocument();
    expect(
      screen.getByText(/Dec 2.*14:00.*14:45.*GMT\+1/u),
    ).toBeInTheDocument();
    expect(
      screen.getByText("With Mira Hale (VP Product) · booked through cal.com"),
    ).toBeInTheDocument();

    const link = screen.getByRole("link", {
      name: "Booking link for Lena Vogt, opens in a new tab",
    });

    expect(link).toHaveAttribute(
      "href",
      "https://cal.example/provena-sample/lena-vogt",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByRole("button", reminderLabel)).not.toBeInTheDocument();
  });

  it("shows the waiting interview with the date the link was sent", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <InterviewPart data={interviewWaitingSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Clara Jensen" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.waiting)).toBeInTheDocument();
    expect(screen.getByText("Booking link sent Nov 25")).toBeInTheDocument();
    expect(
      screen.getByText("Lumen approved her; she hasn't picked a time"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Booking link for Clara Jensen, opens in a new tab",
      }),
    ).toHaveAttribute(
      "href",
      "https://cal.example/provena-sample/clara-jensen",
    );
  });

  it("opens the reminder confirmation once and moves focus to the note", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <InterviewPart data={interviewWaitingSample} actions={actions} />,
    );
    const button = screen.getByRole("button", reminderLabel);

    fireEvent.click(button);
    fireEvent.click(button);

    expect(calls.openConfirmation).toEqual([
      { proposalId: "interview.remind-clara", override: undefined },
    ]);
    expect(screen.queryByRole("button", reminderLabel)).not.toBeInTheDocument();

    const note = screen.getByText(copy.reminderRequested);

    expect(note).toHaveFocus();
    expect(calls.sendPrompt).toEqual([]);
    expect(calls.showToast).toEqual([]);
  });

  it("keeps the reminder button focusable but inert while a turn is running", () => {
    const { actions, calls } = recordingV2ChatPartActions({}, { busy: true });
    renderWithIntl(
      <InterviewPart data={interviewWaitingSample} actions={actions} />,
    );
    const button = screen.getByRole("button", reminderLabel);

    fireEvent.click(button);

    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toBeDisabled();
    expect(calls.openConfirmation).toEqual([]);
    expect(screen.queryByText(copy.reminderRequested)).not.toBeInTheDocument();
  });
});
