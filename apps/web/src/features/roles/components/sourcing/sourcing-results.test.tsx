import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingResults } from "./sourcing-results";

const roleId = "11111111-1111-4111-8111-111111111111";

const loadedRow = Object.freeze({
  candidacyId: "22222222-2222-4222-8222-222222222222",
  currentCompanyName: "Ramp",
  currentTitle: "Founding AE",
  eligibility: "eligible" as const,
  fullName: "Jane Doe",
  headline: "Sales leader",
  linkedinUrl: "https://www.linkedin.com/in/jane-doe",
  providerRank: 1,
});

const loadedRun = Object.freeze({
  batchSize: 300,
  completedAt: "2026-09-18T09:12:00.000Z",
  createdAt: "2026-09-18T09:10:00.000Z",
  failureCode: null,
  id: "33333333-3333-4333-8333-333333333333",
  netNewCount: 5,
  returnedCount: 30,
  runNumber: 2,
  status: "completed",
});

describe("SourcingResults", () => {
  it("shows the no-run empty state and offers no pagination", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({ outcome: "no_completed_run" as const }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getByText("No candidates yet")).toBeInTheDocument();
    expect(
      screen.getByText("Run a search to see candidates here."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the unavailable state independently of a successful strategy read", () => {
    const data: SourcingResultsData = Object.freeze({ status: "unavailable" });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(
      screen.getByText("Results aren't available right now"),
    ).toBeInTheDocument();
  });

  it("shows the completed-but-empty state distinctly from never having run", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([]),
        run: loadedRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getByText("No candidates found")).toBeInTheDocument();
    expect(
      screen.getByText("This search returned no eligible candidates."),
    ).toBeInTheDocument();
  });

  it("renders a row, its LinkedIn link and its status text", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([loadedRow]),
        run: loadedRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByText("Founding AE · Ramp")).toBeInTheDocument();
    expect(screen.getByText("Ready to publish")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "LinkedIn profile for Jane Doe" }),
    ).toHaveAttribute("href", "https://www.linkedin.com/in/jane-doe");
    expect(screen.getByText("Run 2 · 30 returned · 5 new")).toBeInTheDocument();
  });

  it("disables Previous on the first page and enables Next when more rows exist", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: true,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([loadedRow]),
        run: loadedRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    const next = screen.getByRole("link", { name: "Next" });
    expect(next).toHaveAttribute("aria-disabled", "false");
    expect(next).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?resultsAfter=1`,
    );
  });
});
