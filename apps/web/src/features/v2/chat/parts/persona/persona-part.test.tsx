import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { personaSample } from "@/features/v2/sample-data/chat/persona";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { PersonaPart } from "./persona-part";

const copy = englishMessages.V2.Chat.parts.persona;

describe("PersonaPart", () => {
  it("shows the fields and the proposed changes", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(<PersonaPart data={personaSample} actions={actions} />);

    expect(
      screen.getByRole("heading", { name: personaSample.name }),
    ).toBeInTheDocument();
    expect(screen.getByText("Payments and fintech")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: copy.changes, level: 4 }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Experience: 4 to 8 years to 3 to 8 years"),
    ).toBeInTheDocument();
  });

  it("omits the changes section when there are none", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <PersonaPart
        data={{ ...personaSample, changes: [] }}
        actions={actions}
      />,
    );

    expect(
      screen.queryByRole("heading", { name: copy.changes }),
    ).not.toBeInTheDocument();
  });
});
