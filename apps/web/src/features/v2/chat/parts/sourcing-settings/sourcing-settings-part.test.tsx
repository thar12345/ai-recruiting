import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  sourcingSettingsPausedSample,
  sourcingSettingsSample,
} from "@/features/v2/sample-data/chat/sourcing-settings";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { SourcingSettingsPart } from "./sourcing-settings-part";

const copy = englishMessages.V2.Chat.parts.sourcingSettings;

function row(label: string) {
  const term = screen.getByText(label, { selector: "dt" });
  const group = term.parentElement;

  if (group === null) throw new Error(`No row for ${label}`);

  return within(group);
}

describe("SourcingSettingsPart", () => {
  it("shows the role, the four rows and their values", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <SourcingSettingsPart data={sourcingSettingsSample} actions={actions} />,
    );

    expect(
      screen.getByRole("group", { name: "Founding Engineer · String" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Founding Engineer · String",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.label)).toBeInTheDocument();
    expect(row(copy.sourcing).getByText(copy.on)).toBeInTheDocument();
    expect(row(copy.approvals).getByText("10")).toBeInTheDocument();
    expect(row(copy.spendCap).getByText("$60")).toBeInTheDocument();
    expect(
      row(copy.nextCycle).getByText("When 80% of cycle 3 is reviewed"),
    ).toBeInTheDocument();
  });

  it("opens the pause proposal and asks each change by its own prompt", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <SourcingSettingsPart data={sourcingSettingsSample} actions={actions} />,
    );

    fireEvent.click(screen.getByRole("button", { name: copy.pauseLabel }));
    fireEvent.click(
      screen.getByRole("button", { name: copy.changeApprovalsLabel }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.changeSpendCapLabel }),
    );

    expect(calls.openConfirmation).toEqual([
      { proposalId: "sourcing-settings.pause-fe", override: undefined },
    ]);
    expect(calls.sendPrompt).toEqual([
      "Change approvals per cycle",
      "Change the weekly spend cap",
    ]);
  });

  it("starts every button name with its visible word", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <SourcingSettingsPart data={sourcingSettingsSample} actions={actions} />,
    );

    for (const button of screen.getAllByRole("button")) {
      expect(button.getAttribute("aria-label")).toMatch(
        new RegExp(`^${button.textContent ?? ""}\\b`, "u"),
      );
    }
  });

  it("does nothing while a turn is in flight, and stays focusable", () => {
    const { actions, calls } = recordingV2ChatPartActions({}, { busy: true });
    renderWithIntl(
      <SourcingSettingsPart data={sourcingSettingsSample} actions={actions} />,
    );

    const buttons = screen.getAllByRole("button");

    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).not.toBeDisabled();
      fireEvent.click(button);
    }

    expect(calls.sendPrompt).toEqual([]);
    expect(calls.openConfirmation).toEqual([]);
  });

  it("shows the paused state with its reason, Resume and no Change buttons", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <SourcingSettingsPart
        data={sourcingSettingsPausedSample}
        actions={actions}
      />,
    );

    expect(row(copy.sourcing).getByText(copy.paused)).toBeInTheDocument();
    expect(
      row(copy.sourcing).getByText("Approvals stayed low in cycle 2"),
    ).toBeInTheDocument();
    expect(
      row(copy.nextCycle).getByText(copy.nextCyclePaused),
    ).toBeInTheDocument();
    expect(row(copy.spendCap).getByText("$40")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: copy.pauseLabel }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(copy.changeAction)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: copy.resumeLabel }));

    expect(calls.openConfirmation).toEqual([
      { proposalId: "sourcing-settings.resume-pe", override: undefined },
    ]);
  });

  it("offers no Pause or Resume without a proposal", () => {
    const { actions } = recordingV2ChatPartActions();
    const { proposalId, ...data } = sourcingSettingsSample;

    expect(proposalId).toBeDefined();
    renderWithIntl(<SourcingSettingsPart data={data} actions={actions} />);

    expect(
      screen.queryByRole("button", { name: copy.pauseLabel }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });
});
