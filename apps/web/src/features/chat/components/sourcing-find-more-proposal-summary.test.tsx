import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds,
  sourcingFindMoreProposalFixture,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingFindMoreProposalSummary } from "./sourcing-find-more-proposal-summary";

function draw(data: typeof sourcingFindMoreProposalFixture) {
  renderWithIntl(
    <SourcingFindMoreProposalSummary
      model={toolResultViews.sourcing_find_more_proposal.toModel(data)}
    />,
  );
}

describe("SourcingFindMoreProposalSummary", () => {
  it("names the Role, the run it continues, what the new run keeps, the most it can spend and how many matches it looks for", () => {
    draw(sourcingFindMoreProposalFixture);

    expect(screen.getByText("Find more people")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${chatFixtureIds.roleA1}`);
    expect(screen.getByText("At Northwind Synthetic")).toBeVisible();
    const facts = screen.getByRole("list", { name: "What will run" });
    expect(facts).toHaveTextContent(
      "Continues run 3 with the searches left in its plan",
    );
    expect(facts).toHaveTextContent("Run 3 has 12 matches and 2 near misses");
    expect(facts).toHaveTextContent(
      "Carries this run's candidates and decisions into a new run. Run 3 becomes read-only once the new run is ready.",
    );
    expect(facts).toHaveTextContent("From the same brief, version 7");
    expect(facts).toHaveTextContent("Spends at most $2.50");
    expect(facts).toHaveTextContent("Looks for up to 50 matches");
  });

  it("turns the cap in millionths into dollars and says one match in the singular", () => {
    const model = toolResultViews.sourcing_find_more_proposal.toModel({
      ...sourcingFindMoreProposalFixture,
      costCapMicroUsd: 100_000,
      pack: {
        ...sourcingFindMoreProposalFixture.pack,
        matches: 1,
        nearMisses: 1,
      },
    });
    expect(model.costCapUsd).toBe(0.1);
    renderWithIntl(<SourcingFindMoreProposalSummary model={model} />);
    expect(
      screen.getByRole("list", { name: "What will run" }),
    ).toHaveTextContent("Run 3 has 1 match and 1 near miss");
  });
});
