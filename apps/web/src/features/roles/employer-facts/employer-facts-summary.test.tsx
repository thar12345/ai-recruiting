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
  it("states persisted loaded, pending and unresolved employers", () => {
    renderWithIntl(
      <EmployerFactsSummary view={{ counts, runNumber: 4, status: "ready" }} />,
    );
    expect(
      screen.getByRole("region", { name: "Employer facts" }),
    ).toBeVisible();
    expect(
      screen.getByText("Run 4: employer facts loaded for 12 of 18 employers."),
    ).toBeVisible();
    expect(screen.getByText("2 still in progress.")).toBeVisible();
    expect(
      screen.getByText("4 not found, skipped by budget or unavailable."),
    ).toBeVisible();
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
