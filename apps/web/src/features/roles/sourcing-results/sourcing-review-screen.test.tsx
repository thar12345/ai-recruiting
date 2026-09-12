import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingReviewScreen } from "./sourcing-review-screen";
import type { SourcingResultsPanelState } from "./sourcing-results-state";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const fact = (fieldId: string, value: string | null) => ({
  availability: value === null ? ("absent" as const) : ("present" as const),
  fieldId,
  value,
});

function state(): SourcingResultsPanelState {
  return {
    companyName: "Example Systems",
    hardExclusions: null,
    identityConflicts: [],
    page: { number: 1, totalPages: 1, totalRows: 1 },
    progress: null,
    results: [
      {
        candidacyId: id("1"),
        companyId: id("2"),
        currentCompany: "Synthetic Growth Systems",
        currentReviewability: "reviewable",
        currentSuppressed: false,
        currentTitle: "Senior SDR",
        displayName: "Alex Rivera",
        enrichment: null,
        evaluation: {
          allPositiveEvidenceUnknown: false,
          candidateEvaluationId: id("3"),
          createdAt: "2026-09-09T12:00:00.000Z",
          criteria: [
            {
              criterionId: "outbound_sales",
              description: "Has supported outbound experience.",
              effect: "positive",
              evidence: [
                {
                  fieldId: "employment.current.0.title",
                  value: "Senior SDR",
                },
              ],
              explanation:
                "The persisted current title supports this criterion.",
              fulfillment: "1",
              label: "Outbound sales",
              magnitude: 3,
              outcome: "matched",
              scoreContribution: "30",
              severity: "0",
            },
          ],
          evidenceCoverage: "1",
          evidenceStage: 1,
          hasLimitedEvidence: false,
          manualReviewRequired: false,
          needsEnrichedEvidence: null,
          outcome: "available",
          rankingReason: "Strong persisted outbound evidence.",
          rankingReasonEvidence: [],
          score: "90",
          scoringPolicyVersion: 1,
          thresholdsVersion: 1,
          tier: 1,
        },
        exclusionReason: null,
        headline: "Builds outbound programs",
        immutableEligibility: "eligible",
        location: "Toronto, Ontario, Canada",
        override: null,
        personId: id("4"),
        profile: {
          collections: {
            currentEmploymentTruncated: false,
            educationTruncated: false,
            pastEmploymentTruncated: false,
          },
          currentEmployment: [
            {
              companyName: fact(
                "employment.current.0.company_name",
                "Synthetic Growth Systems",
              ),
              description: fact(
                "employment.current.0.description",
                "Built a documented outbound program.",
              ),
              endDate: fact("employment.current.0.end_date", null),
              ordinal: 0,
              scope: "current",
              startDate: fact("employment.current.0.start_date", "2022-03"),
              title: fact("employment.current.0.title", "Senior SDR"),
            },
          ],
          education: [],
          pastEmployment: [],
          photoState: "available",
          profileSummary: fact(
            "basic_profile.profile_summary",
            "Synthetic professional summary.",
          ),
        },
        providerRank: 1,
        quadrant: "unscored",
        retrievalFit: null,
        recentContact: null,
        resultId: id("5"),
        reviewDisposition: "pending",
        roleId: id("6"),
        runId: id("7"),
        signals: null,
      },
    ],
    roleId: id("6"),
    roleTitle: "Revenue Lead",
    run: {
      companyBrainVersionId: null,
      completedAt: "2026-09-09T13:00:00.000Z",
      completionRevision: 1,
      createdAt: "2026-09-09T11:00:00.000Z",
      failureCode: null,
      id: id("7"),
      isLatest: true,
      number: 4,
      provenance: {
        companyBrainCurrent: false,
        roleBrainCurrent: true,
        strategyCurrent: true,
      },
      requestedBatchSize: 100,
      roleBrainVersionId: id("8"),
      source: "crust_search",
      startedAt: "2026-09-09T11:01:00.000Z",
      status: "completed",
      strategyVersionId: id("9"),
    },
    sort: "fit",
    summary: null,
  };
}

describe("SourcingReviewScreen", () => {
  it("renders review navigation as links without button-semantics errors", () => {
    const consoleError = vi.spyOn(console, "error");
    try {
      renderWithIntl(
        <SourcingReviewScreen
          state={{
            ...state(),
            page: { number: 2, totalPages: 3, totalRows: 101 },
          }}
        />,
      );

      for (const [name, href] of [
        [
          "Back to Run 4",
          `/roles/${id("6")}/sourcing?runId=${id("7")}&resultsPage=2`,
        ],
        [
          "Previous 50",
          `/roles/${id("6")}/review?runId=${id("7")}&reviewPage=1`,
        ],
        ["Next 50", `/roles/${id("6")}/review?runId=${id("7")}&reviewPage=3`],
      ] as const) {
        expect(screen.getByRole("link", { name })).toHaveAttribute(
          "href",
          href,
        );
      }
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("renders persisted professional and criterion evidence without fixture mutations", () => {
    renderWithIntl(<SourcingReviewScreen state={state()} />);

    expect(screen.getByText("Alex Rivera")).toBeVisible();
    expect(
      screen.getByText("Strong persisted outbound evidence."),
    ).toBeVisible();
    expect(screen.getByText("employment.current.0.title")).toBeVisible();
    expect(
      screen.getByText("Built a documented outbound program."),
    ).toBeVisible();
    expect(screen.getByText(/does not fetch provider URLs/u)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Approve" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reject" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Skip" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /LinkedIn/u }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Run 4" })).toHaveAttribute(
      "href",
      `/roles/${id("6")}/sourcing?runId=${id("7")}&resultsPage=1`,
    );
  });
});
