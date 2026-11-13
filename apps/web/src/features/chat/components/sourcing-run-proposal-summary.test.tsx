import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds,
  sourcingRunProposalFixture,
  sourcingRunProposalUntitledFixture,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingRunProposalSummary } from "./sourcing-run-proposal-summary";

function draw(data: typeof sourcingRunProposalFixture) {
  renderWithIntl(
    <SourcingRunProposalSummary
      model={toolResultViews.sourcing_run_proposal.toModel(data)}
    />,
  );
}

describe("SourcingRunProposalSummary", () => {
  it("names the Role, the saved search, its version, the most it can spend and what it looks for", () => {
    draw(sourcingRunProposalFixture);

    expect(screen.getByText("Run the saved search")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${chatFixtureIds.roleA1}`);
    expect(screen.getByText("At Northwind Synthetic")).toBeVisible();
    const facts = screen.getByRole("list", { name: "What will run" });
    expect(facts).toHaveTextContent(
      "Search chat 2: Platform engineers in Toronto",
    );
    expect(facts).toHaveTextContent("Saved version 4");
    expect(facts).toHaveTextContent("Costs up to $2.50");
    expect(facts).toHaveTextContent("Looks for up to 50 matches");
  });

  it("names an untitled search chat by its number", () => {
    draw(sourcingRunProposalUntitledFixture);
    expect(
      screen.getByRole("list", { name: "What will run" }),
    ).toHaveTextContent("Search chat 1");
  });

  it("turns the cap in millionths into dollars for the card", () => {
    expect(
      toolResultViews.sourcing_run_proposal.toModel({
        ...sourcingRunProposalFixture,
        costCapMicroUsd: 100_000,
      }).costCapUsd,
    ).toBe(0.1);
  });
});
