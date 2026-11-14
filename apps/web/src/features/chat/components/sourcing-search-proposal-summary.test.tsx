import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds,
  sourcingSearchProposalFixture,
  sourcingSearchProposalManyFixture,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingSearchProposalSummary } from "./sourcing-search-proposal-summary";

function draw(data: typeof sourcingSearchProposalFixture) {
  renderWithIntl(
    <SourcingSearchProposalSummary
      model={toolResultViews.sourcing_search_proposal.toModel(data)}
    />,
  );
}

describe("SourcingSearchProposalSummary", () => {
  it("names the Role, the most it can spend and how many matches it looks for", () => {
    draw(sourcingSearchProposalFixture);

    expect(screen.getByText("Run this search")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${chatFixtureIds.roleA1}`);
    expect(screen.getByText("At Northwind Synthetic")).toBeVisible();
    const facts = screen.getByRole("list", { name: "What will run" });
    expect(facts).toHaveTextContent("Spends at most $2.50");
    expect(facts).toHaveTextContent("Looks for up to 50 matches");
  });

  it("says what the search requires in the words of the brief card", () => {
    draw(sourcingSearchProposalFixture);

    expect(
      screen.getByText("What it looks for, from brief version 4"),
    ).toBeVisible();
    const rows = within(
      screen.getByRole("list", { name: "Search requirements" }),
    ).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Target companiesCurrently at Northwind Synthetic, Globex Synthetic, Acme Synthetic and 2 more",
      "Companies to excludeNot currently at Initech Synthetic",
      "LocationIn United States and Canada; Remote",
      "SenioritySenior and Lead; 6 to 12 years; leads a team",
      "Must-haves1 must-have: Has led a platform migration",
    ]);
  });

  it("shows an education row only when education was answered, and never compensation", () => {
    draw(sourcingSearchProposalManyFixture);

    const rows = within(
      screen.getByRole("list", { name: "Search requirements" }),
    ).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toContain(
      "EducationBachelor's and Master's in computer science",
    );
    expect(screen.queryByText("Compensation")).not.toBeInTheDocument();
    expect(screen.getByText("No companies to exclude")).toBeVisible();
  });

  it("lists a short run of searches open, with the results each asks for", () => {
    draw(sourcingSearchProposalFixture);

    expect(screen.getByText("2 web searches")).toBeVisible();
    const searches = screen.getByRole("list", { name: "Web searches" });
    expect(searches).toBeVisible();
    expect(searches).toHaveTextContent(
      "senior platform engineers who lead teams at payments companies (up to 50 results)",
    );
    expect(searches).toHaveTextContent(
      "staff engineers who migrated a monolith to services in Canada (up to 40 results)",
    );
  });

  it("folds a long run of searches behind its count, which the keyboard opens", () => {
    draw(sourcingSearchProposalManyFixture);

    const summary = screen.getByText("12 web searches");
    expect(summary).toBeVisible();
    const details = summary.closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(summary.tagName).toBe("SUMMARY");
    expect(
      screen.getAllByRole("listitem", { hidden: true }).length,
    ).toBeGreaterThanOrEqual(12);
  });

  it("turns the cap in millionths into dollars for the card", () => {
    expect(
      toolResultViews.sourcing_search_proposal.toModel({
        ...sourcingSearchProposalFixture,
        costCapMicroUsd: 100_000,
      }).costCapUsd,
    ).toBe(0.1);
  });

  it("carries the whole count of a company list the card names a few of", () => {
    const model = toolResultViews.sourcing_search_proposal.toModel(
      sourcingSearchProposalFixture,
    );
    expect(model.companyTotals).toEqual({
      excluded_companies: 1,
      target_companies: 5,
    });
    expect(model.rowKeys).toEqual([
      "target_companies",
      "excluded_companies",
      "location",
      "seniority",
      "must_haves",
    ]);
  });
});
