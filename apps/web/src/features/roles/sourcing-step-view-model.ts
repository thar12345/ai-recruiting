import type { CandidateReviewRunSummary } from "@provena/application";

import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import type { ScopedId } from "@/features/roles/scoped-id";
import type { SourcingResultsViewMode } from "@/features/roles/sourcing-results-view-model";

/** PRO-357. The Sourcing tab's two steps, URL only (`?step=`): nothing is
 * stored. */
export type SourcingStep = "setup" | "review";

export function parseSourcingStep(
  value: string | string[] | undefined,
): SourcingStep | null {
  return value === "setup" || value === "review" ? value : null;
}

// D4: a row stored as skipped before Skip was removed is undecided.
const undecidedCount = (run: CandidateReviewRunSummary) =>
  run.pendingCount + run.skippedCount;

function loadedRuns(
  reviewRuns: CandidateReviewRunsData,
): readonly CandidateReviewRunSummary[] | null {
  return reviewRuns.status === "ready" && reviewRuns.result.outcome === "loaded"
    ? reviewRuns.result.runs
    : null;
}

/** An explicit `?step=` wins. A `?run=` names results to read, so it lands on
 * Review even when malformed: the results area shows its own unavailable
 * state. Otherwise Review opens only when the viewed chat has a completed run
 * with candidates still to decide. */
export function defaultSourcingStep(
  input: Readonly<{
    stepParam: SourcingStep | null;
    runParam: ScopedId;
    threadId: string | null;
    reviewRuns: CandidateReviewRunsData;
  }>,
): SourcingStep {
  if (input.stepParam !== null) return input.stepParam;
  if (input.runParam.kind !== "absent") return "review";
  const runs = loadedRuns(input.reviewRuns);
  if (
    input.threadId !== null &&
    runs?.some(
      (run) => run.strategyId === input.threadId && undecidedCount(run) > 0,
    ) === true
  ) {
    return "review";
  }
  return "setup";
}

/** Switching step keeps every other param -- the chat, the pinned run, the
 * Focus or Cards choice and the filters -- but not the open candidate, which
 * belongs to the step it was opened in. `step` is written first: the results
 * canonicalizer (`sourcingResultsHref`) only moves `results*` keys, to the
 * end, so a leading `step` is already canonical and costs no extra
 * navigation. */
export function sourcingStepHref(
  roleId: string,
  currentSearch: string,
  step: SourcingStep,
): string {
  const params = new URLSearchParams({ step });
  for (const [key, value] of new URLSearchParams(currentSearch)) {
    if (key !== "step" && key !== "candidate") params.append(key, value);
  }
  return `/roles/${roleId}/sourcing?${params.toString()}`;
}

/** A run opened on Review, in the chat that ran it. `step` leads, as in
 * `sourcingStepHref`, and no results filter, page or open candidate carries
 * over: they belong to the run being left. The Focus or Cards choice is the
 * Member's, not the run's, so it does (PRO-370); Focus is the default and is
 * left out. */
export function reviewRunHref(
  roleId: string,
  strategyId: string,
  runId: string,
  view: SourcingResultsViewMode = "focus",
): string {
  const params = new URLSearchParams({
    step: "review",
    thread: strategyId,
    run: runId,
  });
  if (view !== "focus") params.set("resultsView", view);
  return `/roles/${roleId}/sourcing?${params.toString()}`;
}

/** The run picker's "Show older runs" link. It only moves the picker's own
 * cursor, so the chat, the pinned run and the results state stay as they are
 * and the page under the menu does not change; the open candidate is dropped
 * with the step, which is rewritten to Review. `results*` keys are written
 * last, the order `sourcingResultsHref` canonicalizes to, so the link costs no
 * extra navigation. */
export function reviewRunsOlderHref(
  roleId: string,
  currentSearch: string,
  beforeRunNumber: number,
): string {
  const params = new URLSearchParams({ step: "review" });
  const resultsParams: [string, string][] = [];
  for (const [key, value] of new URLSearchParams(currentSearch)) {
    if (key === "step" || key === "candidate" || key === "reviewRunsBefore") {
      continue;
    }
    if (key !== "run" && key.startsWith("results")) {
      resultsParams.push([key, value]);
    } else {
      params.append(key, value);
    }
  }
  params.append("reviewRunsBefore", String(beforeRunNumber));
  for (const [key, value] of resultsParams) params.append(key, value);
  return `/roles/${roleId}/sourcing?${params.toString()}`;
}

/** The run the Review step opens on for a chat. A pinned run is never swapped
 * for another: when it is not among the listed unfinished runs, it has
 * nothing to decide. */
export function reviewSummaryForThread(
  reviewRuns: CandidateReviewRunsData,
  threadId: string | null,
  pinnedRunId: string | null,
): Readonly<{ runId: string; undecidedCount: number }> | null {
  const runs = loadedRuns(reviewRuns);
  if (runs === null) return null;
  const run =
    pinnedRunId !== null
      ? runs.find((candidate) => candidate.runId === pinnedRunId)
      : threadId === null
        ? undefined
        : runs.find(
            (candidate) =>
              candidate.strategyId === threadId &&
              undecidedCount(candidate) > 0,
          );
  if (run === undefined) return null;
  return Object.freeze({
    runId: run.runId,
    undecidedCount: undecidedCount(run),
  });
}

export type ReviewRunPickerItemView = Readonly<{
  runId: string;
  runNumber: number;
  strategyId: string;
  threadTitle: string | null;
  threadNumber: number;
  completedAt: string;
  undecidedCount: number;
  approvedCount: number;
  rejectedCount: number;
  /** PRO-462: an import run is labelled as one in the picker. */
  source: CandidateReviewRunSummary["source"];
}>;

export function toReviewRunPickerView(
  runs: readonly CandidateReviewRunSummary[],
): readonly ReviewRunPickerItemView[] {
  return Object.freeze(
    runs.map((run) =>
      Object.freeze({
        runId: run.runId,
        runNumber: run.runNumber,
        strategyId: run.strategyId,
        threadTitle: run.threadTitle,
        threadNumber: run.threadNumber,
        completedAt: run.completedAt.toISOString(),
        undecidedCount: undecidedCount(run),
        approvedCount: run.approvedCount,
        rejectedCount: run.rejectedCount,
        source: run.source,
      }),
    ),
  );
}
