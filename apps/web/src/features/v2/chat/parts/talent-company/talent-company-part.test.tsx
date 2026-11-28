import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { talentCompanySample } from "@/features/v2/sample-data/chat/talent-company";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { TalentCompanyPart } from "./talent-company-part";

const copy = englishMessages.V2.Chat.parts.talentCompany;

describe("TalentCompanyPart", () => {
  it("shows the openness and each signal with its strength", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <TalentCompanyPart data={talentCompanySample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Ledgerline" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: copy.signals }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.strength.high)).toBeInTheDocument();
    expect(screen.getByText("Source: Funding data")).toBeInTheDocument();
  });

  it("says so when there are no signals", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <TalentCompanyPart
        data={{ ...talentCompanySample, signals: [] }}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.noSignals)).toBeInTheDocument();
  });
});
