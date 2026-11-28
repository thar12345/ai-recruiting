import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { emailThreadSample } from "@/features/v2/sample-data/chat/email-thread";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { EmailThreadPart } from "./email-thread-part";

const copy = englishMessages.V2.Chat.parts.emailThread;

describe("EmailThreadPart", () => {
  it("shows the label and each message with its sender", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <EmailThreadPart data={emailThreadSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Priya Raman" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.labels.question)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText(/^Provena assistant, /u)).toBeInTheDocument();
    expect(screen.getByText(/^Candidate, /u)).toBeInTheDocument();
  });
});
