import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { interviewSample } from "@/features/v2/sample-data/chat/interview";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { InterviewPart } from "./interview-part";

const copy = englishMessages.V2.Chat.parts.interview;

describe("InterviewPart", () => {
  it("shows whether the interview is booked", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(<InterviewPart data={interviewSample} actions={actions} />);

    expect(
      screen.getByRole("heading", { name: "Aiko Tanaka" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.waiting)).toBeInTheDocument();
    expect(screen.getByText(copy.description.waiting)).toBeInTheDocument();
  });
});
