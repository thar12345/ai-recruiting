import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { clarifyingQuestionSample } from "@/features/v2/sample-data/chat/clarifying-question";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { ClarifyingQuestionPart } from "./clarifying-question-part";

describe("ClarifyingQuestionPart", () => {
  it("asks the question and sends the chosen option's prompt", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <ClarifyingQuestionPart
        data={clarifyingQuestionSample}
        actions={actions}
      />,
    );

    expect(
      screen.getByRole("heading", { name: clarifyingQuestionSample.question }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Approval rate trend/u }),
    );

    expect(calls.sendPrompt).toEqual(["Show the approval rate trend"]);
  });
});
