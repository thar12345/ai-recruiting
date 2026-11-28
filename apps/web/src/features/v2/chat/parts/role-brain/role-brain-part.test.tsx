import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { roleBrainSample } from "@/features/v2/sample-data/chat/role-brain";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { RoleBrainPart } from "./role-brain-part";

const copy = englishMessages.V2.Chat.parts.roleBrain;

describe("RoleBrainPart", () => {
  it("shows each section with the source of each item", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(<RoleBrainPart data={roleBrainSample} actions={actions} />);

    expect(
      screen.getByRole("heading", { name: copy.label, level: 3 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Must-haves", level: 4 }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Source: Job description")).toHaveLength(2);
    expect(
      screen.getByText("Founding Engineer · String, version 3"),
    ).toBeInTheDocument();
  });
});
