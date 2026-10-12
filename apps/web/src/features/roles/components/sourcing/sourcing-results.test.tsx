import { act, fireEvent, screen, within } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
  search: "",
  requestSourcingRunRescoreAction: vi.fn(),
}));
vi.mock("@/features/roles/sourcing-actions", () => ({
  requestSourcingRunRescoreAction: mocks.requestSourcingRunRescoreAction,
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: mocks.reject,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
    replace: mocks.replace,
  }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

import type { CandidateReviewRunSummary } from "@provena/application";
import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import {
  sourcingResultsQuerySignature,
  type SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
import { SourcingResults } from "./sourcing-results";
import { StepNavigationPendingContext } from "./sourcing-step-navigation";
import {
  data,
  idsOtherRun,
  query,
  reviewReady,
  reviewRow,
  roleId,
  row,
  run,
  runId,
  threadId,
} from "./results-test-fixtures";

const noOtherRuns: CandidateReviewRunsData = {
  status: "ready",
  result: { outcome: "loaded", runs: [], hasMore: false },
};

const otherChat = "88888888-8888-4888-8888-888888888888";
const otherRun: CandidateReviewRunSummary = {
  runId: "44444444-4444-4444-8444-444444444444",
  runNumber: 1,
  completedAt: new Date("2026-09-10T12:00:00Z"),
  storedCount: 8,
  pendingCount: 5,
  skippedCount: 0,
  approvedCount: 3,
  rejectedCount: 0,
  unavailableCount: 0,
  entryPass: "pending",
  entryResultId: "55555555-5555-4555-8555-555555555555",
  strategyId: otherChat,
  threadTitle: "Fintech ICs",
  threadNumber: 2,
};
const otherRunsLoaded: CandidateReviewRunsData = {
  status: "ready",
  result: { outcome: "loaded", runs: [otherRun], hasMore: false },
};

function render(
  dataValue: SourcingResultsData,
  state = query,
  reviewRuns: CandidateReviewRunsData = noOtherRuns,
) {
  return renderWithIntl(
    <SourcingResults
      data={dataValue}
      reviewRuns={reviewRuns}
      roleId={roleId}
      query={state}
      querySignature={sourcingResultsQuerySignature(
        new URLSearchParams(mocks.search),
      )}
    />,
  );
}

describe("SourcingResults", () => {
  let replaceState: MockInstance<History["replaceState"]>;
  beforeEach(() => {
    replaceState = vi
      .spyOn(history, "replaceState")
      .mockImplementation(() => {});
    mocks.search = "";
    mocks.push.mockClear();
    mocks.replace.mockClear();
    mocks.refresh.mockClear();
    mocks.requestSourcingRunRescoreAction.mockReset();
  });
  afterEach(() => {
    replaceState.mockRestore();
  });
  it("renders exact persisted score near the Tier threshold and the separate columns", () => {
    render(data());
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByText("Founding AE · Ramp")).toBeInTheDocument();
    expect(screen.getByText("79.9999")).toBeInTheDocument();
    expect(screen.getByText("Tier 2")).toBeInTheDocument();
    expect(screen.getByText("Strong match")).toBeInTheDocument();
    expect(screen.getByText("Ready to publish")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "LinkedIn profile for Jane Doe" }),
    ).toHaveAttribute("href", "https://www.linkedin.com/in/jane-doe");
    expect(screen.getByText("1–1 of 1 candidates")).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Tier" }),
    ).toBeInTheDocument();
  });

  it("shows below-50 evidence without rounding it into the next score band", () => {
    render(data({ rows: [{ ...row, evaluatedScore: 49.9999, tier: 3 }] }));
    expect(screen.getByText("49.9999")).toBeInTheDocument();
    expect(screen.getByText("Tier 3")).toBeInTheDocument();
  });

  it("distinguishes completed not-ranked from incomplete and ineligible rows", () => {
    render(
      data({
        rows: [
          {
            ...row,
            evaluationKind: "not_ranked",
            evaluatedScore: null,
            tier: null,
          },
          {
            ...row,
            resultId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            fullName: "Incomplete",
            fullyScored: false,
            evaluationKind: null,
            evaluatedScore: null,
            tier: null,
            rankingReason: null,
          },
          {
            ...row,
            resultId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            fullName: "Duplicate",
            eligibility: "duplicate",
            fullyScored: false,
            evaluationKind: null,
            evaluatedScore: null,
            tier: null,
            rankingReason: null,
          },
        ],
        pagination: {
          page: 1,
          pageSize: 25,
          totalCount: 3,
          totalPages: 1,
          rangeStart: 1,
          rangeEnd: 3,
          hasPrevious: false,
          hasNext: false,
        },
      }),
    );
    expect(screen.getAllByText("Not ranked").length).toBeGreaterThan(0);
    expect(screen.getByText("Not fully scored")).toBeInTheDocument();
    expect(screen.getByText("Not scored")).toBeInTheDocument();
  });

  describe("the Also in badge (PRO-327)", () => {
    const duplicateRow = (alsoIn: SourcingResultsRowView["alsoIn"]) => ({
      ...row,
      alsoIn,
      candidacyId: null,
      eligibility: "duplicate" as const,
      evaluatedScore: null,
      evaluationKind: null,
      fullName: "Dana Duplicate",
      fullyScored: false,
      rankingReason: null,
      resultId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      tier: null,
    });
    const origin = {
      decision: "approved" as const,
      runId: idsOtherRun,
      runNumber: 3,
      strategyId: "77777777-7777-4777-8777-777777777777",
      threadNumber: 2,
      threadTitle: "Fintech SDRs",
    };

    it("names another chat and the shared decision, links to its run and offers no review action", () => {
      render(data({ rows: [duplicateRow(origin)] }));
      const link = screen.getByRole("link", { name: "“Fintech SDRs”" });
      expect(link).toHaveAttribute(
        "href",
        `/roles/${roleId}/sourcing?thread=${origin.strategyId}&run=${idsOtherRun}`,
      );
      expect(link.parentElement).toHaveTextContent(
        "Also in “Fintech SDRs” · Approved",
      );
      expect(screen.queryByText("Already a candidacy")).toBeNull();
      expect(
        screen.queryByRole("button", { name: /approve|reject|skip/iu }),
      ).toBeNull();
    });

    it.each([
      ["pending", "Pending"],
      // PRO-329 (D4): Skip is gone, so a skipped Candidacy reads as undecided.
      ["skipped", "Pending"],
      ["rejected", "Rejected"],
    ] as const)("reads a %s decision as words", (decision, word) => {
      render(data({ rows: [duplicateRow({ ...origin, decision })] }));
      expect(
        screen.getByText(new RegExp(`· ${word}$`, "u")),
      ).toBeInTheDocument();
    });

    it("reads an earlier run of the same chat as Run N", () => {
      render(
        data({
          rows: [duplicateRow({ ...origin, strategyId: threadId })],
        }),
      );
      const link = screen.getByRole("link", { name: "Run 3" });
      expect(link).toHaveAttribute(
        "href",
        `/roles/${roleId}/sourcing?thread=${threadId}&run=${idsOtherRun}`,
      );
      expect(link.parentElement).toHaveTextContent("Also in Run 3 · Approved");
    });

    it("reads an untitled chat as New chat", () => {
      render(data({ rows: [duplicateRow({ ...origin, threadTitle: null })] }));
      expect(screen.getByRole("link", { name: "“New chat”" })).toBeVisible();
    });

    it("says only that the person is a candidacy when no chat opened it", () => {
      render(
        data({
          rows: [
            duplicateRow({
              decision: null,
              runId: null,
              runNumber: null,
              strategyId: null,
              threadNumber: null,
              threadTitle: null,
            }),
          ],
        }),
      );
      expect(
        screen.getByText("Also a candidacy on this Role"),
      ).toBeInTheDocument();
    });

    it("keeps the plain status for a duplicate row without a facet", () => {
      render(data({ rows: [duplicateRow(null)] }));
      expect(screen.getByText("Already a candidacy")).toBeInTheDocument();
    });
  });

  it("renders localized filter values on a restored deep link", () => {
    mocks.search =
      "run=" +
      runId +
      "&resultsCompany=name%3ARamp&resultsTier=not_fully_scored&resultsScore=80_plus";
    const state = {
      ...query,
      company: "name:Ramp",
      tier: "not_fully_scored" as const,
      score: "80_plus" as const,
    };
    render(data(), state);
    expect(screen.getByRole("combobox", { name: "Company" })).toHaveTextContent(
      "Ramp",
    );
    expect(screen.getByRole("combobox", { name: "Tier" })).toHaveTextContent(
      "Not fully scored",
    );
    expect(screen.getByRole("combobox", { name: "Score" })).toHaveTextContent(
      "80 and above",
    );
    mocks.search = "";
  });

  it("localizes unknown and unmatched selected company labels", () => {
    mocks.search = "resultsCompany=unknown";
    const { rerender } = render(data(), { ...query, company: "unknown" });
    expect(screen.getByRole("combobox", { name: "Company" })).toHaveTextContent(
      "Company not recorded",
    );
    mocks.search = "resultsCompany=name%3AUnlisted";
    rerender(
      <SourcingResults
        data={data()}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={{ ...query, company: "name:Unlisted" }}
        querySignature={sourcingResultsQuerySignature(
          new URLSearchParams(mocks.search),
        )}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Company" })).toHaveTextContent(
      "Selected company (not in this run)",
    );
    mocks.search = "";
  });

  it("keeps filters and the selected run in page links", () => {
    const state = { ...query, company: "name:Ramp", pageSize: 50 as const };
    mocks.search =
      "reviewRunsBefore=3&resultsCompany=name%3ARamp&resultsPageSize=50";
    render(
      data({
        pagination: {
          page: 1,
          pageSize: 50,
          totalCount: 124,
          totalPages: 3,
          rangeStart: 1,
          rangeEnd: 50,
          hasPrevious: false,
          hasNext: true,
        },
      }),
      state,
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?reviewRunsBefore=3&run=${runId}&thread=${threadId}&resultsPage=2&resultsPageSize=50&resultsCompany=name%3ARamp`,
    );
    expect(screen.getByText("1–50 of 124 candidates")).toBeInTheDocument();
    mocks.search = "";
  });

  it("shows an empty filtered page with controls and whole-run counts", () => {
    const filtered = data({
      rows: [],
      run: { ...run, eligibleCount: 124, scoredCount: 124 },
      pagination: {
        page: 1,
        pageSize: 25,
        totalCount: 0,
        totalPages: 0,
        rangeStart: 0,
        rangeEnd: 0,
        hasPrevious: false,
        hasNext: false,
      },
    });
    expect(filtered.status).toBe("ready");
    if (filtered.status !== "ready") throw new Error("Fixture must be ready.");
    render(
      {
        status: "ready",
        view: filtered.view,
        asOfUtc: "2026-01-15",
        review: reviewReady({
          undecidedCount: 60,
          approvedCount: 0,
          rejectedCount: 0,
          readyCount: 0,
        }),
        requirementLabels: {},
        threadId,
      },
      { ...query, score: "below_50" },
    );
    expect(screen.getByText("No matching candidates")).toBeInTheDocument();
    expect(
      screen.getByText("124 of 124 candidates fully scored"),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Score" })).toBeInTheDocument();
    // The count is a whole-run value, whatever the visible page holds.
    expect(
      screen.getByRole("button", { name: "Run 2 · Sep 18 · 60 undecided" }),
    ).toBeInTheDocument();
  });

  it("keeps repair tied to the full failed run", () => {
    render(
      data({
        run: {
          ...run,
          eligibleCount: 2,
          scoredCount: 1,
          missingCount: 1,
          status: "failed",
          failureCode: "sourcing_scoring_incomplete",
        },
      }),
    );
    expect(
      screen.getByText("1 of 2 candidates fully scored"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Scoring incomplete").length).toBeGreaterThan(0);
    expect(screen.queryByText("Ready to publish")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry scoring" })).toBeEnabled();
  });

  it("polls only a live evaluation and stops after terminal failure", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(
        data({ run: { ...run, status: "evaluating" } }),
      );
      act(() => vi.advanceTimersByTime(2_000));
      expect(mocks.refresh).toHaveBeenCalled();
      mocks.refresh.mockClear();
      rerender(
        <SourcingResults
          data={data({ run: { ...run, status: "failed" } })}
          reviewRuns={noOtherRuns}
          roleId={roleId}
          query={query}
          querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
        />,
      );
      act(() => vi.advanceTimersByTime(4_000));
      expect(mocks.refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not carry a queued repair fence onto another run", async () => {
    const jobId = "88888888-8888-4888-8888-888888888888";
    const failed = {
      ...run,
      eligibleCount: 2,
      scoredCount: 1,
      missingCount: 1,
      evaluationJobId: jobId,
      status: "failed",
      failureCode: "sourcing_scoring_incomplete",
    };
    mocks.requestSourcingRunRescoreAction.mockResolvedValueOnce({
      status: "queued",
      jobId,
      runId,
      expectedEvaluationJobId: jobId,
    });
    const { rerender } = render(data({ run: failed }));
    const retry = screen.getByRole("button", { name: "Retry scoring" });
    await act(async () => fireEvent.submit(retry.closest("form")!));
    expect(retry).toBeDisabled();
    rerender(
      <SourcingResults
        data={data({ run: { ...failed, id: idsOtherRun } })}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
      />,
    );
    expect(screen.getByRole("button", { name: "Retry scoring" })).toBeEnabled();
  });

  it("permits retry after the successor evaluation fails, and stops polling", async () => {
    const oldJob = "88888888-8888-4888-8888-888888888888";
    const newJob = "99999999-9999-4999-8999-999999999999";
    const failed = {
      ...run,
      eligibleCount: 2,
      scoredCount: 1,
      missingCount: 1,
      evaluationJobId: oldJob,
      status: "failed",
      failureCode: "sourcing_scoring_incomplete",
    };
    mocks.requestSourcingRunRescoreAction.mockResolvedValueOnce({
      status: "queued",
      jobId: newJob,
      runId,
      expectedEvaluationJobId: oldJob,
    });
    const { rerender } = render(data({ run: failed }));
    const retry = screen.getByRole("button", { name: "Retry scoring" });
    await act(async () => fireEvent.submit(retry.closest("form")!));
    expect(retry).toBeDisabled();
    rerender(
      <SourcingResults
        data={data({ run: { ...failed, evaluationJobId: newJob } })}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
      />,
    );
    expect(screen.getByRole("button", { name: "Retry scoring" })).toBeEnabled();
    vi.useFakeTimers();
    try {
      act(() => vi.advanceTimersByTime(4_000));
      expect(mocks.refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes a clamped page into the URL without a navigation, but ignores stale URL state", () => {
    mocks.search = `run=${runId}&resultsPage=99&reviewRunsBefore=3`;
    const state = { ...query, page: 99 };
    const { rerender } = render(
      data({
        pagination: {
          page: 5,
          pageSize: 25,
          totalCount: 124,
          totalPages: 5,
          rangeStart: 101,
          rangeEnd: 124,
          hasPrevious: true,
          hasNext: false,
        },
      }),
      state,
    );
    expect(replaceState).toHaveBeenCalledWith(
      null,
      "",
      `/roles/${roleId}/sourcing?run=${runId}&reviewRunsBefore=3&resultsPage=5`,
    );
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    replaceState.mockClear();
    mocks.search = `run=${runId}&resultsPage=4&reviewRunsBefore=3`;
    rerender(
      <SourcingResults
        data={data()}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={state}
        querySignature={sourcingResultsQuerySignature(
          new URLSearchParams(`run=${runId}&resultsPage=99&reviewRunsBefore=3`),
        )}
      />,
    );
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("writes the canonical URL once, and not again after the live URL catches up", () => {
    const pinned = "22222222-2222-4222-8222-222222222222";
    mocks.search = `run=${pinned}`;
    const { rerender } = render(data());
    expect(replaceState).toHaveBeenCalledOnce();

    mocks.search = `run=${runId}`;
    rerender(
      <SourcingResults
        data={data()}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(
          new URLSearchParams(`run=${pinned}`),
        )}
      />,
    );
    expect(replaceState).toHaveBeenCalledOnce();
  });

  it("leaves the URL alone while a move to the other step is on its way", () => {
    mocks.search = "run=22222222-2222-4222-8222-222222222222";
    renderWithIntl(
      <StepNavigationPendingContext value={{ current: true }}>
        <SourcingResults
          data={data()}
          reviewRuns={noOtherRuns}
          roleId={roleId}
          query={query}
          querySignature={sourcingResultsQuerySignature(
            new URLSearchParams(mocks.search),
          )}
        />
      </StepNavigationPendingContext>,
    );

    expect(replaceState).not.toHaveBeenCalled();
  });

  it("writes the loaded run over a removed run pin without a navigation", () => {
    mocks.search =
      "run=22222222-2222-4222-8222-222222222222&reviewRunsBefore=3";
    render(data());
    expect(replaceState).toHaveBeenCalledWith(
      null,
      "",
      `/roles/${roleId}/sourcing?run=${runId}&reviewRunsBefore=3`,
    );
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("keeps the open candidate and the step when it replaces a clamped page (PRO-357)", () => {
    const candidate = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    mocks.search = `step=review&candidate=${candidate}&run=${runId}&resultsPage=99`;
    render(
      data({
        pagination: {
          page: 5,
          pageSize: 25,
          totalCount: 124,
          totalPages: 5,
          rangeStart: 101,
          rangeEnd: 124,
          hasPrevious: true,
          hasNext: false,
        },
      }),
      { ...query, page: 99 },
    );
    expect(replaceState).toHaveBeenCalledWith(
      null,
      "",
      `/roles/${roleId}/sourcing?step=review&candidate=${candidate}&run=${runId}&resultsPage=5`,
    );
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("drops the open candidate when it replaces a removed run pin (PRO-357)", () => {
    mocks.search = `step=review&candidate=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&run=22222222-2222-4222-8222-222222222222`;
    render(data());
    expect(replaceState).toHaveBeenCalledWith(
      null,
      "",
      `/roles/${roleId}/sourcing?step=review&run=${runId}`,
    );
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("shows unavailable and no-run states", () => {
    const { rerender } = render({ status: "unavailable" });
    expect(
      screen.getByText("Results aren't available right now"),
    ).toBeInTheDocument();
    rerender(
      <SourcingResults
        data={{
          status: "ready",
          view: { outcome: "no_completed_run" },
          review: { status: "unavailable" },
          requirementLabels: {},
          threadId,
          asOfUtc: "2026-01-15",
        }}
        reviewRuns={otherRunsLoaded}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
      />,
    );
    expect(screen.getByText("No candidates yet")).toBeInTheDocument();
    // The Role's other unfinished runs stay reachable from a chat with no run.
    expect(
      screen.getByRole("button", { name: "Choose a run" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /to Outreach/u })).toBeNull();
  });
});

describe("SourcingResults inline review (PRO-329)", () => {
  const reviewableRow = { ...row, review: reviewRow(row.resultId) };
  const decidedDecision = {
    action: "approve" as const,
    actorDisplayName: "Synthetic Operator",
    actorMemberId: "77777777-7777-4777-8777-777777777777",
    note: null,
    occurredAt: "2026-09-21T12:00:00.000Z",
    reasonText: null,
  };

  beforeEach(() => {
    mocks.search = "";
    mocks.push.mockClear();
    mocks.refresh.mockClear();
    mocks.approve.mockReset();
    mocks.reject.mockReset();
  });

  it("shows the run picker and Send to Outreach from the review facet", () => {
    render(data({ rows: [reviewableRow] }));
    expect(
      screen.getByRole("button", { name: /· 2 undecided$/u }),
    ).toHaveTextContent("Run 2 · Sep 18 · 2 undecided");
    expect(
      screen.getByRole("link", { name: "Send 1 to Outreach" }),
    ).toHaveAttribute("href", `/roles/${roleId}/outreach`);
    expect(screen.queryByRole("link", { name: /Review/u })).toBeNull();
    expect(screen.queryByText(/approved/u)).toBeNull();
  });

  it("offers no Outreach link when no candidate of the run is ready", () => {
    render(data({ rows: [reviewableRow] }, {}, reviewReady({ readyCount: 0 })));
    expect(
      screen.getByRole("button", { name: /· 2 undecided$/u }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /to Outreach/u })).toBeNull();
  });

  it("lists the other unfinished runs under the picker, each opening on Review in its chat", async () => {
    render(data({ rows: [reviewableRow] }), query, otherRunsLoaded);
    fireEvent.click(screen.getByRole("button", { name: /^Run 2 · / }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Run 2 · Sep 18 · 2 undecided",
      "Run 1 · Sep 10 · 5 undecided · Chat: Fintech ICs",
    ]);
    expect(items[1]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${otherChat}&run=${otherRun.runId}`,
    );
  });

  it("reports unavailable saved runs without hiding the candidates", () => {
    render(data({ rows: [reviewableRow] }), query, { status: "unavailable" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saved review runs aren't available right now",
    );
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Run 2 · / }),
    ).toBeInTheDocument();
  });

  it("adds a Decision column and offers Approve and Reject on a reviewable row only", () => {
    render(
      data({
        rows: [
          reviewableRow,
          {
            ...row,
            fullName: "Dana Duplicate",
            resultId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            review: reviewRow("dddddddd-dddd-4ddd-8ddd-dddddddddddd", {
              reviewable: false,
              unavailableReason: "suppressed",
            }),
          },
          {
            ...row,
            fullName: "No Facet",
            resultId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          },
        ],
      }),
    );
    expect(
      screen.getByRole("columnheader", { name: "Decision" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Reject" })).toHaveLength(1);
  });

  it("shows a stored decision in place of the controls", () => {
    render(
      data({
        rows: [
          {
            ...row,
            review: reviewRow(row.resultId, {
              decision: decidedDecision,
              reviewable: false,
              reviewDisposition: "approved",
              unavailableReason: "already_decided",
            }),
          },
        ],
      }),
    );
    expect(screen.getByText("Approved")).toBeInTheDocument();
    expect(
      screen.getByText("by Synthetic Operator · Sep 21, 2026"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("shows the stored decision after a confirmed Approve without a second refresh or a navigation", async () => {
    mocks.approve.mockResolvedValue({
      status: "success",
      decision: decidedDecision,
    });
    render(data({ rows: [reviewableRow] }));
    await approveThroughDialog(screen.getByRole("button", { name: "Approve" }));
    expect(screen.getByText("Approved")).toBeInTheDocument();
    // The action revalidates the Role's layout and its response carries the
    // fresh page, so a second round trip would only repeat it.
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("narrows by Decision, restarting at page one and pinning the run", async () => {
    mocks.search = `run=${runId}&resultsPage=2`;
    render(data({ rows: [reviewableRow] }), { ...query, page: 2 });
    const trigger = screen.getByRole("combobox", { name: "Decision" });
    expect(trigger).toHaveTextContent("All");
    await act(async () => {
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
    });
    const undecided = await screen.findByRole("option", { name: "Undecided" });
    await act(async () => {
      undecided.focus();
      fireEvent.keyDown(undecided, { key: "Enter" });
    });
    expect(mocks.push).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsReview=undecided`,
      { scroll: false },
    );
  });

  it("restores a Decision filter from the URL and offers Clear", () => {
    render(data({ rows: [reviewableRow] }), { ...query, review: "undecided" });
    expect(
      screen.getByRole("combobox", { name: "Decision" }),
    ).toHaveTextContent("Undecided");
    expect(
      screen.getByRole("button", { name: "Clear filters" }),
    ).toBeInTheDocument();
  });

  it("explains an inactive Role once and offers no control anywhere", () => {
    render(
      data(
        {
          rows: [
            {
              ...row,
              review: reviewRow(row.resultId, {
                reviewable: false,
                unavailableReason: "role_inactive",
              }),
            },
          ],
        },
        {},
        reviewReady({ roleActive: false }),
      ),
    );
    expect(screen.getByText("Role not active")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("links an unapproved Role Brain to the Role overview", () => {
    render(
      data(
        { rows: [reviewableRow] },
        {},
        reviewReady({ roleBrainApproved: false }),
      ),
    );
    expect(screen.getByText("Role Brain not approved")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open the Role overview" }),
    ).toHaveAttribute("href", `/roles/${roleId}`);
  });

  it("links a superseded run to the newest run of the chat", () => {
    render(
      data({ rows: [reviewableRow] }, {}, reviewReady({ runSuperseded: true })),
    );
    expect(screen.getByText("This run has newer results")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Go to the newest run" }),
    ).toHaveAttribute("href", `/roles/${roleId}/sourcing?thread=${threadId}`);
  });

  it("keeps the table and says controls are unavailable when the review read failed", () => {
    render(data({ rows: [row] }, {}, { status: "unavailable" }));
    expect(
      screen.getByText("Review controls aren't available right now"),
    ).toBeInTheDocument();
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    // With no count to show, the picker names the run alone.
    expect(screen.getByRole("button", { name: "Run 2" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /to Outreach/u })).toBeNull();
  });

  it("shows neither the counts nor the alert while a run is still evaluating", () => {
    render(
      data(
        {
          rows: [reviewableRow],
          run: { ...run, status: "evaluating", completedAt: null },
        },
        {},
        { status: "unavailable" },
      ),
    );
    expect(
      screen.queryByText("Review controls aren't available right now"),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Run 2" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /to Outreach/u })).toBeNull();
  });
});

describe("SourcingResults card view (PRO-331)", () => {
  const noEvidence = {
    invalidWithinLimitCount: 0,
    omittedByLimitCount: 0,
    receivedCount: 0,
  };
  const cardRow = {
    ...row,
    review: reviewRow(row.resultId, {
      profile: {
        profile: {
          collectionEvidence: {
            currentEmployment: noEvidence,
            pastEmployment: noEvidence,
            schools: noEvidence,
          },
          currentCompanyName: "Ramp",
          currentEmployment: [
            {
              employerName: "Ramp",
              endDate: null,
              startDate: { precision: "month" as const, value: "2024-07" },
              title: "Founding AE",
            },
          ],
          currentTitle: "Founding AE",
          fullName: "Jane Doe",
          headline: "Sales leader",
          linkedinUrl: "https://www.linkedin.com/in/jane-doe",
          location: "New York",
          pastEmployment: [],
          photoUrl: null,
          richerDetailsSaved: true,
          schools: [
            {
              degree: "BA",
              degreeTruncated: false,
              description: null,
              descriptionTruncated: false,
              endDate: { precision: "year" as const, value: "2021" },
              location: null,
              locationTruncated: false,
              name: "Baruch College",
              startDate: { precision: "year" as const, value: "2017" },
            },
          ],
        },
        schemaVersion: 4,
        status: "loaded" as const,
      },
    }),
  };
  const cardQuery = { ...query, view: "cards" as const };
  const decidedDecision = {
    action: "approve" as const,
    actorDisplayName: "Synthetic Operator",
    actorMemberId: "77777777-7777-4777-8777-777777777777",
    note: null,
    occurredAt: "2026-09-21T12:00:00.000Z",
    reasonText: null,
  };

  beforeEach(() => {
    mocks.search = "";
    mocks.push.mockClear();
    mocks.refresh.mockClear();
    mocks.approve.mockReset();
    mocks.reject.mockReset();
  });

  it("offers Table and Cards with Table pressed by default", () => {
    render(data());
    expect(screen.getByRole("group", { name: "View" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Table" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Cards" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("navigates to the card view keeping run, chat, page and filters", async () => {
    mocks.search = `run=${runId}&resultsPage=2&resultsReview=undecided`;
    render(data({ rows: [cardRow] }), {
      ...query,
      page: 2,
      review: "undecided",
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cards" }));
    });
    expect(mocks.push).toHaveBeenCalledOnce();
    expect(mocks.push).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsPage=2&resultsReview=undecided&resultsView=cards`,
      { scroll: false },
    );
  });

  it("ignores a press on the pressed view", async () => {
    render(data());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Table" }));
    });
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("renders the page as cards with the shared tabs, filters, counts and pagination", () => {
    render(data({ rows: [cardRow] }), cardQuery);
    expect(
      screen.getByRole("article", { name: "Jane Doe" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Cards" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("combobox", { name: "Decision" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1–1 of 1 candidates")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Run 2 · Sep 18 · 2 undecided" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Recent experience" }),
    ).toBeInTheDocument();
  });

  it("returns to the table from the card view", async () => {
    mocks.search = `run=${runId}&resultsView=cards`;
    render(data({ rows: [cardRow] }), cardQuery);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Table" }));
    });
    expect(mocks.push).toHaveBeenCalledOnce();
    expect(mocks.push).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}`,
      { scroll: false },
    );
  });

  it("approves from a card without a second refresh", async () => {
    mocks.approve.mockResolvedValue({
      status: "success",
      decision: decidedDecision,
    });
    render(data({ rows: [cardRow] }), cardQuery);
    await approveThroughDialog(screen.getByRole("button", { name: "Approve" }));
    expect(screen.getByText("Approved")).toBeInTheDocument();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("shows the empty state in the card view", () => {
    render(
      data({
        pagination: {
          hasNext: false,
          hasPrevious: false,
          page: 1,
          pageSize: 25,
          rangeEnd: 0,
          rangeStart: 0,
          totalCount: 0,
          totalPages: 0,
        },
        rows: [],
      }),
      cardQuery,
    );
    expect(screen.getByText("No candidates found")).toBeInTheDocument();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("shows the unavailable alert and no control in the card view when the review read failed", () => {
    render(data({ rows: [row] }, {}, { status: "unavailable" }), cardQuery);
    expect(
      screen.getByText("Review controls aren't available right now"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("article", { name: "Jane Doe" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Profile details aren't available right now"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

describe("SourcingResults checklist runs (S1, PRO-300)", () => {
  const checklistRun = Object.freeze({
    ...run,
    judgementCriteriaCount: 0,
    kind: "checklist" as const,
    matchCount: 2,
    nearMissCount: 1,
    hiddenCount: 3,
  });
  const checklistRow = Object.freeze({
    ...row,
    resultId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    fullName: "Casey Match",
    evaluationKind: "checklist" as const,
    evaluatedScore: null,
    tier: 1,
    band: "match" as const,
    checklistEvidence: {
      evaluatorVersion: 1,
      schemaVersion: 6 as const,
      closeness: 1,
      judgement: { state: "none" as const },
      requirements: [
        {
          id: "worked-at-ramp",
          status: "pass" as const,
          closeness: 1,
          evidence: {
            definitionId: null,
            employer: "Ramp",
            growthMeasured: null,
            growthPctPerYear: null,
            ageBasis: null,
            companyHeadcount: null,
            companyRoundOn: null,
            companyStage: null,
            estimatedAge: null,
            graduationYear: null,
            inferredGender: null,
            stageMeasured: null,
            years: null,
            months: null,
            promotions: null,
            truncated: null,
          },
          judgement: null,
        },
        {
          id: "unknown-requirement",
          status: "unverified" as const,
          closeness: null,
          evidence: {
            definitionId: null,
            employer: null,
            growthMeasured: null,
            growthPctPerYear: null,
            ageBasis: null,
            companyHeadcount: null,
            companyRoundOn: null,
            companyStage: null,
            estimatedAge: null,
            graduationYear: null,
            inferredGender: null,
            stageMeasured: null,
            years: null,
            months: null,
            promotions: null,
            truncated: true,
          },
          judgement: null,
        },
      ],
    },
    displayedScore: 90,
  });
  const requirementLabels = Object.freeze({
    "worked-at-ramp": "Worked at Ramp",
  });

  it("renders Matches/Near misses tabs with run-wide counts and hides the Tier filter", () => {
    render(
      data({ rows: [checklistRow], run: checklistRun }, requirementLabels),
    );
    expect(
      screen.getByRole("tab", { name: "Matches (2)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Near misses (1)" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Tier" }),
    ).not.toBeInTheDocument();
  });

  it("shows the checklist summary line with match/near-miss/hidden counts", () => {
    render(
      data({ rows: [checklistRow], run: checklistRun }, requirementLabels),
    );
    expect(
      screen.getByText("Run 2 · 2 matches · 1 near misses · 3 hidden"),
    ).toBeInTheDocument();
  });

  it("shows Score and Why columns in place of Match/Tier/Reason", () => {
    render(
      data({ rows: [checklistRow], run: checklistRun }, requirementLabels),
    );
    expect(
      screen.getByRole("columnheader", { name: "Score" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Why" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("columnheader", { name: "Tier" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("90")).toBeInTheDocument();
    expect(screen.getByText("Worked at Ramp · Met")).toBeInTheDocument();
    // A requirement id the current strategy no longer carries falls back to
    // the raw id, never colour alone.
    expect(
      screen.getByText("unknown-requirement · Not known"),
    ).toBeInTheDocument();
  });

  describe("figures each requirement was decided on (PRO-313)", () => {
    const emptyDetail = {
      ageBasis: null,
      companyHeadcount: null,
      companyRoundOn: null,
      companyStage: null,
      definitionId: null,
      employer: null,
      estimatedAge: null,
      graduationYear: null,
      growthMeasured: null,
      growthPctPerYear: null,
      inferredGender: null,
      months: null,
      promotions: null,
      stageMeasured: null,
      truncated: null,
      years: null,
    };
    const evidenceDetail = (overrides: Record<string, unknown>) => ({
      ...emptyDetail,
      ...overrides,
    });
    const renderChip = (
      detail: Record<string, unknown>,
      status: "fail" | "near" | "pass" | "unverified" = "pass",
    ) => {
      const evidenceRow = {
        ...checklistRow,
        checklistEvidence: {
          ...checklistRow.checklistEvidence,
          requirements: [
            {
              closeness: status === "unverified" ? null : 1,
              evidence: evidenceDetail(detail),
              id: "attribute",
              judgement: null,
              status,
            },
          ],
        },
      };
      return render(
        data(
          { rows: [evidenceRow], run: checklistRun },
          { attribute: "Attribute" },
        ),
      );
    };

    it.each([
      [
        "a lower bound from the first job",
        { ageBasis: "first_job", estimatedAge: 29, truncated: true },
        "at least 29 · from first job",
      ],
      [
        "an age from a graduation already past",
        { ageBasis: "degree_end", estimatedAge: 24, graduationYear: 2020 },
        "about 24 · graduated 2020",
      ],
      [
        "an age from a graduation still ahead",
        { ageBasis: "degree_start", estimatedAge: 20, graduationYear: 2099 },
        "about 20 · graduates 2099",
      ],
      [
        "an age from degree dates alone",
        { ageBasis: "degree_end", estimatedAge: 24 },
        "about 24 · from degree dates",
      ],
      [
        "an age from high school dates",
        { ageBasis: "high_school", estimatedAge: 24 },
        "about 24 · from high school dates",
      ],
      [
        "an age from the first job",
        { ageBasis: "first_job", estimatedAge: 29 },
        "about 29 · from first job",
      ],
      ["an age with no stated basis", { estimatedAge: 24 }, "about 24"],
      [
        "a graduation year already past",
        { graduationYear: 2020 },
        "Graduated 2020",
      ],
      [
        "a graduation year still ahead",
        { graduationYear: 2099 },
        "Graduates 2099",
      ],
      [
        "a female inference",
        { inferredGender: "female" },
        "Likely female · from first name",
      ],
      [
        "a male inference",
        { inferredGender: "male" },
        "Likely male · from first name",
      ],
      [
        "a stage and headcount read while there",
        {
          companyHeadcount: 120,
          companyStage: "series_c",
          stageMeasured: "while_there",
        },
        "Series C while there · 120 people while there",
      ],
      [
        "a stage and headcount read today",
        {
          companyHeadcount: 120,
          companyStage: "series_c",
          stageMeasured: "today",
        },
        "Series C today · 120 people today",
      ],
      [
        "a stage alone",
        { companyStage: "series_c", stageMeasured: "while_there" },
        "Series C while there",
      ],
      [
        "a headcount alone",
        { companyHeadcount: 120, stageMeasured: "today" },
        "120 people today",
      ],
      [
        "both figures with no provenance",
        { companyHeadcount: 120, companyStage: "series_c" },
        "Series C · 120 people",
      ],
      [
        "an age and a gender together",
        {
          ageBasis: "degree_end",
          estimatedAge: 24,
          inferredGender: "female",
        },
        "about 24 · from degree dates · Likely female · from first name",
      ],
    ])("shows %s", (_name, detail, caption) => {
      renderChip(detail);
      expect(screen.getByText("Attribute · Met")).toBeInTheDocument();
      expect(screen.getByText(caption)).toBeInTheDocument();
    });

    it("keeps the figures beside a failing gender requirement and a near age", () => {
      renderChip({ inferredGender: "male" }, "fail");
      expect(screen.getByText("Attribute · Not met")).toBeInTheDocument();
      expect(
        screen.getByText("Likely male · from first name"),
      ).toBeInTheDocument();
    });

    it("shows a lower bound beside an unverified requirement as Not known", () => {
      renderChip(
        { ageBasis: "first_job", estimatedAge: 29, truncated: true },
        "unverified",
      );
      expect(screen.getByText("Attribute · Not known")).toBeInTheDocument();
      expect(
        screen.getByText("at least 29 · from first job"),
      ).toBeInTheDocument();
    });

    it("shows no caption when every figure is null", () => {
      renderChip({}, "unverified");
      expect(screen.getByText("Attribute · Not known")).toBeInTheDocument();
      expect(document.querySelectorAll("li > p.type-caption")).toHaveLength(0);
    });

    it("keeps today's growth text and adds the stage beneath it", () => {
      renderChip({
        companyStage: "series_c",
        growthMeasured: "while_there",
        growthPctPerYear: 30,
        stageMeasured: "while_there",
      });
      expect(
        screen.getByText("Attribute · Met · +30%/yr while there"),
      ).toBeInTheDocument();
      expect(screen.getByText("Series C while there")).toBeInTheDocument();
    });

    it("renders a growth-only detail exactly as before", () => {
      renderChip({ growthMeasured: "today", growthPctPerYear: 12 });
      expect(
        screen.getByText("Attribute · Met · +12%/yr measured today"),
      ).toBeInTheDocument();
      expect(document.querySelectorAll("li > p.type-caption")).toHaveLength(0);
    });

    describe("funding round figures (PRO-318)", () => {
      it.each<
        [
          string,
          Record<string, unknown>,
          "fail" | "near" | "pass",
          string,
          string,
        ]
      >([
        [
          "a wanted round in the window",
          { companyRoundOn: "2026-03-15", companyStage: "series_c" },
          "pass",
          "Attribute · Met",
          "Raised Series C · Mar 2026",
        ],
        [
          "a wanted round in the grace band",
          { companyRoundOn: "2025-07-20", companyStage: "series_c" },
          "near",
          "Attribute · Near",
          "Raised Series C · Jul 2025",
        ],
        [
          "an untyped or post-IPO equity round",
          { companyRoundOn: "2026-03-15" },
          "pass",
          "Attribute · Met",
          "Raised Mar 2026",
        ],
        [
          "an IPO in the window",
          { companyRoundOn: "2026-03-15", companyStage: "ipo" },
          "pass",
          "Attribute · Met",
          "Went public · Mar 2026",
        ],
        [
          "a newest round that is too old",
          { companyRoundOn: "2023-06-30", companyStage: "series_b" },
          "fail",
          "Attribute · Not met",
          "Last raised Series B · Jun 2023",
        ],
        [
          "a newest round inside the window but below the wanted stage",
          { companyRoundOn: "2026-03-15", companyStage: "series_b" },
          "fail",
          "Attribute · Not met",
          "Last raised Series B · Mar 2026",
        ],
        [
          "a newest round with no stage",
          { companyRoundOn: "2023-06-01" },
          "fail",
          "Attribute · Not met",
          "Last raised Jun 2023",
        ],
        [
          "a newest round at the Growth stage",
          { companyRoundOn: "2025-06-15", companyStage: "growth" },
          "fail",
          "Attribute · Not met",
          "Last raised Growth · Jun 2025",
        ],
        [
          "an old IPO as the newest round",
          { companyRoundOn: "2015-05-01", companyStage: "ipo" },
          "fail",
          "Attribute · Not met",
          "Went public · May 2015",
        ],
        [
          "a round dated after today",
          { companyRoundOn: "2099-01-20", companyStage: "series_c" },
          "pass",
          "Attribute · Met",
          "Raised Series C · Jan 2099",
        ],
        [
          "the first day of a month, in UTC",
          { companyRoundOn: "2026-03-01", companyStage: "series_c" },
          "pass",
          "Attribute · Met",
          "Raised Series C · Mar 2026",
        ],
        [
          "the last day of a month, in UTC",
          { companyRoundOn: "2025-12-31", companyStage: "series_c" },
          "pass",
          "Attribute · Met",
          "Raised Series C · Dec 2025",
        ],
      ])("shows %s", (_name, detail, status, badge, caption) => {
        renderChip(detail, status);
        expect(screen.getByText(badge)).toBeInTheDocument();
        expect(screen.getByText(caption)).toBeInTheDocument();
      });

      it("keeps today's text when another operand failed and no round is written", () => {
        renderChip({ companyHeadcount: 120, stageMeasured: "today" }, "fail");
        expect(screen.getByText("Attribute · Not met")).toBeInTheDocument();
        expect(screen.getByText("120 people today")).toBeInTheDocument();
        expect(screen.queryByText(/raised/iu)).toBeNull();
      });

      it("shows no round for an unverified requirement with no funding record", () => {
        renderChip({}, "unverified");
        expect(screen.getByText("Attribute · Not known")).toBeInTheDocument();
        expect(screen.queryByText(/raised/iu)).toBeNull();
        expect(document.querySelectorAll("li > p.type-caption")).toHaveLength(
          0,
        );
      });

      it("does not print a round's stage as a held stage", () => {
        renderChip({ companyRoundOn: "2026-03-15", companyStage: "series_c" });
        expect(
          screen.getByText("Raised Series C · Mar 2026"),
        ).toBeInTheDocument();
        expect(screen.queryByText("Series C", { exact: true })).toBeNull();
        expect(screen.queryByText(/while there|today/u)).toBeNull();
      });

      it("keeps growth in the badge beside a round caption", () => {
        renderChip({
          companyRoundOn: "2026-03-15",
          companyStage: "series_c",
          growthMeasured: "while_there",
          growthPctPerYear: 30,
        });
        expect(
          screen.getByText("Attribute · Met · +30%/yr while there"),
        ).toBeInTheDocument();
        expect(
          screen.getByText("Raised Series C · Mar 2026"),
        ).toBeInTheDocument();
      });

      it("drops the caption and the stage for a value that is not a calendar day", () => {
        renderChip({ companyRoundOn: "2026-3-5", companyStage: "series_c" });
        expect(screen.getByText("Attribute · Met")).toBeInTheDocument();
        expect(screen.queryByText(/Series C/u)).toBeNull();
        expect(screen.queryByText(/Invalid/u)).toBeNull();
        expect(document.querySelectorAll("li > p.type-caption")).toHaveLength(
          0,
        );
      });
    });
  });

  it("navigates to the near_miss band and clears any stale tier on tab click", () => {
    render(
      data({ rows: [checklistRow], run: checklistRun }, requirementLabels),
      { ...query, band: "match" },
    );
    fireEvent.click(screen.getByRole("tab", { name: "Near misses (1)" }));
    expect(mocks.push).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsBand=near_miss`,
      { scroll: false },
    );
  });

  describe("judgement-bearing checklist runs (S6, PRO-305)", () => {
    const judgedEvidence = (
      state: "complete" | "unavailable",
      judgement: {
        explanation: string;
        verdict: "met" | "not" | "not_enough_evidence" | "partly";
      } | null,
      status: "near" | "pass" | "pending_judgement" | "unverified",
    ) => ({
      evaluatorVersion: 1,
      schemaVersion: 6 as const,
      closeness: 1,
      judgement: { state },
      requirements: [
        {
          id: "payments-infra",
          status,
          closeness: null,
          evidence: {
            definitionId: null,
            employer: null,
            growthMeasured: null,
            growthPctPerYear: null,
            ageBasis: null,
            companyHeadcount: null,
            companyRoundOn: null,
            companyStage: null,
            estimatedAge: null,
            graduationYear: null,
            inferredGender: null,
            stageMeasured: null,
            years: null,
            months: null,
            promotions: null,
            truncated: null,
          },
          judgement,
        },
      ],
    });
    const labels = Object.freeze({
      "payments-infra": "Has worked on payments infrastructure",
    });
    const judgedRun = Object.freeze({
      ...checklistRun,
      judgementCriteriaCount: 1,
    });

    it("shows a judged chip with the verdict as text and the judge's sentence visible", () => {
      render(
        data(
          {
            rows: [
              {
                ...checklistRow,
                checklistEvidence: judgedEvidence(
                  "complete",
                  {
                    explanation: "Built the card-issuing ledger at Ramp.",
                    verdict: "met",
                  },
                  "pass",
                ),
              },
            ],
            run: judgedRun,
          },
          labels,
        ),
      );
      expect(
        screen.getByText("Has worked on payments infrastructure · Met"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Built the card-issuing ledger at Ramp."),
      ).toBeInTheDocument();
    });

    it.each([
      ["partly", "near", "Partly met"],
      ["not_enough_evidence", "unverified", "Not enough evidence"],
    ] as const)("names a %s verdict in words", (verdict, status, words) => {
      render(
        data(
          {
            rows: [
              {
                ...checklistRow,
                checklistEvidence: judgedEvidence(
                  "complete",
                  { explanation: "Profile is thin here.", verdict },
                  status,
                ),
              },
            ],
            run: judgedRun,
          },
          labels,
        ),
      );
      expect(
        screen.getByText(`Has worked on payments infrastructure · ${words}`),
      ).toBeInTheDocument();
    });

    it("reads an unresolved judgement requirement on a not-fully-scored row as Not judged, with the shared marker", () => {
      render(
        data(
          {
            rows: [
              {
                ...checklistRow,
                notFullyScored: true,
                checklistEvidence: judgedEvidence(
                  "unavailable",
                  null,
                  "pending_judgement",
                ),
              },
            ],
            run: judgedRun,
          },
          labels,
        ),
      );
      expect(
        screen.getByText("Has worked on payments infrastructure · Not judged"),
      ).toBeInTheDocument();
      expect(screen.getByText("Not fully scored")).toBeInTheDocument();
    });

    it("shows an awaiting row read-only with Scoring… and a provisional score, and no review link", () => {
      render(
        data(
          {
            rows: [
              {
                ...checklistRow,
                candidacyId: null,
                checklistEvidence: null,
                displayedScore: 71.5,
                eligibility: "awaiting_judgement" as const,
                fullyScored: false,
                scoringState: "pending" as const,
              },
            ],
            run: {
              ...judgedRun,
              pendingJudgementCount: 1,
              status: "evaluating",
            },
          },
          labels,
        ),
      );
      // Why chip, status cell and summary note all read Scoring….
      expect(screen.getAllByText("Scoring…").length).toBeGreaterThanOrEqual(2);
      expect(
        screen.getByText("71.5 · provisional, AI check pending"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          /1 still being checked by AI, so these counts are provisional/u,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /review/iu })).toBeNull();
    });

    it("hides Retry scoring for a checklist run that failed scoring", () => {
      render(
        data(
          {
            rows: [checklistRow],
            run: {
              ...judgedRun,
              failureCode: "sourcing_scoring_incomplete",
              status: "failed",
            },
          },
          labels,
        ),
      );
      expect(
        screen.queryByRole("button", { name: "Retry scoring" }),
      ).toBeNull();
    });
  });

  it("renders a legacy run's table exactly as before, with no band tabs", () => {
    render(data());
    expect(screen.queryByRole("tab", { name: /Matches/ })).toBeNull();
    expect(
      screen.getByRole("columnheader", { name: "Match" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Tier" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Why" })).toBeNull();
  });
});

describe("SourcingResults verdict corrections (PRO-347)", () => {
  const criterionId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const preferenceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
  const labels = Object.freeze({
    "payments-infra": "Has worked on payments infrastructure",
  });
  const judgedRun = Object.freeze({
    ...run,
    judgementCriteriaCount: 1,
    kind: "checklist" as const,
    matchCount: 1,
  });
  const evidence = {
    evaluatorVersion: 1,
    schemaVersion: 6 as const,
    closeness: 1,
    judgement: { state: "complete" as const },
    requirements: [
      {
        id: "payments-infra",
        status: "pass" as const,
        closeness: 1,
        evidence: {
          definitionId: null,
          employer: null,
          growthMeasured: null,
          growthPctPerYear: null,
          ageBasis: null,
          companyHeadcount: null,
          companyRoundOn: null,
          companyStage: null,
          estimatedAge: null,
          graduationYear: null,
          inferredGender: null,
          stageMeasured: null,
          years: null,
          months: null,
          promotions: null,
          truncated: null,
        },
        judgement: {
          explanation: "Built the card-issuing ledger at Ramp.",
          verdict: "met" as const,
        },
      },
    ],
  };
  const criteria = [
    {
      criterionEvaluationId: criterionId,
      requirementId: "payments-infra",
      role: "requirement" as const,
      judgeVerdict: "met" as const,
      correction: null,
    },
    {
      criterionEvaluationId: preferenceId,
      requirementId: null,
      role: "preference" as const,
      judgeVerdict: "met" as const,
      correction: null,
    },
  ];
  const judgedRow = (
    overrides: Partial<NonNullable<SourcingResultsRowView["review"]>> = {},
  ) => ({
    ...row,
    band: "match" as const,
    checklistEvidence: evidence,
    evaluationKind: "checklist" as const,
    review: reviewRow(row.resultId, { criteria, ...overrides }),
  });
  const decision = {
    action: "approve" as const,
    actorDisplayName: "Synthetic Operator",
    actorMemberId: "77777777-7777-4777-8777-777777777777",
    note: null,
    occurredAt: "2026-09-21T12:00:00.000Z",
    reasonText: "Strong trajectory",
  };
  const disagree = () =>
    screen.getByRole("button", {
      name: "Disagree with the verdict for Has worked on payments infrastructure",
    });

  beforeEach(() => {
    mocks.search = "";
    mocks.push.mockClear();
    mocks.refresh.mockClear();
    mocks.approve.mockReset();
    mocks.reject.mockReset();
  });

  async function openPopover() {
    await act(async () => {
      fireEvent.click(disagree());
    });
    return screen.findByRole("dialog");
  }

  it("offers Disagree beside a judged requirement chip, named for the requirement", () => {
    render(data({ rows: [judgedRow()], run: judgedRun }, labels));
    expect(
      screen.getByText("Has worked on payments infrastructure · Met"),
    ).toBeInTheDocument();
    expect(disagree()).toHaveTextContent("Disagree");
    expect(disagree()).toHaveAttribute("aria-expanded", "false");
  });

  it.each([
    [
      "a decided row",
      { reviewable: false, unavailableReason: "already_decided" as const },
    ],
    [
      "a row that cannot be reviewed",
      { reviewable: false, unavailableReason: "suppressed" as const },
    ],
    ["a row whose facet carried no criteria", { criteria: [] }],
  ])("offers no Disagree on %s", (_label, overrides) => {
    render(data({ rows: [judgedRow(overrides)], run: judgedRun }, labels));
    expect(screen.queryByRole("button", { name: /^Disagree/u })).toBeNull();
  });

  it("opens a labelled form of the three other verdicts and holds a pick as a word beside the chip", async () => {
    render(data({ rows: [judgedRow()], run: judgedRun }, labels));
    const popover = await openPopover();
    expect(
      screen.getByText("Your verdict on Has worked on payments infrastructure"),
    ).toBeInTheDocument();
    expect(popover).toHaveTextContent('The AI judged this "Met"');
    const group = screen.getByRole("group", { name: "Your verdict" });
    expect(
      Array.from(
        group.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      ).map((radio) => radio.labels?.[0]?.textContent),
    ).toEqual(["Partly met", "Not met", "Not enough evidence"]);
    expect(
      screen.getByRole("textbox", { name: "Note (optional)" }),
    ).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Partly met" }));
    });
    expect(screen.getByRole("radio", { name: "Partly met" })).toBeChecked();
    expect(screen.getByText("You: Partly met")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Note (optional)" }),
    ).toBeEnabled();
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it("keeps the pick when the popover closes and names the button Change", async () => {
    render(data({ rows: [judgedRow()], run: judgedRun }, labels));
    await openPopover();
    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Not met" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("You: Not met")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Change your verdict for Has worked on payments infrastructure",
      }),
    ).toHaveTextContent("Change");
  });

  it("clears a pick", async () => {
    render(data({ rows: [judgedRow()], run: judgedRun }, labels));
    await openPopover();
    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Not met" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    });
    expect(screen.queryByText("You: Not met")).toBeNull();
    expect(disagree()).toHaveTextContent("Disagree");
  });

  it("sends the pick and its trimmed note with Approve", async () => {
    mocks.approve.mockResolvedValue({ status: "success", decision });
    render(data({ rows: [judgedRow()], run: judgedRun }, labels));
    await openPopover();
    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Partly met" }));
    });
    await act(async () => {
      fireEvent.change(
        screen.getByRole("textbox", { name: "Note (optional)" }),
        { target: { value: "  Only adjacent work.  " } },
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
    });
    await approveThroughDialog(screen.getByRole("button", { name: "Approve" }));
    const submitted = mocks.approve.mock.calls[0]?.[1] as FormData;
    expect(JSON.parse(String(submitted.get("criterionCorrections")))).toEqual([
      {
        criterionEvaluationId: criterionId,
        humanVerdict: "partly",
        note: "Only adjacent work.",
      },
    ]);
    // Decided here: the chip stops offering a change at once.
    expect(
      screen.queryByRole("button", { name: /^Change your verdict/u }),
    ).toBeNull();
    expect(screen.getByText("You: Partly met")).toBeInTheDocument();
  });

  it("sends the pick with Reject too, after Escape closed the form", async () => {
    mocks.reject.mockResolvedValue({
      status: "success",
      decision: { ...decision, action: "reject", reasonText: "Too senior" },
    });
    render(data({ rows: [judgedRow()], run: judgedRun }, labels));
    await openPopover();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("radio", { name: "Not enough evidence" }),
      );
    });
    await act(async () => {
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    const submitted = mocks.reject.mock.calls[0]?.[1] as FormData;
    expect(JSON.parse(String(submitted.get("criterionCorrections")))).toEqual([
      {
        criterionEvaluationId: criterionId,
        humanVerdict: "not_enough_evidence",
        note: null,
      },
    ]);
  });

  it("sends an empty list when the Member agreed with every verdict", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "unavailable" });
    render(data({ rows: [judgedRow()], run: judgedRun }, labels));
    await approveThroughDialog(screen.getByRole("button", { name: "Approve" }));
    const submitted = mocks.approve.mock.calls[0]?.[1] as FormData;
    expect(submitted.get("criterionCorrections")).toBe("[]");
  });

  it("shows a stored correction and its note on a decided row, in words", () => {
    render(
      data(
        {
          rows: [
            judgedRow({
              criteria: [
                {
                  ...criteria[0]!,
                  correction: {
                    humanVerdict: "partly",
                    note: "Only adjacent work.",
                  },
                },
                criteria[1]!,
              ],
              decision,
              reviewable: false,
              reviewDisposition: "approved",
              unavailableReason: "already_decided",
            }),
          ],
          run: judgedRun,
        },
        labels,
      ),
    );
    expect(screen.getByText("Reviewer: Partly met")).toBeInTheDocument();
    expect(
      screen.getByText("Reviewer's note: Only adjacent work."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Disagree/u })).toBeNull();
  });
});
