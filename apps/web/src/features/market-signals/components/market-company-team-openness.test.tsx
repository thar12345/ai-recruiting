import { screen, within } from "@testing-library/react";
import { marketSignalFunctionKeys } from "@provena/domain";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { opennessCompanyOf, opennessOf } from "../market-signals-test-fixtures";
import type { MarketTeamOpennessState } from "../market-signals-state";
import { toMarketTeamOpennessView } from "../market-signals-view-model";
import { MarketCompanyTeamOpenness } from "./market-company-team-openness";

const copy = englishMessages.Product.MarketSignals;
const path = "/beta/market-signals/00000000-0000-4000-8000-000000000001";

function ready(
  team: Parameters<typeof opennessOf>[0],
  company?: Parameters<typeof opennessOf>[1],
): Extract<MarketTeamOpennessState, { status: "ready" }> {
  const view = toMarketTeamOpennessView(opennessOf(team, company));
  if (view === null) throw new Error("expected a view");
  return { status: "ready", view };
}

describe("MarketCompanyTeamOpenness", () => {
  it("has a titled section with a link for every team a signal can name, and no button or form", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={{ status: "not_chosen" }}
        path={path}
        team={null}
      />,
    );

    const section = screen
      .getByRole("heading", { level: 2, name: copy.teamOpenness.title })
      .closest("section")!;
    expect(section).toHaveAccessibleName(copy.teamOpenness.title);
    const group = within(section).getByRole("group", {
      name: copy.teamOpenness.teamLabel,
    });
    const links = within(group).getAllByRole("link");
    expect(links).toHaveLength(marketSignalFunctionKeys.length);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      marketSignalFunctionKeys.map((team) => `${path}?team=${team}`),
    );
    expect(within(section).queryByRole("button")).toBeNull();
    expect(section.querySelector("form")).toBeNull();
  });

  it("asks for a team when none is chosen, and marks no link current", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={{ status: "not_chosen" }}
        path={path}
        team={null}
      />,
    );

    expect(screen.getByText(copy.teamOpenness.choose)).toBeVisible();
    for (const link of screen.getAllByRole("link")) {
      expect(link).not.toHaveAttribute("aria-current");
    }
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks only the chosen team current", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={ready("sales")}
        path={path}
        team="sales"
      />,
    );

    const current = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "true");
    expect(current.map((link) => link.textContent)).toEqual([
      copy.functions.sales,
    ]);
  });

  it("draws the score for the role beside the company score and every reason that makes it up", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={ready("sales")}
        path={path}
        team="sales"
      />,
    );

    expect(screen.getByText("80 for a role in Sales")).toBeVisible();
    expect(screen.getByText("Company score 50")).toBeVisible();
    const list = screen.getByRole("list", {
      name: copy.teamOpenness.reasonsLabel,
    });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(
      within(items[1]!).getByText(
        "Sales headcount fell from 84 to 69 in 6 months",
      ),
    ).toBeVisible();
    expect(
      within(items[1]!).getByText(copy.teamOpenness.scopeTeam),
    ).toBeVisible();
    expect(within(items[1]!).getByText(copy.strengths.high)).toBeVisible();
    expect(within(items[1]!).getByText("Adds 30 to the score")).toBeVisible();
    expect(
      within(items[1]!).getByText(copy.teamOpenness.whileTrue),
    ).toBeVisible();
    expect(
      within(items[0]!).getByText(copy.teamOpenness.scopeCompany),
    ).toBeVisible();
    expect(within(items[0]!).getByText("Reported major layoffs")).toBeVisible();
    expect(within(items[0]!).getByText(/Counts until/u)).toBeVisible();
  });

  it("links a news reason to its page and names the publisher", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={ready("sales")}
        path={path}
        team="sales"
      />,
    );

    const link = screen.getByRole("link", {
      name: "Read on news.example.test (opens in a new tab)",
    });
    expect(link).toHaveAttribute("href", "https://news.example.test/story-301");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getAllByRole("link", { name: /Read on/u })).toHaveLength(1);
  });

  it("shows the kind of the signal when the stored figures give no sentence", () => {
    const company = opennessCompanyOf();
    if (company.state !== "current") throw new Error("expected current");
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={ready(
          "sales",
          opennessCompanyOf({
            signals: company.signals.map((signal) =>
              signal.kind === "function_shrinking"
                ? { ...signal, evidence: { teamNow: 3 } }
                : signal,
            ),
          }),
        )}
        path={path}
        team="sales"
      />,
    );

    const items = within(
      screen.getByRole("list", { name: copy.teamOpenness.reasonsLabel }),
    ).getAllByRole("listitem");
    expect(
      within(items[1]!).getByText(copy.kinds.function_shrinking),
    ).toBeVisible();
    expect(screen.queryByText(/headcount fell from 84/u)).toBeNull();
  });

  it("says no live signal counts for a team with none and a company with none", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={ready(
          "legal",
          opennessCompanyOf({ companyScore: 0, signals: [] }),
        )}
        path={path}
        team="legal"
      />,
    );

    expect(screen.getByText("0 for a role in Legal")).toBeVisible();
    expect(screen.getByText(copy.teamOpenness.noReasons)).toBeVisible();
    expect(
      screen.queryByRole("list", { name: copy.teamOpenness.reasonsLabel }),
    ).toBeNull();
  });

  it("draws no number for a stale company, only its day", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={ready("sales", {
          marketCompanyId: "00000000-0000-4000-8000-000000000001",
          scoredOn: "2026-11-20",
          state: "stale",
        })}
        path={path}
        team="sales"
      />,
    );

    expect(
      screen.getByText(
        "Not worked out since Nov 20, 2026, so there is no score.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/for a role in/u)).toBeNull();
    expect(
      screen.queryByRole("list", { name: copy.teamOpenness.reasonsLabel }),
    ).toBeNull();
  });

  it("draws no number for a company that was never scored", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={ready("sales", {
          marketCompanyId: "00000000-0000-4000-8000-000000000001",
          state: "unscored",
        })}
        path={path}
        team="sales"
      />,
    );

    expect(screen.getByText(copy.teamOpenness.unscored)).toBeVisible();
    expect(screen.queryByText(/for a role in/u)).toBeNull();
  });

  it("says a dormant company is dormant, not that it was never scored", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        dormant
        openness={ready("sales", {
          marketCompanyId: "00000000-0000-4000-8000-000000000001",
          state: "unscored",
        })}
        path={path}
        team="sales"
      />,
    );

    expect(screen.getByText(copy.teamOpenness.dormant)).toBeVisible();
    expect(screen.queryByText(copy.teamOpenness.unscored)).toBeNull();
    expect(screen.queryByText(/for a role in/u)).toBeNull();
  });

  it("says the read failed with an alert and keeps the team links", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={{ status: "unavailable" }}
        path={path}
        team="sales"
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.teamOpenness.unavailable,
    );
    expect(screen.getAllByRole("link")).toHaveLength(
      marketSignalFunctionKeys.length,
    );
    expect(screen.queryByText(copy.teamOpenness.choose)).toBeNull();
  });

  it("carries no meaning by colour alone: scope, strength and the counting day are words", () => {
    renderWithIntl(
      <MarketCompanyTeamOpenness
        openness={ready("sales")}
        path={path}
        team="sales"
      />,
    );

    const items = within(
      screen.getByRole("list", { name: copy.teamOpenness.reasonsLabel }),
    ).getAllByRole("listitem");
    for (const item of items) {
      expect(item.textContent).toMatch(/Whole company|This team/u);
      expect(item.textContent).toMatch(/strength/u);
      expect(item.textContent).toMatch(/Counts (until|while)/u);
    }
  });
});
