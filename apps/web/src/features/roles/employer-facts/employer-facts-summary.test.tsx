import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { EmployerFactsSummary } from "./employer-facts-summary";

const counts = Object.freeze({
  cachedCount: 3,
  employerCount: 18,
  enrichLoadedCount: 1,
  enrichRequestedCount: 2,
  factsLoadedCount: 12,
  failedCount: 1,
  notFoundCount: 2,
  pendingCount: 2,
  skippedBudgetCount: 1,
});

describe("employer facts summary", () => {
  it("states persisted loaded, Enrich, pending, failed and unresolved employers", () => {
    renderWithIntl(
      <EmployerFactsSummary view={{ counts, runNumber: 4, status: "ready" }} />,
    );
    expect(
      screen.getByRole("region", { name: "Employer facts" }),
    ).toBeVisible();
    expect(
      screen.getByText("Run 4: employer facts loaded for 12 of 18 employers."),
    ).toBeVisible();
    expect(
      screen.getByText("Company Enrich loaded for 1 of 2 employers."),
    ).toBeVisible();
    expect(
      screen.getByText(
        "2 still in progress. Receptivity signals are computed once they finish.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("1 failed, stalled or left unknown."),
    ).toBeVisible();
    expect(screen.getByText("3 not found or skipped by budget.")).toBeVisible();
  });

  it("omits the Enrich, pending and failure lines when there is nothing to state", () => {
    renderWithIntl(
      <EmployerFactsSummary
        view={{
          counts: {
            ...counts,
            enrichLoadedCount: 0,
            enrichRequestedCount: 0,
            failedCount: 0,
            notFoundCount: 0,
            pendingCount: 0,
            skippedBudgetCount: 0,
          },
          runNumber: 4,
          status: "ready",
        }}
      />,
    );
    expect(screen.queryByText(/Company Enrich/u)).toBeNull();
    expect(screen.queryByText(/still in progress/u)).toBeNull();
    expect(screen.queryByText(/failed, stalled/u)).toBeNull();
    expect(screen.queryByText(/not found or skipped/u)).toBeNull();
  });

  it("renders nothing for a Run that never requested employer facts", () => {
    const { container } = renderWithIntl(
      <EmployerFactsSummary view={{ status: "none" }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps an unavailable read visible", () => {
    renderWithIntl(<EmployerFactsSummary view={{ status: "unavailable" }} />);
    expect(
      screen.getByText("Employer facts are temporarily unavailable."),
    ).toBeVisible();
  });
});
