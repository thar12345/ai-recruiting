import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  companyCardSample,
  companyCardSettingUpSample,
} from "@/features/v2/sample-data/chat/company-card";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { CompanyCardPart } from "./company-card-part";

const copy = englishMessages.V2.Chat.parts.companyCard;

describe("CompanyCardPart", () => {
  it("shows the facts and what the Company Brain holds, with sources", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <CompanyCardPart data={companyCardSample} actions={actions} />,
    );

    const card = screen.getByRole("article", { name: "String" });

    expect(
      within(card).getByRole("heading", { level: 3, name: "String" }),
    ).toBeInTheDocument();
    expect(within(card).getByText("string.example")).toBeInTheDocument();
    expect(within(card).getByText("2 roles")).toBeInTheDocument();
    expect(card).toHaveAttribute("data-state", "ready");
    for (const [label, value] of [
      [copy.facts.industry, "AI agents for operations teams"],
      [copy.facts.stage, "Seed · $6M · Jun 2026"],
      [copy.facts.headcount, "42"],
      [copy.facts.location, "London, hybrid 3 days"],
    ] as const) {
      expect(
        within(card).getByText(label).nextElementSibling,
      ).toHaveTextContent(value);
    }
    expect(
      within(card).getByRole("heading", { level: 4, name: copy.brain.heading }),
    ).toBeInTheDocument();

    const items = within(
      within(card).getByRole("list", { name: copy.brain.heading }),
    ).getAllByRole("listitem");

    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(
      "Pitch: Own a whole product area from day one",
    );
    expect(items[0]).toHaveTextContent("Source: Kickoff call, Sep 2");
    expect(items[1]).toHaveTextContent(
      "Benefits: EMI options, 30 days holiday",
    );
    expect(items[2]).toHaveTextContent("Process: 3 stages over 2 weeks");

    const link = within(card).getByRole("link", { name: copy.open });
    expect(link).toHaveAttribute("href", "/v2/companies?company=string");
    expect(link).toHaveAccessibleDescription("String");
    expect(calls.linkTo).toEqual([{ screen: "companies", company: "string" }]);
  });

  it("names an undated source by its document alone", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <CompanyCardPart data={companyCardSample} actions={actions} />,
    );

    const benefits = screen.getByText(/EMI options/u).closest("li");

    expect(benefits).toHaveTextContent("Source: Client deck");
    expect(benefits).not.toHaveTextContent("Client deck,");
  });

  it("says in words that the company is still being set up", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <CompanyCardPart data={companyCardSettingUpSample} actions={actions} />,
    );

    const card = screen.getByRole("article", { name: "Harbor" });

    expect(card).toHaveAttribute("data-state", "settingUp");
    expect(within(card).getByText("No roles yet")).toBeInTheDocument();
    expect(within(card).getByText(copy.brain.label)).toBeInTheDocument();
    expect(within(card).getByText(copy.brain.settingUp)).toBeInTheDocument();
    expect(
      within(card).queryByRole("heading", { name: copy.brain.heading }),
    ).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: copy.open })).toHaveAttribute(
      "href",
      "/v2/companies?company=harbor",
    );
  });

  it("leaves out the facts list when a ready card has no facts", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <CompanyCardPart
        data={{ ...companyCardSample, facts: [] }}
        actions={actions}
      />,
    );

    expect(container.querySelector("dl")).toBeNull();
    expect(
      screen.getByRole("heading", { name: copy.brain.heading }),
    ).toBeInTheDocument();
  });

  it("keeps two cards in one chat apart", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <>
        <CompanyCardPart data={companyCardSample} actions={actions} />
        <CompanyCardPart data={companyCardSample} actions={actions} />
      </>,
    );

    const ids = screen
      .getAllByRole("heading", { level: 3, name: "String" })
      .map((heading) => heading.id);

    expect(new Set(ids).size).toBe(2);
    expect(screen.getAllByRole("article", { name: "String" })).toHaveLength(2);
  });
});
