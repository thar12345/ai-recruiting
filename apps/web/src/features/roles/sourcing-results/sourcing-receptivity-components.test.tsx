import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingQuadrantBadge } from "./sourcing-quadrant-badge";
import { SourcingReceptivityChips } from "./sourcing-receptivity-chips";
import { SourcingResultsSortNav } from "./sourcing-results-sort";
import { SourcingResultsSummaryCard } from "./sourcing-results-summary";

const roleId = "00000000-0000-4000-8000-000000000001";
const runId = "00000000-0000-4000-8000-000000000002";

const unknownFlags = {
  between_jobs: "unknown",
  big_company_fully_vested: "unknown",
  employer_acquired: "unknown",
  employer_headcount_decline_6m: "unknown",
  employer_layoff_event: "unknown",
  employer_next_round_trigger: "unknown",
  employer_status_deleted: "unknown",
  founder_of_shutdown_company: "unknown",
  fully_vested: "unknown",
  management_drift: "unknown",
  open_to_work_retrieved: "unknown",
  post_cliff_window: "unknown",
  pre_cliff: "unknown",
  profile_updated_within_30d: "unknown",
  recently_left: "unknown",
  recently_started: "unknown",
  stale_funding: "unknown",
  title_stagnation: "unknown",
} as const;

function signals(
  overrides: Partial<Record<keyof typeof unknownFlags, "met" | "not_met">>,
  policyId = "candidate-signals-2026-09-11-v1",
) {
  return {
    flags: { ...unknownFlags, ...overrides },
    inputs: {
      companyEvents: "unavailable" as const,
      employerFacts: "not_requested" as const,
      retrievalFlags: "not_requested" as const,
      schemaVersion: 1 as const,
    },
    measures: { company_tenure_months: null, current_role_tenure_months: null },
    policyId,
    receptivityScore: 10,
    signalCoverageBp: 1111,
  };
}

describe("SourcingReceptivityChips", () => {
  it("shows one signed chip per met signal and the known-signal coverage", () => {
    renderWithIntl(
      <SourcingReceptivityChips
        signals={signals({
          between_jobs: "met",
          fully_vested: "not_met",
          recently_started: "met",
        })}
      />,
    );
    const list = screen.getByRole("list", {
      name: "Receptivity signals that were met",
    });
    const chips = within(list).getAllByRole("listitem");
    expect(chips).toHaveLength(2);
    expect(chips[0]).toHaveTextContent("Between jobs+35raises receptivity");
    expect(chips[1]).toHaveTextContent("Recently started−25lowers receptivity");
    expect(screen.getByText("Receptivity 10 of 100")).toBeVisible();
    expect(
      screen.getByText(
        "3 of 18 signals known (11.1%). Unknown signals are never counted as met.",
      ),
    ).toBeVisible();
  });

  it("never invents a weight for an unfamiliar policy or an empty set", () => {
    const rendered = renderWithIntl(
      <SourcingReceptivityChips
        signals={signals(
          { between_jobs: "met" },
          "candidate-signals-future-v9",
        )}
      />,
    );
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Between jobsdoes not change receptivity",
    );
    rendered.unmount();
    renderWithIntl(<SourcingReceptivityChips signals={signals({})} />);
    expect(screen.getByText("No receptivity signal was met.")).toBeVisible();
  });
});

describe("SourcingQuadrantBadge", () => {
  it.each([
    ["strong_fit_likely_to_move", "Strong fit, likely to move"],
    ["strong_fit_less_likely", "Strong fit, less likely to move"],
    ["weaker_fit_likely_to_move", "Weaker fit, likely to move"],
    ["weaker_fit_less_likely", "Weaker fit, less likely to move"],
    ["unscored", "Not yet ranked"],
  ] as const)("labels %s with text", (quadrant, label) => {
    renderWithIntl(<SourcingQuadrantBadge quadrant={quadrant} />);
    expect(screen.getByText(label)).toBeVisible();
  });
});

describe("SourcingResultsSummaryCard", () => {
  it("labels unavailable values instead of showing zero", () => {
    renderWithIntl(
      <SourcingResultsSummaryCard
        summary={{
          candidateCount: 3,
          enrichedCount: 0,
          evaluatedCount: 0,
          medianEvidenceCoverage: null,
          medianSignalCoverageBp: null,
          needsEnrichedEvidenceCount: 0,
          poolSize: null,
          quadrantCounts: {
            strong_fit_less_likely: 0,
            strong_fit_likely_to_move: 0,
            unscored: 3,
            weaker_fit_less_likely: 0,
            weaker_fit_likely_to_move: 0,
          },
          signalsComputedCount: 0,
        }}
      />,
    );
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.getByText("No scored candidates yet")).toBeVisible();
    expect(screen.getByText("No signals computed yet")).toBeVisible();
    expect(screen.getByText("0 of 3 candidates")).toBeVisible();
  });

  it("formats a known pool size and median coverage", () => {
    renderWithIntl(
      <SourcingResultsSummaryCard
        summary={{
          candidateCount: 3,
          enrichedCount: 0,
          evaluatedCount: 2,
          medianEvidenceCoverage: "0.3500",
          medianSignalCoverageBp: 6111,
          needsEnrichedEvidenceCount: 1,
          poolSize: 4200,
          quadrantCounts: {
            strong_fit_less_likely: 1,
            strong_fit_likely_to_move: 1,
            unscored: 1,
            weaker_fit_less_likely: 0,
            weaker_fit_likely_to_move: 0,
          },
          signalsComputedCount: 2,
        }}
      />,
    );
    expect(screen.getByText("4,200 matching profiles")).toBeVisible();
    expect(screen.getByText("35%")).toBeVisible();
    expect(screen.getByText("61.1%")).toBeVisible();
    expect(screen.getByText("1 of 2 scored candidates")).toBeVisible();
  });
});

describe("SourcingResultsSortNav", () => {
  it("marks only the active sort and resets to the first page", () => {
    renderWithIntl(
      <SourcingResultsSortNav roleId={roleId} runId={runId} sort="quadrant" />,
    );
    const nav = screen.getByRole("navigation", {
      name: "Sort sourcing results",
    });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Fit",
      "Receptivity",
      "Quadrant",
    ]);
    expect(links[2]).toHaveAttribute("aria-current", "page");
    expect(links[0]).not.toHaveAttribute("aria-current");
    expect(links[1]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?runId=${runId}&resultsPage=1&resultsSort=receptivity`,
    );
  });
});
