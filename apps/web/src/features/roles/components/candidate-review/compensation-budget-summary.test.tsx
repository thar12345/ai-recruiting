import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SourcingCompensationPolicy } from "@provena/contracts";

import { renderWithIntl } from "@/test/render-with-intl";
import { CompensationBudgetSummary } from "./compensation-budget-summary";

const policy: SourcingCompensationPolicy = {
  source: "role_brain",
  roleBrainVersionId: "11111111-1111-4111-8111-111111111111",
  budgets: [
    {
      basis: "total",
      currency: "CAD",
      period: "annual",
      min: 200_000,
      max: 250_000,
    },
  ],
};

describe("CompensationBudgetSummary", () => {
  it("shows both ends of the role budget and distinguishes a search-only cap", () => {
    const { rerender } = renderWithIntl(
      <CompensationBudgetSummary policy={policy} />,
    );
    expect(
      screen.getByText("Total compensation CAD 200,000–CAD 250,000 per year"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("From the approved Role Brain"),
    ).toBeInTheDocument();
    rerender(
      <CompensationBudgetSummary
        policy={{
          ...policy,
          source: "search_override",
          budgets: [{ ...policy.budgets[0]!, min: null, max: 300_000 }],
        }}
      />,
    );
    expect(
      screen.getByText("Total compensation up to CAD 300,000 per year"),
    ).toBeInTheDocument();
    expect(screen.getByText("For this search only")).toBeInTheDocument();
  });

  it("explains an unresolved budget without inventing a cap", () => {
    renderWithIntl(
      <CompensationBudgetSummary
        policy={{ ...policy, source: "unresolved", budgets: [] }}
      />,
    );
    expect(screen.getByText(/Everyone stays visible/u)).toBeInTheDocument();
    expect(screen.queryByText(/CAD/u)).not.toBeInTheDocument();
  });
});
