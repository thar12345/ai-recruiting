// @vitest-environment node
import { describe, expect, it } from "vitest";
import type {
  CandidateReviewRunSummary,
  LoadUnfinishedCandidateReviewRunsOutcome,
} from "@provena/application";
import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import { parseScopedId } from "@/features/roles/scoped-id";
import {
  parseSourcingResultsPage,
  sourcingResultsHref,
} from "@/features/roles/sourcing-results-view-model";
import {
  defaultSourcingStep,
  parseSourcingStep,
  reviewRunHref,
  reviewRunsOlderHref,
  reviewSummaryForThread,
  sourcingStepHref,
  toReviewRunPickerView,
} from "@/features/roles/sourcing-step-view-model";

const roleId = "10000000-0000-4000-8000-000000000001";
const chatA = "30000000-0000-4000-8000-00000000000a";
const chatB = "30000000-0000-4000-8000-00000000000b";
const runA2 = "40000000-0000-4000-8000-0000000000a2";
const runA1 = "40000000-0000-4000-8000-0000000000a1";
const runB1 = "40000000-0000-4000-8000-0000000000b1";

function summary(
  overrides: Partial<CandidateReviewRunSummary>,
): CandidateReviewRunSummary {
  return {
    runId: runA1,
    runNumber: 1,
    completedAt: new Date("2026-10-08T09:30:00.000Z"),
    storedCount: 10,
    pendingCount: 0,
    skippedCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    unavailableCount: 0,
    entryPass: "pending",
    entryResultId: "50000000-0000-4000-8000-000000000001",
    strategyId: chatA,
    threadTitle: "Account executives",
    threadNumber: 1,
    source: "crust_search",
    ...overrides,
  };
}

const ready = (runs: readonly CandidateReviewRunSummary[]) =>
  ({
    status: "ready",
    result: { outcome: "loaded", runs, hasMore: false },
  }) satisfies CandidateReviewRunsData;

const unavailable = { status: "unavailable" } as const;
const notLoaded = (
  outcome: Exclude<
    LoadUnfinishedCandidateReviewRunsOutcome["outcome"],
    "loaded"
  >,
) => ({ status: "ready", result: { outcome } }) as CandidateReviewRunsData;

const absent = parseScopedId(undefined);
const undecidedRuns = ready([
  summary({ runId: runB1, runNumber: 3, strategyId: chatB, pendingCount: 2 }),
  summary({
    runId: runA2,
    runNumber: 2,
    strategyId: chatA,
    pendingCount: 1,
    skippedCount: 2,
    approvedCount: 4,
    rejectedCount: 1,
  }),
  summary({ runId: runA1, runNumber: 1, strategyId: chatA }),
]);

describe("parseSourcingStep", () => {
  it.each(["setup", "review"] as const)("reads %s", (step) => {
    expect(parseSourcingStep(step)).toBe(step);
  });
  it.each([
    undefined,
    "",
    "Review",
    "SETUP",
    " review",
    "results",
    ["review"],
    ["review", "setup"],
  ])("reads %j as no choice", (value) => {
    expect(parseSourcingStep(value)).toBeNull();
  });
});

describe("defaultSourcingStep", () => {
  const base = {
    stepParam: null,
    runParam: absent,
    threadId: chatA,
    reviewRuns: undecidedRuns,
  } as const;

  it("lets an explicit step win over everything else", () => {
    expect(defaultSourcingStep({ ...base, stepParam: "setup" })).toBe("setup");
    expect(
      defaultSourcingStep({
        ...base,
        stepParam: "setup",
        runParam: parseScopedId(runA1),
      }),
    ).toBe("setup");
    expect(
      defaultSourcingStep({
        ...base,
        stepParam: "review",
        reviewRuns: ready([]),
      }),
    ).toBe("review");
  });

  it("opens Review for a pinned run, valid or malformed", () => {
    const empty = { ...base, reviewRuns: ready([]) };
    expect(
      defaultSourcingStep({ ...empty, runParam: parseScopedId(runA1) }),
    ).toBe("review");
    expect(
      defaultSourcingStep({ ...empty, runParam: parseScopedId("nope") }),
    ).toBe("review");
    expect(
      defaultSourcingStep({
        ...empty,
        runParam: parseScopedId(["a", "b"]),
      }),
    ).toBe("review");
  });

  it("opens Review when the viewed chat has a run with undecided candidates", () => {
    expect(defaultSourcingStep(base)).toBe("review");
  });

  it("counts a stored skip as undecided", () => {
    expect(
      defaultSourcingStep({
        ...base,
        reviewRuns: ready([summary({ skippedCount: 1 })]),
      }),
    ).toBe("review");
  });

  it("stays on Set up when the undecided runs belong to another chat", () => {
    expect(
      defaultSourcingStep({
        ...base,
        reviewRuns: ready([summary({ strategyId: chatB, pendingCount: 3 })]),
      }),
    ).toBe("setup");
  });

  it("stays on Set up when every run of the chat is decided", () => {
    expect(
      defaultSourcingStep({
        ...base,
        reviewRuns: ready([summary({ approvedCount: 5, rejectedCount: 5 })]),
      }),
    ).toBe("setup");
    expect(defaultSourcingStep({ ...base, reviewRuns: ready([]) })).toBe(
      "setup",
    );
  });

  it("stays on Set up when the viewed chat is unknown", () => {
    expect(defaultSourcingStep({ ...base, threadId: null })).toBe("setup");
  });

  it("stays on Set up when the list is unavailable or refused", () => {
    expect(defaultSourcingStep({ ...base, reviewRuns: unavailable })).toBe(
      "setup",
    );
    for (const outcome of [
      "actor_forbidden",
      "role_not_found",
      "invalid_request",
    ] as const) {
      expect(
        defaultSourcingStep({ ...base, reviewRuns: notLoaded(outcome) }),
      ).toBe("setup");
    }
  });
});

describe("sourcingStepHref", () => {
  it("keeps the chat, the run, the view and the filters and sets the step", () => {
    const href = sourcingStepHref(
      roleId,
      `thread=${chatA}&run=${runA1}&resultsPage=2&resultsBand=near_miss&resultsView=cards`,
      "review",
    );
    const url = new URL(href, "https://example.test");
    expect(url.pathname).toBe(`/roles/${roleId}/sourcing`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      thread: chatA,
      run: runA1,
      resultsView: "cards",
      resultsBand: "near_miss",
      resultsPage: "2",
      step: "review",
    });
  });

  it("writes the step first, ahead of every other param", () => {
    expect(
      sourcingStepHref(
        roleId,
        `thread=${chatA}&run=${runA1}&resultsPage=2&resultsBand=near_miss`,
        "review",
      ),
    ).toBe(
      `/roles/${roleId}/sourcing?step=review&thread=${chatA}&run=${runA1}&resultsPage=2&resultsBand=near_miss`,
    );
  });

  it("drops the open candidate", () => {
    const href = sourcingStepHref(
      roleId,
      `thread=${chatA}&candidate=${runB1}`,
      "setup",
    );
    expect(href).toBe(`/roles/${roleId}/sourcing?step=setup&thread=${chatA}`);
  });

  it("replaces an earlier step instead of repeating it, moving it first", () => {
    expect(sourcingStepHref(roleId, "thread=t&step=setup", "review")).toBe(
      `/roles/${roleId}/sourcing?step=review&thread=t`,
    );
    expect(sourcingStepHref(roleId, "step=a&step=b", "setup")).toBe(
      `/roles/${roleId}/sourcing?step=setup`,
    );
  });

  it("writes the step on an empty search", () => {
    expect(sourcingStepHref(roleId, "", "setup")).toBe(
      `/roles/${roleId}/sourcing?step=setup`,
    );
  });

  it("is already canonical for the results URL builder, so no replace follows", () => {
    const searches = [
      "",
      `thread=${chatA}`,
      `thread=${chatA}&run=${runA1}&resultsPage=2&resultsBand=near_miss&resultsReview=undecided&resultsView=cards`,
      `thread=${chatA}&run=${runA1}&resultsPageSize=50&resultsCompany=name%3ARamp&resultsScore=80_plus&resultsBand=match&candidate=${runB1}&step=setup`,
    ];
    for (const search of searches) {
      for (const step of ["setup", "review"] as const) {
        const href = sourcingStepHref(roleId, search, step);
        const query = href.slice(href.indexOf("?") + 1);
        const state = parseSourcingResultsPage(
          Object.fromEntries(new URLSearchParams(query)),
        );
        expect(
          sourcingResultsHref(roleId, query, state, undefined, undefined, {
            keepCandidate: true,
          }),
        ).toBe(href);
      }
    }
  });
});

describe("reviewRunHref", () => {
  it("opens the run on Review in the chat that ran it, step first", () => {
    expect(reviewRunHref(roleId, chatB, runB1)).toBe(
      `/roles/${roleId}/sourcing?step=review&thread=${chatB}&run=${runB1}`,
    );
  });

  it("carries the Cards view to the run and leaves the default Focus out (PRO-370)", () => {
    expect(reviewRunHref(roleId, chatB, runB1, "cards")).toBe(
      `/roles/${roleId}/sourcing?step=review&thread=${chatB}&run=${runB1}&resultsView=cards`,
    );
    expect(reviewRunHref(roleId, chatB, runB1, "focus")).toBe(
      reviewRunHref(roleId, chatB, runB1),
    );
  });
});

describe("reviewRunsOlderHref", () => {
  it("writes only the step and the cursor on an empty search", () => {
    expect(reviewRunsOlderHref(roleId, "", 3)).toBe(
      `/roles/${roleId}/sourcing?step=review&reviewRunsBefore=3`,
    );
  });

  it("keeps the chat, the pinned run and the results state, and drops the open candidate", () => {
    expect(
      reviewRunsOlderHref(
        roleId,
        `thread=${chatA}&run=${runA1}&resultsPage=2&candidate=${runB1}&reviewRunsBefore=9&step=setup`,
        3,
      ),
    ).toBe(
      `/roles/${roleId}/sourcing?step=review&thread=${chatA}&run=${runA1}&reviewRunsBefore=3&resultsPage=2`,
    );
  });

  it("replaces an earlier cursor instead of repeating it", () => {
    expect(
      reviewRunsOlderHref(roleId, "reviewRunsBefore=9&reviewRunsBefore=8", 3),
    ).toBe(`/roles/${roleId}/sourcing?step=review&reviewRunsBefore=3`);
  });

  it("is already canonical for the results URL builder, so no replace follows", () => {
    const searches = [
      `thread=${chatA}`,
      `thread=${chatA}&run=${runA1}&resultsPage=2&resultsBand=near_miss&resultsReview=undecided&resultsView=cards`,
      `thread=${chatA}&reviewRunsBefore=9&run=${runA1}&resultsBand=match&candidate=${runB1}`,
    ];
    for (const search of searches) {
      const href = reviewRunsOlderHref(roleId, search, 3);
      const query = href.slice(href.indexOf("?") + 1);
      const state = parseSourcingResultsPage(
        Object.fromEntries(new URLSearchParams(query)),
      );
      expect(
        sourcingResultsHref(roleId, query, state, undefined, undefined, {
          keepCandidate: true,
        }),
      ).toBe(href);
    }
  });
});

describe("reviewSummaryForThread", () => {
  it("names the pinned run when it is listed, whichever chat it belongs to", () => {
    expect(reviewSummaryForThread(undecidedRuns, chatA, runB1)).toEqual({
      runId: runB1,
      undecidedCount: 2,
    });
  });

  it("never names another run when the pinned run is not listed", () => {
    expect(
      reviewSummaryForThread(
        ready([summary({ runId: runB1, pendingCount: 2 })]),
        chatA,
        runA2,
      ),
    ).toBeNull();
    expect(
      reviewSummaryForThread(
        undecidedRuns,
        chatA,
        "40000000-0000-4000-8000-0000000000ff",
      ),
    ).toBeNull();
  });

  it("names the newest run of the chat with undecided candidates, counting skips", () => {
    expect(reviewSummaryForThread(undecidedRuns, chatA, null)).toEqual({
      runId: runA2,
      undecidedCount: 3,
    });
    expect(reviewSummaryForThread(undecidedRuns, chatB, null)).toEqual({
      runId: runB1,
      undecidedCount: 2,
    });
  });

  it("is null when the chat has nothing to decide or is unknown", () => {
    expect(
      reviewSummaryForThread(
        ready([summary({ approvedCount: 3 })]),
        chatA,
        null,
      ),
    ).toBeNull();
    expect(reviewSummaryForThread(undecidedRuns, null, null)).toBeNull();
    expect(
      reviewSummaryForThread(
        undecidedRuns,
        "30000000-0000-4000-8000-0000000000ff",
        null,
      ),
    ).toBeNull();
  });

  it("is null when the list is unavailable or refused", () => {
    expect(reviewSummaryForThread(unavailable, chatA, null)).toBeNull();
    expect(reviewSummaryForThread(unavailable, chatA, runA2)).toBeNull();
    expect(
      reviewSummaryForThread(notLoaded("actor_forbidden"), chatA, runA2),
    ).toBeNull();
  });
});

describe("toReviewRunPickerView", () => {
  it("keeps the order, serializes the date and counts undecided as pending plus skipped", () => {
    const view = toReviewRunPickerView([
      summary({
        runId: runA2,
        runNumber: 2,
        pendingCount: 1,
        skippedCount: 2,
        approvedCount: 4,
        rejectedCount: 1,
        threadTitle: null,
        threadNumber: 7,
      }),
      summary({ runId: runB1, runNumber: 3, strategyId: chatB }),
    ]);
    expect(view).toEqual([
      {
        runId: runA2,
        runNumber: 2,
        strategyId: chatA,
        threadTitle: null,
        threadNumber: 7,
        source: "crust_search",
        completedAt: "2026-10-08T09:30:00.000Z",
        undecidedCount: 3,
        approvedCount: 4,
        rejectedCount: 1,
      },
      {
        runId: runB1,
        runNumber: 3,
        strategyId: chatB,
        threadTitle: "Account executives",
        threadNumber: 1,
        source: "crust_search",
        completedAt: "2026-10-08T09:30:00.000Z",
        undecidedCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
      },
    ]);
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view[0])).toBe(true);
  });

  it("is empty for no runs", () => {
    expect(toReviewRunPickerView([])).toEqual([]);
  });
});
