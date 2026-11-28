import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { resultListSample } from "@/features/v2/sample-data/chat/result-list";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { ResultListPart } from "./result-list-part";

const copy = englishMessages.V2.Chat.parts.resultList;

describe("ResultListPart", () => {
  it("shows the title and sends the ask prompt", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <ResultListPart data={resultListSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", {
        name: "Tracked companies with new signals",
      }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.ask }));

    expect(calls.sendPrompt).toEqual(["What are the signals at Ledgerline?"]);
  });

  it("does nothing while a turn is in flight", () => {
    const { actions, calls } = recordingV2ChatPartActions({}, { busy: true });
    renderWithIntl(
      <ResultListPart data={resultListSample} actions={actions} />,
    );
    const button = screen.getByRole("button", { name: copy.ask });
    fireEvent.click(button);

    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(calls.sendPrompt).toEqual([]);
  });

  it("falls back to the label without a title", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ResultListPart
        data={{ items: resultListSample.items }}
        actions={actions}
      />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
  });
});
