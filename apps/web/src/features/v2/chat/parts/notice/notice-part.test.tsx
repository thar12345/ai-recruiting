import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { noticeSample } from "@/features/v2/sample-data/chat/notice";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { NoticePart } from "./notice-part";

const copy = englishMessages.V2.Chat.parts.notice;

describe("NoticePart", () => {
  it("names the tone in words and links to the screen that fixes it", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(<NoticePart data={noticeSample} actions={actions} />);

    expect(
      screen.getByRole("heading", { name: "Sending is switched off" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.tone.unavailable)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open in Settings" }),
    ).toHaveAttribute("href", "/v2/settings?view=sending");
  });

  it("has no link without an action", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <NoticePart
        data={{ tone: "error", title: "Failed", text: "Nothing was changed." }}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.tone.error)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
