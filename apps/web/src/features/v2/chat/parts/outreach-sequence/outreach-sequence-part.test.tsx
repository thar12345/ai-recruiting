import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { outreachSequenceSample } from "@/features/v2/sample-data/chat/outreach-sequence";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { OutreachSequencePart } from "./outreach-sequence-part";

const copy = englishMessages.V2.Chat.parts.outreachSequence;

describe("OutreachSequencePart", () => {
  it("shows the approval status and each step with its delay", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <OutreachSequencePart data={outreachSequenceSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.awaitingApproval)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Step 1, sent first")).toBeInTheDocument();
    expect(screen.getByText("Step 2, 3 days later")).toBeInTheDocument();
  });
});
