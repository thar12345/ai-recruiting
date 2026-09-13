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

  it("omits a met signal whose reviewed weight is retired under policy v2", () => {
    renderWithIntl(
      <SourcingReceptivityChips
        signals={signals(
          { between_jobs: "met", profile_updated_within_30d: "met" },
          "candidate-signals-2026-09-12-v2",
        )}
      />,
    );
    const list = screen.getByRole("list", {
      name: "Receptivity signals that were met",
    });
    const chips = within(list).getAllByRole("listitem");
    expect(chips).toHaveLength(1);
    expect(chips[0]).toHaveTextContent("Between jobs+35raises receptivity");
    expect(
      within(list).queryByText("Profile updated in the last 30 days"),
    ).toBeNull();
    expect(
      screen.getByText(
        "2 of 18 signals known (11.1%). Unknown signals are never counted as met.",
      ),
    ).toBeVisible();
  });

  it("keeps the profile-updated chip for an evaluation pinned to policy v1", () => {
    renderWithIntl(
      <SourcingReceptivityChips
        signals={signals({ profile_updated_within_30d: "met" })}
      />,
    );
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Profile updated in the last 30 days+5raises receptivity",
    );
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
          enrichedProfileCount: 0,
          stage2ScoredCount: 0,
          evaluatedCount: 0,
          stage1MedianEvidenceCoverage: null,
          stage2MedianEvidenceCoverage: null,
          medianSignalCoverageBp: null,
          needsEnrichedEvidenceCount: 0,
          aggregatePoolSize: null,
          routePools: [],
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
    expect(screen.getByText("No candidates scored yet")).toBeVisible();
    expect(
      screen.getByText("No candidates rescored on enriched evidence yet"),
    ).toBeVisible();
    expect(screen.getByText("No signals computed yet")).toBeVisible();
    // Both the enriched-profile and the receptivity totals read 0 of 3.
    expect(screen.getAllByText("0 of 3 candidates")).toHaveLength(2);
    expect(screen.getByText("0 of 0 enriched profiles")).toBeVisible();
    expect(
      screen.getByText("No route pool is recorded for this Run."),
    ).toBeVisible();
  });

  it("reports enriched profiles and Stage-2 scored results separately", () => {
    renderWithIntl(
      <SourcingResultsSummaryCard
        summary={{
          aggregatePoolSize: null,
          candidateCount: 68,
          enrichedProfileCount: 60,
          evaluatedCount: 68,
          stage1MedianEvidenceCoverage: "0.5000",
          stage2MedianEvidenceCoverage: "0.6786",
          medianSignalCoverageBp: 8333,
          needsEnrichedEvidenceCount: 19,
          quadrantCounts: {
            strong_fit_less_likely: 21,
            strong_fit_likely_to_move: 8,
            unscored: 0,
            weaker_fit_less_likely: 27,
            weaker_fit_likely_to_move: 12,
          },
          routePools: [],
          signalsComputedCount: 68,
          stage2ScoredCount: 49,
        }}
      />,
    );
    expect(screen.getByText("Profiles enriched")).toBeVisible();
    expect(screen.getByText("60 of 68 candidates")).toBeVisible();
    expect(screen.getByText("Rescored on enriched evidence")).toBeVisible();
    expect(screen.getByText("49 of 60 enriched profiles")).toBeVisible();
    expect(screen.queryByText("49 of 68 scored candidates")).toBeNull();
  });

  it("lists each route's own pool beside a labelled combined figure", () => {
    const { container } = renderWithIntl(
      <SourcingResultsSummaryCard
        summary={{
          candidateCount: 3,
          enrichedProfileCount: 0,
          stage2ScoredCount: 0,
          evaluatedCount: 2,
          stage1MedianEvidenceCoverage: "0.3500",
          stage2MedianEvidenceCoverage: null,
          medianSignalCoverageBp: 6111,
          needsEnrichedEvidenceCount: 1,
          aggregatePoolSize: 80_164,
          routePools: [
            {
              estimatedTotalCount: 56_717,
              intent: "New York engineers",
              kind: "ranked",
              ordinal: 0,
              release: null,
              totalCount: 56_643,
            },
            {
              estimatedTotalCount: null,
              intent: "New Jersey engineers",
              kind: "filtered",
              ordinal: 1,
              release: null,
              totalCount: 17_935,
            },
            {
              estimatedTotalCount: 41_200,
              intent: "Recently left competitors",
              kind: "company_cohort",
              ordinal: 2,
              release: null,
              totalCount: 5_586,
            },
          ],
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
    expect(screen.getByText("Route pools combined")).toBeVisible();
    expect(
      screen.getByText("80,164 matching profiles across 3 routes"),
    ).toBeVisible();
    const pools = screen.getByRole("list", { name: "Pool by route" });
    const items = within(pools).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Route 1 · Ranked · New York engineers56,643 matching profilesEstimated when the Run was requested: 56,717",
      "Route 2 · Filtered · New Jersey engineers17,935 matching profiles",
      "Route 3 · Company cohort · Recently left competitors5,586 matching profilesPerson template before the company cohort: at most 41,200 (an upper bound)",
    ]);
    expect(
      container.querySelector('[data-route-ordinal="2"]'),
    ).toHaveTextContent("5,586 matching profiles");
    // A cohort route's pinned estimate is never presented as its pool.
    expect(
      screen.queryByText("Estimated when the Run was requested: 41,200"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "The combined figure adds each route's own pool. One profile can match more than one route, so it is not a count of distinct profiles.",
      ),
    ).toBeVisible();
    expect(screen.getByText("35%")).toBeVisible();
    expect(screen.getByText("61.1%")).toBeVisible();
    expect(screen.getByText("1 of 2 scored candidates")).toBeVisible();
  });

  it("reports coverage per evidence stage and names a released route's cause", () => {
    const { container } = renderWithIntl(
      <SourcingResultsSummaryCard
        summary={{
          aggregatePoolSize: 49_165,
          candidateCount: 99,
          enrichedProfileCount: 60,
          evaluatedCount: 99,
          stage1MedianEvidenceCoverage: "0.3000",
          stage2MedianEvidenceCoverage: "0.5667",
          medianSignalCoverageBp: 8333,
          needsEnrichedEvidenceCount: 46,
          quadrantCounts: {
            strong_fit_less_likely: 23,
            strong_fit_likely_to_move: 7,
            unscored: 0,
            weaker_fit_less_likely: 58,
            weaker_fit_likely_to_move: 11,
          },
          routePools: [
            {
              estimatedTotalCount: 49_293,
              intent: "Senior engineers in New York",
              kind: "ranked",
              ordinal: 0,
              release: null,
              totalCount: 49_165,
            },
            {
              estimatedTotalCount: 49_293,
              intent: "Recently left competitors",
              kind: "company_cohort",
              ordinal: 1,
              release: {
                cohortPoolTotal: 54,
                personPoolTotal: 0,
                reason: "released_empty_pool",
                zeroCountCause: "template_excludes_cohort",
              },
              totalCount: 0,
            },
          ],
          signalsComputedCount: 99,
          stage2ScoredCount: 53,
        }}
      />,
    );
    expect(
      screen.getByText("Median evidence coverage, Search profiles"),
    ).toBeVisible();
    expect(screen.getByText("30%")).toBeVisible();
    expect(
      screen.getByText("Median evidence coverage, enriched profiles"),
    ).toBeVisible();
    expect(screen.getByText("56.7%")).toBeVisible();
    expect(screen.queryByText("Median evidence coverage")).toBeNull();
    const released = container.querySelector('[data-route-ordinal="1"]');
    expect(released).toHaveTextContent("0 matching profiles");
    expect(
      container.querySelector(
        '[data-route-release="released_empty_pool"][data-zero-count-cause="template_excludes_cohort"]',
      ),
    ).toHaveTextContent(
      "Released: 54 people match the company cohort, but this route's filters kept 0 of them, so its share went to the other routes.",
    );
    expect(
      screen.getByText("49,165 matching profiles across 2 routes"),
    ).toBeVisible();
  });

  it("names an unreported route pool and withholds the combined figure", () => {
    renderWithIntl(
      <SourcingResultsSummaryCard
        summary={{
          candidateCount: 1,
          enrichedProfileCount: 0,
          stage2ScoredCount: 0,
          evaluatedCount: 0,
          stage1MedianEvidenceCoverage: null,
          stage2MedianEvidenceCoverage: null,
          medianSignalCoverageBp: null,
          needsEnrichedEvidenceCount: 0,
          aggregatePoolSize: null,
          routePools: [
            {
              estimatedTotalCount: null,
              intent: null,
              kind: "filtered",
              ordinal: 0,
              release: null,
              totalCount: null,
            },
          ],
          quadrantCounts: {
            strong_fit_less_likely: 0,
            strong_fit_likely_to_move: 0,
            unscored: 1,
            weaker_fit_less_likely: 0,
            weaker_fit_likely_to_move: 0,
          },
          signalsComputedCount: 0,
        }}
      />,
    );
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(
      screen.getByText("Route 1 · Filtered · Whole Strategy"),
    ).toBeVisible();
    expect(screen.getByText("Pool not reported")).toBeVisible();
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
