import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { companyCardSample } from "@/features/v2/sample-data/chat/company-card";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { CompanyCardPart } from "./company-card-part";

const copy = englishMessages.V2.Chat.parts.companyCard;

describe("CompanyCardPart", () => {
  it("lists what the Company Brain holds, with sources", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <CompanyCardPart data={companyCardSample} actions={actions} />,
    );

    expect(screen.getByRole("heading", { name: "String" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Source: Kickoff call")).toBeInTheDocument();
  });

  it("says the company is still being set up when it holds nothing", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <CompanyCardPart
        data={{ companyId: "harbor", brainItems: [] }}
        actions={actions}
      />,
    );

    expect(screen.getByRole("heading", { name: "Harbor" })).toBeInTheDocument();
    expect(screen.getByText(copy.settingUp)).toBeInTheDocument();
  });
});
