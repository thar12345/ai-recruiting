import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { candidateComparisonSample } from "@/features/v2/sample-data/chat/candidate-comparison";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { CandidateComparisonPart } from "./candidate-comparison-part";

const copy = englishMessages.V2.Chat.parts.candidateComparison;

describe("CandidateComparisonPart", () => {
  it("compares each candidate against each must-have in a table", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <CandidateComparisonPart
        data={candidateComparisonSample}
        actions={actions}
      />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Aiko Tanaka" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("rowheader", {
        name: "Open to a hybrid role in London",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(copy.status.met)).toHaveLength(3);
  });
});
