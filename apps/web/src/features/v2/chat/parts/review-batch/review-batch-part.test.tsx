import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { reviewBatchSample } from "@/features/v2/sample-data/chat/review-batch";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { ReviewBatchPart } from "./review-batch-part";

const copy = englishMessages.V2.Chat.parts.reviewBatch;

describe("ReviewBatchPart", () => {
  it("lists each candidate with must-haves met and a verdict", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ReviewBatchPart data={reviewBatchSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getAllByText("4 of 4 must-haves met")).toHaveLength(2);
    expect(screen.getByText(copy.verdict.secondLook)).toBeInTheDocument();
  });

  it("says so when nobody is waiting", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ReviewBatchPart
        data={{ ...reviewBatchSample, candidates: [] }}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.empty)).toBeInTheDocument();
  });
});
