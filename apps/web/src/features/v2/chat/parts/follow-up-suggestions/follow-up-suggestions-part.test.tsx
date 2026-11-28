import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { followUpSuggestionsSample } from "@/features/v2/sample-data/chat/follow-up-suggestions";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { FollowUpSuggestionsPart } from "./follow-up-suggestions-part";

const copy = englishMessages.V2.Chat.parts.followUpSuggestions;

describe("FollowUpSuggestionsPart", () => {
  it("shows the Next label and sends the chosen prompt", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <FollowUpSuggestionsPart
        data={followUpSuggestionsSample}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.next)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: copy.label })).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "How is this role doing?" }),
    );

    expect(calls.sendPrompt).toEqual(["How is this role doing?"]);
  });
});
