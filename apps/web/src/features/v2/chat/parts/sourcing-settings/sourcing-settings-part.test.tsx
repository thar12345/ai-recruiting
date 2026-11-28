import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { sourcingSettingsSample } from "@/features/v2/sample-data/chat/sourcing-settings";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { SourcingSettingsPart } from "./sourcing-settings-part";

const copy = englishMessages.V2.Chat.parts.sourcingSettings;

describe("SourcingSettingsPart", () => {
  it("shows the settings and opens the proposed change", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <SourcingSettingsPart data={sourcingSettingsSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
    expect(screen.getByText("$150")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.review }));

    expect(calls.openConfirmation).toEqual([
      { proposalId: "sourcing-settings.raise-spend-cap", override: undefined },
    ]);
  });

  it("offers no change when no proposal is attached", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <SourcingSettingsPart
        data={{
          ...sourcingSettingsSample,
          enabled: false,
          proposalId: undefined,
        }}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.paused)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
