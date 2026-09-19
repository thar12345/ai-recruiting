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
  judgementPending: 1,
  linkedinUrl: "https://www.linkedin.com/in/jane-doe",
  matchRank: 1,
  matchScore: 83.2,
  providerRank: 1,
  tenure: Object.freeze({
    averageMonths: 35,
    currentMonths: 35,
    employers: 1,
  }),
  trajectory: Object.freeze({
    label: "steady" as const,
    promotions: 1,
    spanMonths: 47,
  }),
});

const noHistoryRow = Object.freeze({
  candidacyId: "44444444-4444-4444-8444-444444444444",
  currentCompanyName: "Notion",
  currentTitle: "AE",
  eligibility: "eligible" as const,
  fullName: "Sam Rivera",
  headline: null,
  judgementPending: 0,
  linkedinUrl: null,
  matchRank: 2,
  matchScore: null,
  providerRank: 2,
  tenure: Object.freeze({
    averageMonths: null,
    currentMonths: null,
    employers: 1,
  }),
  trajectory: Object.freeze({
    label: "unknown" as const,
    promotions: 0,
    spanMonths: null,
  }),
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

  it("renders a row, its LinkedIn link, its status text and its match/trajectory/tenure columns", () => {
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
    expect(
      screen.getByText(
        "Run 2 · 30 returned · 5 new · 1 criterion scored in a later pass",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("83")).toBeInTheDocument();
    expect(
      screen.getByText("Steady growth — 1 promotion in 3.9 yrs"),
    ).toBeInTheDocument();
    expect(screen.getByText("avg 2.9 yrs")).toBeInTheDocument();
  });

  it("shows Not ranked and Not enough history for a row the scorer could not rank", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([noHistoryRow]),
        run: loadedRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getByText("Not ranked")).toBeInTheDocument();
    expect(screen.getAllByText("Not enough history")).toHaveLength(2);
    // No judgement criteria pending on this run, so the note is absent.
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
