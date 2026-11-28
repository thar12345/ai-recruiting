import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { contactDetailsSample } from "@/features/v2/sample-data/chat/contact-details";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { ContactDetailsPart } from "./contact-details-part";

const copy = englishMessages.V2.Chat.parts.contactDetails;

describe("ContactDetailsPart", () => {
  it("shows each channel with its value and status", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ContactDetailsPart data={contactDetailsSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Priya Raman" }),
    ).toBeInTheDocument();
    expect(screen.getByText("priya.raman@example.com")).toBeInTheDocument();
    expect(screen.getAllByText(copy.status.verified)).toHaveLength(2);
  });

  it("hides every value for a person who must not be contacted", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ContactDetailsPart
        data={{ ...contactDetailsSample, doNotContact: true }}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.suppressed)).toBeInTheDocument();
    expect(
      screen.queryByText("priya.raman@example.com"),
    ).not.toBeInTheDocument();
  });
});
