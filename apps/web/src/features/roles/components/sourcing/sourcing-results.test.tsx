import { act, fireEvent, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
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
  pollHold: vi.fn<(pending: boolean) => void>(),
  statusRun: vi.fn<(registration: unknown) => void>(),
}));
vi.mock("./sourcing-status-poller", () => ({
  useSourcingAddressWriter: () => (url: string) =>
    history.replaceState(null, "", url),
  useSourcingPollHold: (pending: boolean) => mocks.pollHold(pending),
  useSourcingStatusRun: (registration: unknown) =>
    mocks.statusRun(registration),
}));
vi.mock("@/features/roles/sourcing-actions", () => ({
  requestSourcingRunRescoreAction: mocks.requestSourcingRunRescoreAction,
}));
vi.mock("@/features/roles/linkedin-import-actions", () => ({
  importLinkedInProfilesAction: vi.fn(),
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
  parseSourcingResultsPage,
  sourcingResultsQuerySignature,
  type SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { IntlTestProvider, renderWithIntl } from "@/test/render-with-intl";
import { decisionActor } from "./results-test-harness";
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
  source: "crust_search",
};
const otherRunsLoaded: CandidateReviewRunsData = {
  status: "ready",
  result: { outcome: "loaded", runs: [otherRun], hasMore: false },
};

function render(
  dataValue: SourcingResultsData,
  state = query,
  reviewRuns: CandidateReviewRunsData = noOtherRuns,
  candidateId: string | null = null,
  importActive = false,
) {
  return renderWithIntl(
    <SourcingResults
      actor={decisionActor}
      candidateId={candidateId}
      data={dataValue}
      importActive={importActive}
      reviewRuns={reviewRuns}
      roleId={roleId}
      query={state}
      querySignature={sourcingResultsQuerySignature(
        new URLSearchParams(mocks.search),
      )}
    />,
  );
}

/** The Focus view's two regions: the candidates on the page and the one
 * chosen. A name appears in both, so a spec reads the one it means. */
function candidateList() {
  return within(
    screen.getByRole("region", { name: "Candidates on this page" }),
  );
}
function candidateDetail() {
  return within(screen.getByRole("region", { name: "Selected candidate" }));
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
    mocks.pollHold.mockClear();
    mocks.statusRun.mockClear();
    mocks.requestSourcingRunRescoreAction.mockReset();
  });
  afterEach(() => {
    replaceState.mockRestore();
  });
  it("names review progress in the initial server markup before hydration", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(
      <IntlTestProvider>
        <SourcingResults
          actor={decisionActor}
          candidateId={null}
          data={data({}, {}, reviewReady())}
          reviewRuns={noOtherRuns}
          roleId={roleId}
          query={query}
          querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
        />
      </IntlTestProvider>,
    );
    expect(within(container).getByRole("progressbar")).toHaveAccessibleName();
  });
  it("renders exact persisted score near the Tier threshold in the list and the detail pane", () => {
    render(data());
    expect(
      candidateList().getByRole("button", { name: /Jane Doe/u }),
    ).toHaveAttribute("aria-current", "true");
    expect(candidateList().getByText("79.9999")).toBeInTheDocument();
    expect(candidateList().getByText("Eligible")).toBeInTheDocument();
    const detail = candidateDetail();
    expect(
      detail.getByRole("heading", { level: 3, name: "Jane Doe" }),
    ).toBeInTheDocument();
    expect(detail.getByText("Sales leader")).toBeInTheDocument();
    expect(detail.getByText("79.9999")).toBeInTheDocument();
    expect(detail.getByText("Tier 2")).toBeInTheDocument();
    expect(detail.getByText("Strong match")).toBeInTheDocument();
    expect(
      detail.getByRole("link", { name: "LinkedIn profile for Jane Doe" }),
    ).toHaveAttribute("href", "https://www.linkedin.com/in/jane-doe");
    expect(screen.getByText("1–1 of 1 candidates")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Ready to publish")).toBeNull();
  });

  it("shows below-50 evidence without rounding it into the next score band", () => {
    render(data({ rows: [{ ...row, evaluatedScore: 49.9999, tier: 3 }] }));
    expect(candidateList().getByText("49.9999")).toBeInTheDocument();
    expect(candidateDetail().getByText("Tier 3")).toBeInTheDocument();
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
    const list = candidateList();
    expect(list.getAllByText("Not ranked").length).toBeGreaterThan(0);
    expect(list.getByText("Not judged")).toBeInTheDocument();
    expect(list.getByText("Already a candidacy")).toBeInTheDocument();
    // The detail pane names the Tier reading of the selected row.
    expect(candidateDetail().getAllByText("Not ranked")).toHaveLength(2);
    fireEvent.click(list.getByRole("button", { name: /Incomplete/u }));
    expect(candidateDetail().getByText("Not fully scored")).toBeInTheDocument();
    fireEvent.click(list.getByRole("button", { name: /Duplicate/u }));
    expect(candidateDetail().getByText("Not scored")).toBeInTheDocument();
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
      // The list row is the button, so its words stay but its link does not.
      expect(candidateList().queryByRole("link")).toBeNull();
      expect(candidateList().getByRole("button")).toHaveTextContent(
        "Also in “Fintech SDRs” · Approved",
      );
      expect(
        screen.queryByRole("button", { name: /^(?:approve|reject|skip)/iu }),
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
        candidateList().getByText(new RegExp(`· ${word}$`, "u")),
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
        candidateList().getByText("Also a candidacy on this Role"),
      ).toBeInTheDocument();
    });

    it("keeps the plain status for a duplicate row without a facet", () => {
      render(data({ rows: [duplicateRow(null)] }));
      expect(
        candidateList().getByText("Already a candidacy"),
      ).toBeInTheDocument();
      expect(
        candidateDetail().getByText("Already a candidacy"),
      ).toBeInTheDocument();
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
        actor={decisionActor}
        candidateId={null}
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
        selectedProfile: null,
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

  it("registers the run it shows with the status poller, and makes no request of its own", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(
        data({ run: { ...run, status: "evaluating" } }),
      );
      expect(mocks.statusRun).toHaveBeenLastCalledWith({
        completed: true,
        pendingJudgementCount: 0,
        evaluationJobId: run.evaluationJobId,
        runId: run.id,
        status: "evaluating",
        waitingForRepair: false,
      });
      rerender(
        <SourcingResults
          actor={decisionActor}
          candidateId={null}
          data={data({ run: { ...run, status: "failed" } })}
          reviewRuns={noOtherRuns}
          roleId={roleId}
          query={query}
          querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
        />,
      );
      expect(mocks.statusRun).toHaveBeenLastCalledWith({
        completed: true,
        pendingJudgementCount: 0,
        evaluationJobId: run.evaluationJobId,
        runId: run.id,
        status: "failed",
        waitingForRepair: false,
      });
      act(() => vi.advanceTimersByTime(60_000));
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("registers no run when the page shows none", () => {
    renderWithIntl(
      <SourcingResults
        actor={decisionActor}
        candidateId={null}
        data={{
          status: "ready",
          view: { outcome: "no_completed_run" },
          review: { status: "unavailable" },
          requirementLabels: {},
          threadId,
          asOfUtc: "2026-01-15",
          selectedProfile: null,
        }}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
      />,
    );

    expect(mocks.statusRun).toHaveBeenLastCalledWith(null);
  });

  it("holds the status poller while a scoring repair is being requested, and only then", async () => {
    const failed = {
      ...run,
      eligibleCount: 2,
      scoredCount: 1,
      missingCount: 1,
      evaluationJobId: "88888888-8888-4888-8888-888888888888",
      status: "failed",
      failureCode: "sourcing_scoring_incomplete",
    };
    let settle: (state: unknown) => void = () => {};
    mocks.requestSourcingRunRescoreAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    render(data({ run: failed }));
    expect(mocks.pollHold).not.toHaveBeenCalledWith(true);

    const retry = screen.getByRole("button", { name: "Retry scoring" });
    await act(async () => fireEvent.submit(retry.closest("form")!));
    expect(mocks.pollHold).toHaveBeenCalledWith(true);

    mocks.pollHold.mockClear();
    await act(async () => settle({ status: "idle" }));
    expect(mocks.pollHold).toHaveBeenCalledWith(false);
    expect(mocks.pollHold).not.toHaveBeenCalledWith(true);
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
        actor={decisionActor}
        candidateId={null}
        data={data({ run: { ...failed, id: idsOtherRun } })}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
      />,
    );
    expect(screen.getByRole("button", { name: "Retry scoring" })).toBeEnabled();
  });

  it("permits retry after the successor evaluation fails, and stops waiting for the repair", async () => {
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
    expect(mocks.statusRun).toHaveBeenLastCalledWith({
      completed: true,
      pendingJudgementCount: 0,
      evaluationJobId: oldJob,
      runId,
      status: "failed",
      waitingForRepair: true,
    });
    rerender(
      <SourcingResults
        actor={decisionActor}
        candidateId={null}
        data={data({ run: { ...failed, evaluationJobId: newJob } })}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
      />,
    );
    expect(screen.getByRole("button", { name: "Retry scoring" })).toBeEnabled();
    expect(mocks.statusRun).toHaveBeenLastCalledWith({
      completed: true,
      pendingJudgementCount: 0,
      evaluationJobId: newJob,
      runId,
      status: "failed",
      waitingForRepair: false,
    });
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
        actor={decisionActor}
        candidateId={null}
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
        actor={decisionActor}
        candidateId={null}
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
          actor={decisionActor}
          candidateId={null}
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
        actor={decisionActor}
        candidateId={null}
        data={{
          status: "ready",
          view: { outcome: "no_completed_run" },
          review: { status: "unavailable" },
          requirementLabels: {},
          threadId,
          asOfUtc: "2026-01-15",
          selectedProfile: null,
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
    expect(candidateList().getByText("Jane Doe")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Run 2 · / }),
    ).toBeInTheDocument();
  });

  it("offers Approve and next and Reject on the selected reviewable candidate only", () => {
    const duplicateId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    render(
      data({
        rows: [
          reviewableRow,
          {
            ...row,
            fullName: "Dana Duplicate",
            resultId: duplicateId,
            review: reviewRow(duplicateId, {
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
    expect(screen.queryByRole("columnheader")).toBeNull();
    expect(
      candidateDetail().getByRole("button", { name: "Approve and next" }),
    ).toBeInTheDocument();
    expect(
      candidateDetail().getByRole("button", { name: "Reject" }),
    ).toBeInTheDocument();
    // The list never carries the controls.
    expect(
      candidateList().queryByRole("button", { name: "Reject" }),
    ).toBeNull();

    fireEvent.click(candidateList().getByRole("button", { name: /Dana/u }));
    expect(candidateDetail().getByRole("heading", { name: "Dana Duplicate" }));
    expect(screen.queryByRole("button", { name: /^Approve/u })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();

    fireEvent.click(candidateList().getByRole("button", { name: /No Facet/u }));
    expect(screen.queryByRole("button", { name: /^Approve/u })).toBeNull();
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
    expect(
      candidateList().getByText("Approved · in the Ready pool"),
    ).toBeInTheDocument();
    const detail = candidateDetail();
    expect(
      detail.getByText("Approved · in the Ready pool"),
    ).toBeInTheDocument();
    expect(
      detail.getByText("by Synthetic Operator · Sep 21, 2026"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Approve/u })).toBeNull();
  });

  describe("Approve and next", () => {
    const secondId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const thirdId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const person = (resultId: string, fullName: string) => ({
      ...row,
      fullName,
      resultId,
      review: reviewRow(resultId),
    });
    const three = [
      reviewableRow,
      person(secondId, "Dana Second"),
      person(thirdId, "Theo Third"),
    ];
    let replaceState: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      replaceState = vi.spyOn(history, "replaceState");
    });
    afterEach(() => {
      replaceState.mockRestore();
    });

    /** The announced region holding the all-decided heading and its links. */
    function allDecidedPanel() {
      const region = screen
        .getByRole("heading", {
          name: "Every candidate on this page is decided",
        })
        .closest('[role="status"]');
      if (!(region instanceof HTMLElement)) throw new Error("No panel.");
      return within(region);
    }

    async function approveSelected() {
      if (mocks.approve.getMockImplementation() === undefined)
        mocks.approve.mockResolvedValue({
          status: "success",
          decision: decidedDecision,
        });
      await approveThroughDialog(
        candidateDetail().getByRole("button", { name: "Approve and next" }),
      );
    }

    /** The page the decision's action revalidated, as the router delivers it:
     * `decidedIds` carry their stored decision, the rest are as they were. */
    function deliverRefreshedPage(
      rerender: (ui: React.ReactElement) => void,
      decidedIds: readonly string[],
    ) {
      rerender(
        <SourcingResults
          actor={decisionActor}
          candidateId={null}
          data={data({
            rows: three.map((candidate) =>
              decidedIds.includes(candidate.resultId)
                ? {
                    ...candidate,
                    review: reviewRow(candidate.resultId, {
                      decision: decidedDecision,
                      reviewable: false,
                      reviewDisposition: "approved",
                      unavailableReason: "already_decided",
                    }),
                  }
                : candidate,
            ),
          })}
          reviewRuns={noOtherRuns}
          roleId={roleId}
          query={query}
          querySignature={sourcingResultsQuerySignature(
            new URLSearchParams(mocks.search),
          )}
        />,
      );
    }
    const janeId = reviewableRow.resultId;

    it("keeps the advance when the page arrives with the address's resolved band in its signature and the decided candidate in its address", async () => {
      const { rerender } = render(data({ rows: three }));
      await approveSelected();
      rerender(
        <SourcingResults
          actor={decisionActor}
          candidateId={janeId}
          data={data({
            rows: three.map((candidate) =>
              candidate.resultId === janeId
                ? {
                    ...candidate,
                    review: reviewRow(janeId, {
                      decision: decidedDecision,
                      reviewable: false,
                      reviewDisposition: "approved",
                      unavailableReason: "already_decided",
                    }),
                  }
                : candidate,
            ),
          })}
          reviewRuns={noOtherRuns}
          roleId={roleId}
          query={query}
          querySignature={sourcingResultsQuerySignature(
            new URLSearchParams("resultsBand=match"),
          )}
        />,
      );
      expect(
        candidateList().getByRole("button", { name: /Dana Second/u }),
      ).toHaveAttribute("aria-current", "true");
      expect(replaceState).toHaveBeenLastCalledWith(
        null,
        "",
        `/roles/${roleId}/sourcing?candidate=${secondId}`,
      );
    });

    it("advances to the next undecided candidate before the server answers, and holds the poller meanwhile", async () => {
      let settle: (value: unknown) => void = () => undefined;
      mocks.approve.mockReturnValue(
        new Promise((resolve) => (settle = resolve)),
      );
      const { rerender } = render(data({ rows: three }));
      await approveThroughDialog(
        candidateDetail().getByRole("button", { name: "Approve and next" }),
      );
      expect(mocks.approve).toHaveBeenCalledOnce();
      expect(
        candidateList().getByRole("button", { name: /Jane Doe/u }),
      ).toHaveTextContent("Approved · Strong trajectory · in the Ready pool");
      expect(
        candidateList().getByRole("button", { name: /Dana Second/u }),
      ).toHaveAttribute("aria-current", "true");
      expect(
        candidateDetail().getByRole("heading", {
          level: 3,
          name: "Dana Second",
        }),
      ).toHaveFocus();
      expect(mocks.pollHold).toHaveBeenCalledWith(true);
      // The address follows the selection through the status poller's writer,
      // which keeps it back while the save and its refresh are pending.
      expect(replaceState).toHaveBeenCalledExactlyOnceWith(
        null,
        "",
        `/roles/${roleId}/sourcing?candidate=${secondId}`,
      );

      await act(async () => {
        settle({ status: "success", decision: decidedDecision });
      });
      deliverRefreshedPage(rerender, [janeId]);
      expect(replaceState).toHaveBeenCalledOnce();
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(mocks.push).not.toHaveBeenCalled();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it("keeps a choice made while the decision saves", async () => {
      let settle: (value: unknown) => void = () => undefined;
      mocks.approve.mockReturnValue(
        new Promise((resolve) => (settle = resolve)),
      );
      render(data({ rows: three }));
      await approveSelected();
      fireEvent.click(candidateList().getByRole("button", { name: /Theo/u }));
      expect(
        candidateList().getByRole("button", { name: /Theo/u }),
      ).toHaveAttribute("aria-current", "true");
      fireEvent.click(candidateList().getByRole("button", { name: /Dana/u }));
      expect(
        candidateList().getByRole("button", { name: /Dana/u }),
      ).toHaveAttribute("aria-current", "true");
      expect(replaceState).toHaveBeenLastCalledWith(
        null,
        "",
        `/roles/${roleId}/sourcing?candidate=${secondId}`,
      );
      expect(mocks.refresh).not.toHaveBeenCalled();
      await act(async () => {
        settle({ status: "success", decision: decidedDecision });
      });
    });

    it("writes a choice at once when no decision is waiting on the page", async () => {
      render(data({ rows: three }));
      fireEvent.click(candidateList().getByRole("button", { name: /Theo/u }));
      expect(replaceState).toHaveBeenCalledExactlyOnceWith(
        null,
        "",
        `/roles/${roleId}/sourcing?candidate=${thirdId}`,
      );
    });

    it("stores the filters, the page and the candidate's place in the Focus view (PRO-344)", async () => {
      render(
        data({
          pagination: {
            hasNext: true,
            hasPrevious: true,
            page: 3,
            pageSize: 50,
            rangeEnd: 102,
            rangeStart: 101,
            totalCount: 140,
            totalPages: 3,
          },
          rows: three,
        }),
        { ...query, band: "near_miss", pageSize: 25, review: "undecided" },
      );
      fireEvent.click(candidateList().getByRole("button", { name: /Dana/u }));
      await approveSelected();
      expect(mocks.approve).toHaveBeenCalledOnce();
      expect(
        Object.fromEntries(
          (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
        ),
      ).toMatchObject({
        resultId: secondId,
        contextBand: "near_miss",
        contextReview: "undecided",
        contextOrdinalOnPage: "2",
        contextPage: "3",
        contextPageSize: "50",
        contextView: "focus",
      });
    });

    it("wraps past a decided candidate and then says every candidate is decided", async () => {
      render(data({ rows: three }));
      fireEvent.click(candidateList().getByRole("button", { name: /Theo/u }));
      await approveSelected();
      // Theo is last, so the next undecided candidate wraps to Jane.
      expect(
        candidateDetail().getByRole("heading", { name: "Jane Doe" }),
      ).toBeInTheDocument();
      await approveSelected();
      expect(
        candidateDetail().getByRole("heading", { name: "Dana Second" }),
      ).toBeInTheDocument();
      await approveSelected();
      const panel = allDecidedPanel();
      expect(
        screen.getByRole("heading", {
          name: "Every candidate on this page is decided",
        }),
      ).toHaveFocus();
      expect(
        panel.getByRole("link", { name: "Send 1 to Outreach" }),
      ).toHaveAttribute("href", `/roles/${roleId}/outreach`);
      expect(panel.queryByRole("link", { name: "Next page" })).toBeNull();
    });

    it("offers the next page from the all-decided panel", async () => {
      render(
        data({
          pagination: {
            hasNext: true,
            hasPrevious: false,
            page: 1,
            pageSize: 25,
            rangeEnd: 25,
            rangeStart: 1,
            totalCount: 40,
            totalPages: 2,
          },
          rows: [reviewableRow],
        }),
      );
      await approveSelected();
      expect(
        allDecidedPanel().getByRole("link", { name: "Next page" }),
      ).toHaveAttribute(
        "href",
        `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsPage=2`,
      );
    });

    it("leaves the panel when a candidate is chosen from the list", async () => {
      render(data({ rows: [reviewableRow] }));
      await approveSelected();
      expect(
        screen.getByText("Every candidate on this page is decided"),
      ).toBeInTheDocument();
      fireEvent.click(candidateList().getByRole("button", { name: /Jane/u }));
      expect(
        screen.queryByText("Every candidate on this page is decided"),
      ).toBeNull();
      expect(
        candidateDetail().getByRole("heading", { name: "Jane Doe" }),
      ).toBeInTheDocument();
    });

    it("advances after a Reject too", async () => {
      mocks.reject.mockResolvedValue({
        status: "success",
        decision: {
          ...decidedDecision,
          action: "reject",
          reasonText: "Too senior",
        },
      });
      render(data({ rows: three }));
      await act(async () => {
        fireEvent.click(
          candidateDetail().getByRole("button", { name: "Reject" }),
        );
      });
      const dialog = await screen.findByRole("dialog");
      await act(async () => {
        fireEvent.click(
          within(dialog).getByRole("button", { name: "Too senior" }),
        );
      });
      expect(
        candidateList().getByRole("button", { name: /Jane Doe/u }),
      ).toHaveTextContent("Rejected · Too senior");
      expect(
        candidateDetail().getByRole("heading", { name: "Dana Second" }),
      ).toBeInTheDocument();
      expect(mocks.push).not.toHaveBeenCalled();
    });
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

  it("keeps the candidates and says controls are unavailable when the review read failed", () => {
    render(data({ rows: [row] }, {}, { status: "unavailable" }));
    expect(
      screen.getByText("Review controls aren't available right now"),
    ).toBeInTheDocument();
    expect(candidateList().getByText("Jane Doe")).toBeInTheDocument();
    expect(candidateDetail().getByText("Eligible")).toBeInTheDocument();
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

describe("SourcingResults Focus view (PRO-370)", () => {
  const secondId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const thirdId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const person = (
    resultId: string,
    fullName: string,
    overrides: Parameters<typeof reviewRow>[1] = {},
  ) => ({
    ...row,
    fullName,
    resultId,
    review: reviewRow(resultId, overrides),
  });
  const decision = {
    action: "approve" as const,
    actorDisplayName: "Synthetic Operator",
    actorMemberId: "77777777-7777-4777-8777-777777777777",
    note: null,
    occurredAt: "2026-09-21T12:00:00.000Z",
    reasonText: null,
  };
  const approved = (resultId: string, fullName: string) =>
    person(resultId, fullName, {
      decision,
      reviewable: false,
      reviewDisposition: "approved",
      unavailableReason: "already_decided",
    });
  // The first row is decided, so the default selection is the second.
  const rows = [
    approved(row.resultId, "Jane Doe"),
    person(secondId, "Dana Second"),
    person(thirdId, "Theo Third"),
  ];
  let replaceState: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mocks.search = "";
    mocks.push.mockClear();
    mocks.replace.mockClear();
    mocks.refresh.mockClear();
    mocks.approve.mockReset();
    mocks.reject.mockReset();
    replaceState = vi.spyOn(history, "replaceState");
  });
  afterEach(() => {
    replaceState.mockRestore();
    vi.unstubAllGlobals();
  });

  const selected = () =>
    candidateList()
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-current") === "true");
  const grid = () =>
    screen
      .getByRole("region", { name: "Candidates on this page" })
      .closest("[data-explicit]");

  it("selects the first undecided candidate by default and writes nothing to the address", () => {
    render(data({ rows }));
    expect(selected()).toHaveLength(1);
    expect(selected()[0]).toHaveTextContent("Dana Second");
    expect(
      candidateDetail().getByRole("heading", { name: "Dana Second" }),
    ).toBeInTheDocument();
    expect(grid()).toHaveAttribute("data-explicit", "false");
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("selects the candidate the address names, and says the list is not what it opens on", () => {
    render(data({ rows }), query, noOtherRuns, thirdId);
    expect(selected()[0]).toHaveTextContent("Theo Third");
    expect(grid()).toHaveAttribute("data-explicit", "true");
    expect(screen.queryByText(/isn't on this page/u)).toBeNull();
  });

  it("falls back to the default and says so when the named candidate is not on the page", () => {
    render(
      data({ rows }),
      query,
      noOtherRuns,
      "ffffffff-ffff-4fff-8fff-ffffffffffff",
    );
    expect(selected()[0]).toHaveTextContent("Dana Second");
    expect(grid()).toHaveAttribute("data-explicit", "false");
    expect(
      screen.getByText(
        "That candidate isn't on this page, so the first undecided candidate is shown.",
      ),
    ).toBeInTheDocument();
  });

  it("writes a chosen candidate with replaceState, never reading the page again", () => {
    mocks.search = `step=review&run=${runId}`;
    render(data({ rows }));
    fireEvent.click(candidateList().getByRole("button", { name: /Theo/u }));
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(
      null,
      "",
      `/roles/${roleId}/sourcing?step=review&run=${runId}&candidate=${thirdId}`,
    );
    expect(selected()[0]).toHaveTextContent("Theo Third");
    expect(grid()).toHaveAttribute("data-explicit", "true");
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("keeps focus on the row on a desktop and moves it to the detail heading on a phone", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(data({ rows }));
    const theo = candidateList().getByRole("button", { name: /Theo/u });
    theo.focus();
    fireEvent.click(theo);
    expect(theo).toHaveFocus();

    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const dana = candidateList().getByRole("button", { name: /Dana/u });
    fireEvent.click(dana);
    expect(
      candidateDetail().getByRole("heading", { name: "Dana Second" }),
    ).toHaveFocus();
  });

  it("goes back to the list on a phone, clearing the candidate and returning focus to its row", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    mocks.search = `step=review&candidate=${thirdId}`;
    render(data({ rows }), query, noOtherRuns, thirdId);
    expect(grid()).toHaveAttribute("data-explicit", "true");
    fireEvent.click(
      candidateDetail().getByRole("button", { name: "Back to candidates" }),
    );
    expect(grid()).toHaveAttribute("data-explicit", "false");
    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      `/roles/${roleId}/sourcing?step=review`,
    );
    expect(
      candidateList().getByRole("button", { name: /Theo/u }),
    ).toHaveFocus();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("prompts for a candidate where the list stands alone", () => {
    render(data({ rows }));
    expect(
      screen.getByText("Choose a candidate to review."),
    ).toBeInTheDocument();
  });

  it("falls back to the first undecided candidate when the selected one leaves the page", () => {
    const view = (shown: typeof rows) => (
      <SourcingResults
        actor={decisionActor}
        candidateId={null}
        data={data({ rows: shown })}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(
          new URLSearchParams(mocks.search),
        )}
      />
    );
    const { rerender } = renderWithIntl(view(rows));
    fireEvent.click(candidateList().getByRole("button", { name: /Theo/u }));
    replaceState.mockClear();
    // A Decision filter dropped Theo from the refreshed page.
    rerender(view([rows[0]!, rows[1]!]));
    expect(selected()[0]).toHaveTextContent("Dana Second");
    expect(
      candidateDetail().getByRole("heading", { name: "Dana Second" }),
    ).toHaveFocus();
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(
      null,
      "",
      `/roles/${roleId}/sourcing?candidate=${secondId}`,
    );
  });

  it("shows how many of the run's candidates are decided, whatever page this is", () => {
    render(
      data(
        { rows },
        {},
        reviewReady({
          approvedCount: 1,
          rejectedCount: 1,
          undecidedCount: 1,
        }),
      ),
    );
    expect(screen.getByText("2 of 3 decided")).toBeInTheDocument();
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "2");
    expect(bar).toHaveAttribute("aria-valuemax", "3");
    expect(bar).toHaveAttribute("aria-valuetext", "2 of 3 decided");
    expect(
      screen.getByText("2 of 3 decided").closest('[role="status"]'),
    ).not.toBeNull();
  });

  it("counts a decision at once in the progress line and the run picker, and leaves the Outreach count to the page", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    render(
      data(
        { rows },
        {},
        reviewReady({
          approvedCount: 1,
          rejectedCount: 0,
          readyCount: 1,
          undecidedCount: 2,
        }),
      ),
    );
    expect(screen.getByText("1 of 3 decided")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /· 2 undecided$/u }),
    ).toBeInTheDocument();

    await approveThroughDialog(
      candidateDetail().getByRole("button", { name: "Approve and next" }),
    );
    expect(screen.getByText("2 of 3 decided")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "2",
    );
    expect(
      screen.getByRole("button", { name: /· 1 undecided$/u }),
    ).toBeInTheDocument();
    // Who is ready for Outreach is the server's to say, once it has saved.
    expect(
      screen.getByRole("link", { name: "Send 1 to Outreach" }),
    ).toBeInTheDocument();

    await act(async () => {
      settle({ status: "success", decision });
    });
  });

  it("takes an unsaved decision back out of the counts when the server refuses it", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "forbidden" });
    render(
      data(
        { rows },
        {},
        reviewReady({
          approvedCount: 1,
          rejectedCount: 0,
          undecidedCount: 2,
        }),
      ),
    );
    await approveThroughDialog(
      candidateDetail().getByRole("button", { name: "Approve and next" }),
    );
    expect(screen.getByText("1 of 3 decided")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /· 2 undecided$/u }),
    ).toBeInTheDocument();
  });

  it("does not count a decision the page already stores twice", async () => {
    mocks.approve.mockResolvedValue({
      status: "success",
      decision: { ...decision, reasonText: "Strong trajectory" },
    });
    const { rerender } = render(
      data(
        { rows },
        {},
        reviewReady({
          approvedCount: 1,
          rejectedCount: 0,
          undecidedCount: 2,
        }),
      ),
    );
    await approveThroughDialog(
      candidateDetail().getByRole("button", { name: "Approve and next" }),
    );
    expect(screen.getByText("2 of 3 decided")).toBeInTheDocument();
    // The save's own refresh arrives with the run's counts and the row.
    rerender(
      <SourcingResults
        actor={decisionActor}
        candidateId={null}
        data={data(
          {
            rows: [rows[0]!, approved(secondId, "Dana Second"), rows[2]!],
          },
          {},
          reviewReady({
            approvedCount: 2,
            rejectedCount: 0,
            undecidedCount: 1,
          }),
        )}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={query}
        querySignature={sourcingResultsQuerySignature(
          new URLSearchParams(mocks.search),
        )}
      />,
    );
    expect(screen.getByText("2 of 3 decided")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /· 1 undecided$/u }),
    ).toBeInTheDocument();
  });

  it("shows no progress while a run is evaluating, when nothing is to decide or the review read failed", () => {
    const { unmount } = render(
      data(
        { rows, run: { ...run, status: "evaluating", completedAt: null } },
        {},
        reviewReady(),
      ),
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
    unmount();
    const none = render(
      data(
        { rows },
        {},
        reviewReady({
          approvedCount: 0,
          rejectedCount: 0,
          undecidedCount: 0,
        }),
      ),
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
    none.unmount();
    render(data({ rows }, {}, { status: "unavailable" }));
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("pads the results inside the card, not against its edge", () => {
    const { container } = render(data({ rows }));
    const content = container.querySelector('[data-slot="card-content"]');
    expect(content).not.toBeNull();
    expect(content).toContainElement(
      screen.getByRole("region", { name: "Candidates on this page" }),
    );
    expect(content).toContainElement(
      screen.getByRole("combobox", { name: "Decision" }),
    );
    expect(content).toContainElement(
      screen.getByRole("navigation", { name: "Candidate result pages" }),
    );
  });

  it("keeps the page-size select in the pagination footer", () => {
    render(data({ rows }));
    const footer = within(
      screen.getByRole("navigation", { name: "Candidate result pages" }),
    );
    expect(
      footer.getByRole("combobox", { name: "Candidates per page" }),
    ).toHaveTextContent("25");
    expect(
      within(
        screen.getByRole("group", { name: "Filter candidates" }),
      ).queryByRole("combobox", { name: "Candidates per page" }),
    ).toBeNull();
  });

  it("shows the empty state in place of the list and detail when a filter matches nothing", () => {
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
      { ...query, review: "approved" },
    );
    expect(screen.getByText("No matching candidates")).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Candidates on this page" }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Selected candidate" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Clear filters" }),
    ).toBeInTheDocument();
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
              employerDomain: null,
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
    mocks.replace.mockClear();
    mocks.refresh.mockClear();
    mocks.approve.mockReset();
    mocks.reject.mockReset();
  });

  it("offers Focus and Cards as links with Focus current by default", () => {
    render(data());
    const group = within(screen.getByRole("group", { name: "View" }));
    const focus = group.getByRole("link", { name: "Focus" });
    const cards = group.getByRole("link", { name: "Cards" });
    expect(focus).toHaveAttribute("aria-current", "page");
    expect(cards).not.toHaveAttribute("aria-current");
    expect(group.queryByRole("button", { name: /Focus|Cards/u })).toBeNull();
    // Each link carries an icon beside its name, so neither rests on colour.
    expect(focus.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(cards.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("region", { name: "Candidates on this page" }));
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("reads resultsView=cards as the Cards view with Cards current", () => {
    render(data({ rows: [cardRow] }), cardQuery);
    const group = within(screen.getByRole("group", { name: "View" }));
    expect(group.getByRole("link", { name: "Cards" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(group.getByRole("link", { name: "Focus" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(
      screen.getByRole("article", { name: "Jane Doe" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Candidates on this page" }),
    ).toBeNull();
  });

  it("reads a legacy resultsView=table as Focus and replaces the address once", () => {
    const replaceState = vi
      .spyOn(history, "replaceState")
      .mockImplementation(() => {});
    mocks.search = `run=${runId}&resultsView=table`;
    // The server parses the old value as Focus; the live URL still names it.
    render(
      data({ rows: [cardRow] }),
      parseSourcingResultsPage({
        resultsView: "table",
      }),
    );
    expect(
      within(screen.getByRole("group", { name: "View" })).getByRole("link", {
        name: "Focus",
      }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("region", { name: "Candidates on this page" }),
    ).toBeInTheDocument();
    // PRO-366: the canonical URL is written without a navigation.
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(
      null,
      "",
      `/roles/${roleId}/sourcing?run=${runId}`,
    );
    expect(mocks.replace).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });

  it("links each view keeping run, chat, page and filters", () => {
    mocks.search = `run=${runId}&resultsPage=2&resultsReview=undecided`;
    render(
      data({
        pagination: {
          hasNext: false,
          hasPrevious: true,
          page: 2,
          pageSize: 25,
          rangeEnd: 26,
          rangeStart: 26,
          totalCount: 26,
          totalPages: 2,
        },
        rows: [cardRow],
      }),
      { ...query, page: 2, review: "undecided" },
    );
    const group = within(screen.getByRole("group", { name: "View" }));
    expect(group.getByRole("link", { name: "Cards" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsPage=2&resultsReview=undecided&resultsView=cards`,
    );
    expect(group.getByRole("link", { name: "Focus" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsPage=2&resultsReview=undecided`,
    );
  });

  it("keeps the open candidate when only the view changes, but drops it for another page", () => {
    mocks.search = `run=${runId}&candidate=${row.resultId}`;
    render(
      data({
        pagination: {
          hasNext: true,
          hasPrevious: false,
          page: 1,
          pageSize: 25,
          rangeEnd: 25,
          rangeStart: 1,
          totalCount: 40,
          totalPages: 2,
        },
        rows: [cardRow],
      }),
    );
    expect(
      within(screen.getByRole("group", { name: "View" })).getByRole("link", {
        name: "Cards",
      }),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?run=${runId}&candidate=${row.resultId}&thread=${threadId}&resultsView=cards`,
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsPage=2`,
    );
  });

  it("carries the Cards view across a filter, band and page change", async () => {
    mocks.search = `run=${runId}&resultsView=cards`;
    render(
      data({
        pagination: {
          hasNext: true,
          hasPrevious: false,
          page: 1,
          pageSize: 25,
          rangeEnd: 25,
          rangeStart: 1,
          totalCount: 40,
          totalPages: 2,
        },
        rows: [cardRow],
      }),
      cardQuery,
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsPage=2&resultsView=cards`,
    );
    const trigger = screen.getByRole("combobox", { name: "Decision" });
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
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsReview=undecided&resultsView=cards`,
      { scroll: false },
    );
  });

  it("shows the same candidates, tabs, filters, counts and pagination in either view", () => {
    for (const view of ["focus", "cards"] as const) {
      const { unmount } = render(data({ rows: [cardRow] }), {
        ...query,
        view,
      });
      expect(
        screen.getByRole("combobox", { name: "Decision" }),
      ).toBeInTheDocument();
      expect(screen.getByText("1–1 of 1 candidates")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Run 2 · Sep 18 · 2 undecided" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Send 1 to Outreach" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { level: 3, name: "Jane Doe" }),
      ).toBeVisible();
      unmount();
    }
  });

  it("renders the page as cards with the shared tabs, filters, counts and pagination", () => {
    render(data({ rows: [cardRow] }), cardQuery);
    expect(
      screen.getByRole("article", { name: "Jane Doe" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Decision" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1–1 of 1 candidates")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Recent experience" }),
    ).toBeInTheDocument();
  });

  it("opens a candidate in Focus from the card's name, keeping the run, chat and filters", () => {
    mocks.search = `run=${runId}&resultsReview=undecided&resultsView=cards`;
    render(data({ rows: [cardRow] }), { ...cardQuery, review: "undecided" });
    expect(
      within(screen.getByRole("article", { name: "Jane Doe" })).getByRole(
        "link",
        { name: "Jane Doe" },
      ),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?run=${runId}&candidate=${row.resultId}&thread=${threadId}&resultsReview=undecided`,
    );
  });

  it("shows a decided card's decision and never Ready to publish", () => {
    render(
      data({
        rows: [
          {
            ...cardRow,
            review: reviewRow(row.resultId, {
              decision: decidedDecision,
              reviewable: false,
              reviewDisposition: "approved",
              unavailableReason: "already_decided",
            }),
          },
        ],
      }),
      cardQuery,
    );
    const card = within(screen.getByRole("article", { name: "Jane Doe" }));
    expect(card.getByText("Approved · in the Ready pool")).toBeInTheDocument();
    expect(
      card.getByText("by Synthetic Operator · Sep 21, 2026"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Ready to publish/u)).toBeNull();
  });

  it("approves from a card without a second refresh", async () => {
    mocks.approve.mockResolvedValue({
      status: "success",
      decision: decidedDecision,
    });
    render(data({ rows: [cardRow] }), cardQuery);
    await approveThroughDialog(screen.getByRole("button", { name: "Approve" }));
    expect(
      screen.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeInTheDocument();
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

  it("labels an import run by its source, who ran it and when", () => {
    render(
      data(
        {
          rows: [checklistRow],
          run: {
            ...checklistRun,
            requestedByName: "Pat Operator",
            source: "linkedin_url_import",
          },
        },
        requirementLabels,
      ),
    );
    expect(
      screen.getByText(
        /^Import 2 · Manual LinkedIn import by Pat Operator on .+ · 2 matches · 1 near misses$/u,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/hidden/u)).not.toBeInTheDocument();
  });

  it("labels an import run without a name when the Member who ran it has none", () => {
    render(
      data(
        {
          rows: [checklistRow],
          run: {
            ...checklistRun,
            requestedByName: null,
            source: "linkedin_url_import",
          },
        },
        requirementLabels,
      ),
    );
    expect(
      screen.getByText(
        /^Import 2 · Manual LinkedIn import on .+ · 2 matches · 1 near misses$/u,
      ),
    ).toBeInTheDocument();
  });

  it("offers Import LinkedIn profiles in the Review header for the chat in view", () => {
    render(
      data({ rows: [checklistRow], run: checklistRun }, requirementLabels),
    );
    expect(
      screen.getByRole("button", { name: "Import LinkedIn profiles" }),
    ).toBeEnabled();
  });

  it("disables Import LinkedIn profiles while an import is running", () => {
    render(
      data({ rows: [checklistRow], run: checklistRun }, requirementLabels),
      query,
      noOtherRuns,
      null,
      true,
    );
    expect(
      screen.getByRole("button", { name: "Import LinkedIn profiles" }),
    ).toBeDisabled();
  });

  it("shows Score in the list and the requirements against the checklist in the detail pane", () => {
    render(
      data({ rows: [checklistRow], run: checklistRun }, requirementLabels),
    );
    expect(candidateList().getByText("90")).toBeInTheDocument();
    const detail = candidateDetail();
    expect(detail.getByText("Score")).toBeInTheDocument();
    expect(detail.getByText("90")).toBeInTheDocument();
    expect(
      detail.getByRole("heading", { level: 4, name: "Against your checklist" }),
    ).toBeInTheDocument();
    expect(detail.getByText("Worked at Ramp · Met")).toBeInTheDocument();
    // A requirement id the current strategy no longer carries falls back to
    // the raw id, never colour alone.
    expect(
      detail.getByText("unknown-requirement · Not known"),
    ).toBeInTheDocument();
    expect(detail.queryByText("Tier")).toBeNull();
    expect(detail.queryByText("Match")).toBeNull();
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
              requestedByName: null,
              source: "crust_search" as const,
              status: "evaluating",
            },
          },
          labels,
        ),
      );
      // The checklist line, the status and the summary note all read Scoring….
      expect(screen.getAllByText("Scoring…").length).toBeGreaterThanOrEqual(2);
      expect(
        candidateList().getByText("71.5 · provisional, AI check pending"),
      ).toBeInTheDocument();
      expect(
        candidateDetail().getByText("71.5 · provisional, AI check pending"),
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

  it("renders a legacy run in Focus with Match, Tier and Reason and no band tabs", () => {
    render(data());
    expect(screen.queryByRole("tab", { name: /Matches/ })).toBeNull();
    const detail = candidateDetail();
    expect(detail.getByText("Match")).toBeInTheDocument();
    expect(detail.getByText("Tier")).toBeInTheDocument();
    expect(detail.getByText("Reason")).toBeInTheDocument();
    expect(detail.getByText("Strong match")).toBeInTheDocument();
    expect(
      detail.queryByRole("heading", { name: "Against your checklist" }),
    ).toBeNull();
    expect(screen.getByRole("combobox", { name: "Tier" })).toBeInTheDocument();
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
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    const submitted = mocks.approve.mock.calls[0]?.[1] as FormData;
    expect(JSON.parse(String(submitted.get("criterionCorrections")))).toEqual([
      {
        criterionEvaluationId: criterionId,
        humanVerdict: "partly",
        note: "Only adjacent work.",
      },
    ]);
    // The only candidate is decided, so the pane says so. Opening them again
    // shows the chip held what the Member chose, and stopped offering a change
    // the moment they were decided.
    fireEvent.click(candidateList().getByRole("button", { name: /Jane Doe/u }));
    expect(
      screen.queryByRole("button", { name: /^Change your verdict/u }),
    ).toBeNull();
    expect(screen.getByText("You: Partly met")).toBeInTheDocument();
  });

  it("offers the change again, with the pick kept, when the server refuses the decision", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "forbidden" });
    render(data({ rows: [judgedRow()], run: judgedRun }, labels));
    await openPopover();
    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Partly met" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
    });
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    // The refused decision leaves the candidate undecided, so the Member can
    // still change a verdict before trying again.
    expect(
      screen.getByRole("button", { name: /^Change your verdict/u }),
    ).toBeInTheDocument();
    expect(screen.getByText("You: Partly met")).toBeInTheDocument();
  });

  it("holds a pick while the Member looks at another candidate and sends only that candidate's picks", async () => {
    mocks.approve.mockResolvedValue({ status: "success", decision });
    const secondId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const secondRow = {
      ...judgedRow(),
      fullName: "Dana Second",
      resultId: secondId,
      review: reviewRow(secondId, {
        criteria: [
          {
            ...criteria[0]!,
            criterionEvaluationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
          },
          {
            ...criteria[1]!,
            criterionEvaluationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4",
          },
        ],
      }),
    };
    render(data({ rows: [judgedRow(), secondRow], run: judgedRun }, labels));
    await openPopover();
    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Not met" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
    });

    fireEvent.click(candidateList().getByRole("button", { name: /Dana/u }));
    expect(screen.queryByText("You: Not met")).toBeNull();
    fireEvent.click(candidateList().getByRole("button", { name: /Jane/u }));
    expect(screen.getByText("You: Not met")).toBeInTheDocument();

    fireEvent.click(candidateList().getByRole("button", { name: /Dana/u }));
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    const submitted = mocks.approve.mock.calls[0]?.[1] as FormData;
    expect(submitted.get("resultId")).toBe(secondId);
    expect(submitted.get("criterionCorrections")).toBe("[]");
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
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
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
