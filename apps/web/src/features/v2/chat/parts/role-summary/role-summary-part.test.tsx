import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { roleSummarySample } from "@/features/v2/sample-data/chat/role-summary";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { RoleSummaryPart } from "./role-summary-part";

const copy = englishMessages.V2.Chat.parts.roleSummary;

describe("RoleSummaryPart", () => {
  it("shows the role, its status and progress toward the target", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <RoleSummaryPart data={roleSummarySample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Founding Engineer · String" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.active)).toBeInTheDocument();
    expect(screen.getByText("6 of 10 approved this week")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: copy.progress }),
    ).toBeInTheDocument();
  });
});
