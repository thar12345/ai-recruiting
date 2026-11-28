import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { V2ShellProvider } from "@/features/v2/shell/v2-shell-provider";
import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import { CompaniesScreen } from "./companies-screen";
import { CompanyLogo } from "./company-logo";

const { Companies: companies } = englishMessages.V2;
const product = englishMessages.Product.Companies;

function renderScreen(state: "default" | "empty" | "unavailable" = "default") {
  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <CompaniesScreen state={state} />
    </V2ShellProvider>,
  );
}

function cardNamed(name: string) {
  return screen.getByRole("article", { name });
}

describe("CompaniesScreen", () => {
  it("shows one h1 and a card for each sample company", () => {
    renderScreen();

    expect(
      screen.getByRole("heading", { level: 1, name: companies.title }),
    ).toBeVisible();
    const list = screen.getByRole("list", { name: companies.grid.label });
    expect(within(list).getAllByRole("article")).toHaveLength(4);
    for (const name of ["String", "Northwind", "Lumen", "Harbor"]) {
      expect(
        within(cardNamed(name)).getByRole("heading", { level: 2, name }),
      ).toBeVisible();
    }
  });

  it("writes out each active card's roles, connector, Brain, Slack and size", () => {
    renderScreen();

    const string = within(cardNamed("String"));
    expect(string.getByText("2 active roles")).toBeVisible();
    expect(string.getByText("string.example")).toBeVisible();
    expect(string.getByText("Claude · connected")).toBeVisible();
    expect(string.getByText("Version 4 · updated 2 days ago")).toBeVisible();
    expect(string.getByText("#provena-string")).toBeVisible();
    expect(string.getByText("42 people · Seed round")).toBeVisible();

    expect(
      within(cardNamed("Northwind")).getByText("1 active role"),
    ).toBeVisible();
    expect(
      within(cardNamed("Northwind")).getByText("ChatGPT · connected"),
    ).toBeVisible();
    expect(
      within(cardNamed("Northwind")).getByText("Version 2 · updated today"),
    ).toBeVisible();
    expect(
      within(cardNamed("Lumen")).getByText("Claude · access removed"),
    ).toBeVisible();
    expect(
      within(cardNamed("Lumen")).queryByText("Claude · connected"),
    ).not.toBeInTheDocument();
    expect(
      within(cardNamed("Lumen")).getByText("Version 6 · updated last week"),
    ).toBeVisible();
    expect(
      within(cardNamed("Lumen")).getByText("75 people · Series A"),
    ).toBeVisible();
  });

  it("draws Harbor as a dashed card that is still being set up", () => {
    renderScreen();

    const article = cardNamed("Harbor");
    const harbor = within(article);
    expect(harbor.getByText("Setting up")).toBeVisible();
    expect(harbor.getByText("Not connected")).toBeVisible();
    expect(article).toHaveTextContent("Not connected invite sent");
    expect(harbor.getByText("Waiting for context")).toBeVisible();
    expect(harbor.getByText("Not set up")).toBeVisible();
    expect(harbor.getByText("Not known")).toBeVisible();
    expect(article.firstElementChild).toHaveClass("border-dashed");
  });

  it("links each company name to its Sourcing screen and says so", () => {
    renderScreen();

    const link = within(cardNamed("String")).getByRole("link", {
      name: "String",
    });
    expect(link).toHaveAttribute("href", "/v2/sourcing?company=string");
    expect(link).toHaveAccessibleDescription(companies.card.opensSourcing);
    expect(
      within(cardNamed("Harbor")).getByRole("link", { name: "Harbor" }),
    ).toHaveAttribute("href", "/v2/sourcing?company=harbor");
  });

  it("filters by name or domain, ignoring case", () => {
    renderScreen();
    const search = screen.getByRole("searchbox", {
      name: companies.search.label,
    });

    fireEvent.change(search, { target: { value: "NORTH" } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(cardNamed("Northwind")).toBeVisible();

    fireEvent.change(search, { target: { value: "lumen.example" } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(cardNamed("Lumen")).toBeVisible();
  });

  it("says when nothing matches the search", () => {
    renderScreen();

    fireEvent.change(
      screen.getByRole("searchbox", { name: companies.search.label }),
      { target: { value: "zzz" } },
    );

    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByText(companies.search.noResults.title)).toBeVisible();
    expect(
      screen.getByText(companies.search.noResults.description),
    ).toBeVisible();
  });

  it("shows the empty state, without search, for ?state=empty", () => {
    renderScreen("empty");

    expect(screen.getByText(product.empty.title)).toBeVisible();
    expect(screen.getByText(product.empty.description)).toBeVisible();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(
      screen.getByRole("button", { name: product.create.trigger }),
    ).toBeEnabled();
  });

  it("shows the unavailable state, without search, for ?state=unavailable", () => {
    renderScreen("unavailable");

    expect(screen.getByText(product.unavailable.title)).toBeVisible();
    expect(screen.getByText(product.unavailable.description)).toBeVisible();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
    expect(
      screen.getByRole("button", { name: product.create.trigger }),
    ).toBeEnabled();
  });
});

describe("CompanyLogo", () => {
  it("draws the initial when the company has no logo", () => {
    const { container } = renderWithIntl(
      <CompanyLogo logoSrc={null} name="northwind" tone="active" />,
    );

    expect(container).toHaveTextContent("N");
    expect(container.querySelector("img")).toBeNull();
  });

  it("draws the logo, with no text of its own, when there is one", () => {
    const { container } = renderWithIntl(
      <CompanyLogo
        logoSrc="/brand/provena-logo-black.svg"
        name="Northwind"
        tone="active"
      />,
    );

    const image = container.querySelector("img");
    expect(image).toHaveAttribute("src", "/brand/provena-logo-black.svg");
    expect(image).toHaveAttribute("alt", "");
    expect(container).not.toHaveTextContent("N");
  });

  it("falls back to the initial when the logo fails to load", () => {
    const { container } = renderWithIntl(
      <CompanyLogo logoSrc="/missing.svg" name="Northwind" tone="settingUp" />,
    );

    const image = container.querySelector("img");
    expect(image).not.toBeNull();
    if (image !== null) fireEvent.error(image);

    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent("N");
  });
});
