import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import {
  sampleCompanyCards,
  type SampleCompanyCard,
} from "../../sample-data/companies";
import { CompanyCard } from "./company-card";

vi.mock("next/link", () => import("@/test/next-link-stub"));

const product = englishMessages.Product.Companies;

function cardFor(name: string): SampleCompanyCard {
  const card = sampleCompanyCards.find((candidate) => candidate.name === name);
  if (card === undefined) throw new Error(`No sample card ${name}`);

  return card;
}

function renderCard(
  name: string,
  options: {
    nameHref?: "/v2/clients?company=string" | null;
    onNameNavigate?: () => void;
  } = {},
) {
  return renderWithIntl(
    <ul>
      <CompanyCard
        card={cardFor(name)}
        nameHref={options.nameHref ?? null}
        onNameNavigate={options.onNameNavigate ?? (() => undefined)}
      />
    </ul>,
  );
}

describe("CompanyCard", () => {
  it("writes out an active card's roles, connector, Brain, Slack and size", () => {
    renderCard("String");

    const string = within(screen.getByRole("article", { name: "String" }));
    expect(
      string.getByRole("heading", { level: 2, name: "String" }),
    ).toBeVisible();
    expect(string.getByText("2 active roles")).toBeVisible();
    expect(string.getByText("string.example")).toBeVisible();
    expect(string.getByText("Claude · connected")).toBeVisible();
    expect(string.getByText("Version 4 · updated 2 days ago")).toBeVisible();
    expect(string.getByText("#provena-string")).toBeVisible();
    expect(string.getByText("42 people · Seed round")).toBeVisible();
  });

  it("counts a single role in the singular", () => {
    renderCard("Northwind");

    expect(screen.getByText("1 active role")).toBeVisible();
    expect(screen.getByText("ChatGPT · connected")).toBeVisible();
    expect(screen.getByText("Version 2 · updated today")).toBeVisible();
  });

  it("says in words that Lumen's access was removed", () => {
    renderCard("Lumen");

    expect(screen.getByText("Claude · access removed")).toBeVisible();
    expect(screen.queryByText("Claude · connected")).toBeNull();
    expect(screen.getByText("Version 6 · updated last week")).toBeVisible();
    expect(screen.getByText("75 people · Series A")).toBeVisible();
  });

  it("draws Harbor as a dashed card that is still being set up", () => {
    renderCard("Harbor");

    const article = screen.getByRole("article", { name: "Harbor" });
    const harbor = within(article);
    expect(harbor.getByText("Setting up")).toBeVisible();
    expect(harbor.getByText("Not connected")).toBeVisible();
    expect(article).toHaveTextContent("Not connected invite sent");
    expect(harbor.getByText("Waiting for context")).toBeVisible();
    expect(harbor.getByText("Not set up")).toBeVisible();
    expect(harbor.getByText("Not known")).toBeVisible();
    expect(article.firstElementChild).toHaveClass("border-dashed");
  });

  it("writes a company with no domain as such", () => {
    renderWithIntl(
      <ul>
        <CompanyCard
          card={{ ...cardFor("String"), domain: null }}
          nameHref={null}
          onNameNavigate={() => undefined}
        />
      </ul>,
    );

    expect(screen.getByText(product.table.noDomain)).toBeVisible();
  });

  it("makes the name plain text when it has nowhere to go", () => {
    renderCard("String", { nameHref: null });

    expect(screen.queryByRole("link")).toBeNull();
  });

  it("links the name to its address and runs the handler in place of the navigation", () => {
    const onNameNavigate = vi.fn();
    renderCard("String", {
      nameHref: "/v2/clients?company=string",
      onNameNavigate,
    });

    const link = screen.getByRole("link", { name: "String" });
    expect(link).toHaveAttribute("href", "/v2/clients?company=string");

    fireEvent.click(link);
    expect(onNameNavigate).toHaveBeenCalledTimes(1);

    fireEvent.click(link, { ctrlKey: true });
    expect(onNameNavigate).toHaveBeenCalledTimes(1);
  });
});
