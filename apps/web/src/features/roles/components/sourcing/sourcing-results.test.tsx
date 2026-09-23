import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  requestSourcingRunRescoreAction: vi.fn(),
}));
vi.mock("@/features/roles/sourcing-actions", () => ({
  requestSourcingRunRescoreAction: mocks.requestSourcingRunRescoreAction,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import type { SourcingResultsRunView } from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingResults } from "./sourcing-results";

const roleId = "11111111-1111-4111-8111-111111111111";

const loadedRow = Object.freeze({
  candidacyId: "22222222-2222-4222-8222-222222222222",
  currentCompanyName: "Ramp",
  currentTitle: "Founding AE",
  eligibility: "eligible" as const,
  fullName: "Jane Doe",
  fullyScored: true,
  headline: "Sales leader",
  judgementPending: 1,
  linkedinUrl: "https://www.linkedin.com/in/jane-doe",
  matchRank: 1,
  matchScore: 83.2,
  providerRank: 1,
  rankingReason: null,
  tenure: Object.freeze({
    averageMonths: 35,
    currentMonths: 35,
    employers: 1,
  }),
  tier: null,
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
  fullyScored: true,
  headline: null,
  judgementPending: 0,
  linkedinUrl: null,
  matchRank: 2,
  matchScore: null,
  providerRank: 2,
  rankingReason: null,
  tenure: Object.freeze({
    averageMonths: null,
    currentMonths: null,
    employers: 1,
  }),
  tier: null,
  trajectory: Object.freeze({
    label: "unknown" as const,
    promotions: 0,
    spanMonths: null,
  }),
});

const loadedRun = Object.freeze({
  batchSize: 300,
  eligibleCount: 1,
  scoredCount: 1,
  missingCount: 0,
  evaluationJobId: null,
  completedAt: "2026-09-18T09:12:00.000Z",
  createdAt: "2026-09-18T09:10:00.000Z",
  failureCode: null,
  id: "33333333-3333-4333-8333-333333333333",
  judgementCriteriaCount: 0,
  netNewCount: 5,
  returnedCount: 30,
  runNumber: 2,
  status: "completed",
});

const judgementRow = Object.freeze({
  candidacyId: "55555555-5555-4555-8555-555555555555",
  currentCompanyName: "Ramp",
  currentTitle: "Founding AE",
  eligibility: "eligible" as const,
  fullName: "Alex Kim",
  fullyScored: true,
  headline: "Payments builder",
  judgementPending: 0,
  linkedinUrl: null,
  matchRank: 1,
  matchScore: 91.5,
  providerRank: 1,
  rankingReason: "Built payments infrastructure at two prior companies.",
  tenure: Object.freeze({ averageMonths: 24, currentMonths: 24, employers: 2 }),
  tier: 1,
  trajectory: Object.freeze({
    label: "fast" as const,
    promotions: 2,
    spanMonths: 24,
  }),
});

const notFullyScoredRow = Object.freeze({
  ...judgementRow,
  candidacyId: "66666666-6666-4666-8666-666666666666",
  fullName: "Jordan Lee",
  fullyScored: false,
  matchRank: 2,
  providerRank: 2,
  rankingReason: null,
  tier: null,
});

const judgementRun = Object.freeze({
  ...loadedRun,
  judgementCriteriaCount: 1,
});

const evaluatingRun = Object.freeze({
  ...judgementRun,
  completedAt: null,
  status: "evaluating",
});

const failedScoringRun = Object.freeze({
  ...judgementRun,
  eligibleCount: 2,
  scoredCount: 1,
  missingCount: 1,
  evaluationJobId: "77777777-7777-4777-8777-777777777777",
  failureCode: "sourcing_scoring_incomplete",
  status: "failed",
});

function failedScoringData(
  run: SourcingResultsRunView = failedScoringRun,
): SourcingResultsData {
  return Object.freeze({
    status: "ready",
    view: Object.freeze({
      hasNext: false,
      hasPrevious: false,
      outcome: "loaded" as const,
      rows: Object.freeze([judgementRow, notFullyScoredRow]),
      run,
    }),
  });
}

describe("SourcingResults", () => {
  it("shows exact incomplete counts, guards review and offers repair of the saved run", () => {
    renderWithIntl(
      <SourcingResults data={failedScoringData()} roleId={roleId} />,
    );
    expect(
      screen.getByText("1 of 2 candidates fully scored"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Scoring incomplete").length).toBeGreaterThan(0);
    expect(screen.getByText("Scored — run incomplete")).toBeInTheDocument();
    expect(
      screen.getAllByText("92 · signal-only, scoring incomplete"),
    ).toHaveLength(2);
    expect(screen.queryByText("Ready to publish")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Review ·/u }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry scoring" })).toBeEnabled();
  });

  it("stops polling after evaluation settles and permits another retry after failure", () => {
    vi.useFakeTimers();
    try {
      mocks.refresh.mockClear();
      const { rerender } = renderWithIntl(
        <SourcingResults
          data={failedScoringData({
            ...failedScoringRun,
            status: "evaluating",
          })}
          roleId={roleId}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(2_000);
      });
      expect(mocks.refresh).toHaveBeenCalledOnce();
      rerender(
        <SourcingResults
          data={failedScoringData({
            ...failedScoringRun,
            evaluationJobId: "88888888-8888-4888-8888-888888888888",
          })}
          roleId={roleId}
        />,
      );
      mocks.refresh.mockClear();
      act(() => {
        vi.advanceTimersByTime(4_000);
      });
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "Retry scoring" }),
      ).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not carry a queued repair fence onto another selected run", async () => {
    const successorId = "88888888-8888-4888-8888-888888888888";
    mocks.requestSourcingRunRescoreAction.mockResolvedValueOnce({
      status: "queued",
      jobId: successorId,
      runId: failedScoringRun.id,
      expectedEvaluationJobId: failedScoringRun.evaluationJobId,
    });
    const { rerender } = renderWithIntl(
      <SourcingResults data={failedScoringData()} roleId={roleId} />,
    );
    const retry = screen.getByRole("button", { name: "Retry scoring" });
    await act(async () => {
      fireEvent.submit(retry.closest("form")!);
    });
    expect(mocks.requestSourcingRunRescoreAction).toHaveBeenCalledOnce();
    expect(retry).toBeDisabled();
    rerender(
      <SourcingResults
        data={failedScoringData({
          ...failedScoringRun,
          id: "99999999-9999-4999-8999-999999999999",
        })}
        roleId={roleId}
      />,
    );
    expect(screen.getByRole("button", { name: "Retry scoring" })).toBeEnabled();
  });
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
    expect(screen.getByText("Run 2 · 30 returned · 5 new")).toBeInTheDocument();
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
    // This run's pinned version carries no judgement criteria, so no
    // scoring note and no Tier/Reason columns render at all.
    expect(screen.getByText("Run 2 · 30 returned · 5 new")).toBeInTheDocument();
    expect(screen.queryByText("Tier")).not.toBeInTheDocument();
    expect(screen.queryByText("Reason")).not.toBeInTheDocument();
  });

  it("shows a quiet scoring note while a judgement pass is still running", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([judgementRow]),
        run: evaluatingRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(
      screen.getByText("Run 2 · 30 returned · 5 new · Scoring candidates…"),
    ).toBeInTheDocument();
  });

  it("shows the Tier and Reason columns for a run with judgement criteria", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([judgementRow]),
        run: judgementRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getByText("Tier 1")).toBeInTheDocument();
    expect(
      screen.getByText("Built payments infrastructure at two prior companies."),
    ).toBeInTheDocument();
  });

  it("marks a completed run's row not fully scored when a batch never reached it", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([notFullyScoredRow]),
        run: judgementRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getByText("Not fully scored")).toBeInTheDocument();
    expect(
      screen.getByText("Scoring did not finish for this candidate."),
    ).toBeInTheDocument();
  });

  it("reads an unscored row as still scoring while the run is evaluating", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([notFullyScoredRow]),
        run: evaluatingRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getAllByText("Scoring…")).toHaveLength(2);
    expect(screen.queryByText("Not fully scored")).not.toBeInTheDocument();
  });

  it("never marks a row that was not eligible to be judged as not fully scored", () => {
    const data: SourcingResultsData = Object.freeze({
      status: "ready",
      view: Object.freeze({
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded" as const,
        rows: Object.freeze([
          Object.freeze({
            ...notFullyScoredRow,
            candidacyId: null,
            eligibility: "duplicate" as const,
          }),
        ]),
        run: judgementRun,
      }),
    });
    renderWithIntl(<SourcingResults data={data} roleId={roleId} />);
    expect(screen.getByText("Not scored")).toBeInTheDocument();
    expect(screen.queryByText("Not fully scored")).not.toBeInTheDocument();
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
      `/roles/${roleId}/sourcing?run=${loadedRun.id}&resultsAfter=1`,
    );
  });
});
