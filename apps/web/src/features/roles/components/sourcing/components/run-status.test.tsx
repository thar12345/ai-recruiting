import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  SourcingRescoreActionState,
  SourcingRunActionState,
  SourcingRunStopActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingRunStatusRunView,
  SourcingRunStatusView,
} from "@/features/roles/sourcing-view-model";
import englishMessages from "../../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { roleId, runId } from "./component-test-fixtures";
import { RunStatus } from "./run-status";

const stopAction = vi.fn<
  (
    previous: SourcingRunStopActionState,
    formData: FormData,
  ) => Promise<SourcingRunStopActionState>
>(async () => ({ status: "stopped" }));
const retryAction = vi.fn<
  (
    previous: SourcingRunActionState,
    formData: FormData,
  ) => Promise<SourcingRunActionState>
>(async () => ({ status: "queued" }));
const findMoreAction = vi.fn<
  (
    previous: SourcingRunActionState,
    formData: FormData,
  ) => Promise<SourcingRunActionState>
>(async () => ({ status: "queued" }));
const rescoreAction = vi.fn<
  (
    previous: SourcingRescoreActionState,
    formData: FormData,
  ) => Promise<SourcingRescoreActionState>
>(async () => ({ status: "complete" }));
const pollHold = vi.fn<(pending: boolean) => void>();

vi.mock("@/features/roles/sourcing-actions", () => ({
  findMoreSourcingMatchesAction: (
    previous: SourcingRunActionState,
    formData: FormData,
  ) => findMoreAction(previous, formData),
  requestSourcingRunRescoreAction: (
    previous: SourcingRescoreActionState,
    formData: FormData,
  ) => rescoreAction(previous, formData),
  runSourcingSearchAction: (
    previous: SourcingRunActionState,
    formData: FormData,
  ) => retryAction(previous, formData),
  stopSourcingRunAction: (
    previous: SourcingRunStopActionState,
    formData: FormData,
  ) => stopAction(previous, formData),
}));

const liveCost = vi.hoisted(() => ({
  value: null as {
    costCapMicroUsd: number | null;
    costMicroUsd: number;
    id: string;
  } | null,
}));

vi.mock("../sourcing-status-poller", () => ({
  useSourcingLiveRunCost: (runId: string) =>
    liveCost.value?.id === runId ? liveCost.value : null,
  useSourcingPollHold: (pending: boolean) => pollHold(pending),
}));

const runStatus = englishMessages.Product.Role.sourcing.components.runStatus;

const threadId = "99999999-9999-4999-8999-999999999999";
const evaluationJobId = "44444444-4444-4444-8444-444444444444";

function runView(
  overrides: Partial<SourcingRunStatusRunView> = {},
): SourcingRunStatusRunView {
  return {
    costCapMicroUsd: 2_500_000,
    costMicroUsd: 210_000,
    evaluationJobId: null,
    failureCode: null,
    findMoreAvailable: false,
    status: "completed",
    stopReason: null,
    ...overrides,
  };
}

function statusView(
  overrides: Partial<SourcingRunStatusView> = {},
): SourcingRunStatusView {
  return {
    outcome: "completed",
    run: runView(),
    runId,
    steps: [{ code: "reading_profiles", detailCount: 87, inFlight: false }],
    stoppable: false,
    ...overrides,
  };
}

function renderStatus(
  status: SourcingRunStatusView,
  props: { readOnly?: boolean } = {},
) {
  return renderWithIntl(
    <RunStatus
      readOnly={props.readOnly ?? false}
      roleId={roleId}
      status={status}
      threadId={threadId}
    />,
  );
}

beforeEach(() => {
  liveCost.value = null;
  for (const action of [
    stopAction,
    retryAction,
    findMoreAction,
    rescoreAction,
  ]) {
    action.mockClear();
  }
  stopAction.mockResolvedValue({ status: "stopped" });
  retryAction.mockResolvedValue({ status: "queued" });
  findMoreAction.mockResolvedValue({ status: "queued" });
  rescoreAction.mockResolvedValue({ status: "complete" });
  pollHold.mockClear();
});

describe("RunStatus steps", () => {
  it("shows the step in flight with a spinner that stops for reduced motion", () => {
    const { container } = renderStatus(
      statusView({
        outcome: "in_progress",
        run: null,
        steps: [
          { code: "read_brains", detailCount: null, inFlight: false },
          { code: "searching", detailCount: null, inFlight: true },
        ],
        stoppable: true,
      }),
    );
    const group = screen.getByRole("group", { name: "Search progress" });
    const rows = within(group).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Read the Role and Company Brains",
      "Searching with Exa",
    ]);
    const spinner = container.querySelector("svg.animate-spin");
    expect(spinner).toHaveClass("motion-reduce:animate-none");
    expect(spinner).toHaveAttribute("aria-hidden", "true");
    expect(rows[0]!.querySelector("svg.animate-spin")).toBeNull();
  });

  it("says how many profiles Exa returned, so far and in the end", () => {
    const { unmount } = renderStatus(
      statusView({
        outcome: "in_progress",
        run: null,
        steps: [
          { code: "searching", detailCount: null, inFlight: false },
          { code: "reading_profiles", detailCount: 12, inFlight: true },
        ],
      }),
    );
    // One row says both the search and the reading.
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(
      screen.getByText("Searching with Exa, 12 profiles returned so far"),
    ).toBeInTheDocument();
    unmount();

    renderStatus(statusView());
    expect(
      screen.getByText("Searched with Exa, which returned 87 profiles"),
    ).toBeInTheDocument();
  });

  it("says one profile in the singular and an unknown count without a number", () => {
    const { unmount } = renderStatus(
      statusView({
        steps: [{ code: "reading_profiles", detailCount: 1, inFlight: false }],
      }),
    );
    expect(
      screen.getByText("Searched with Exa, which returned 1 profile"),
    ).toBeInTheDocument();
    unmount();
    renderStatus(
      statusView({
        steps: [
          { code: "reading_profiles", detailCount: null, inFlight: false },
        ],
      }),
    );
    expect(
      screen.getByText("Searched with Exa and read the profiles"),
    ).toBeInTheDocument();
  });

  it("shows judging with its count while in flight", () => {
    renderStatus(
      statusView({
        outcome: "in_progress",
        run: null,
        steps: [
          { code: "reading_profiles", detailCount: 87, inFlight: false },
          { code: "judging", detailCount: 40, inFlight: true },
        ],
      }),
    );
    expect(screen.getByText("Judging 40 profiles")).toBeInTheDocument();
  });
});

describe("RunStatus cost and stop reasons", () => {
  it("reads the spend against the cap from micro-dollars", () => {
    renderStatus(statusView());
    expect(
      screen.getByText("Spent $0.21 of $2.50 on Exa searches"),
    ).toBeInTheDocument();
  });

  it("reads a spend with no cap on its own", () => {
    renderStatus(
      statusView({ run: runView({ costCapMicroUsd: null, costMicroUsd: 0 }) }),
    );
    expect(screen.getByText("Spent $0.00 on Exa searches")).toBeInTheDocument();
  });

  it("shows the spend the poller read for this run, over the render's", () => {
    liveCost.value = {
      costCapMicroUsd: 2_500_000,
      costMicroUsd: 480_000,
      id: runId,
    };
    renderStatus(statusView());
    expect(
      screen.getByText("Spent $0.48 of $2.50 on Exa searches"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\$0\.21/u)).toBeNull();
  });

  it("shows the server's spend when the poller read another run's", () => {
    liveCost.value = {
      costCapMicroUsd: 2_500_000,
      costMicroUsd: 480_000,
      id: "99999999-0000-4000-8000-000000000000",
    };
    renderStatus(statusView());
    expect(
      screen.getByText("Spent $0.21 of $2.50 on Exa searches"),
    ).toBeInTheDocument();
  });

  it("shows no cost for a run the snapshot does not describe, even with the poller's", () => {
    liveCost.value = {
      costCapMicroUsd: null,
      costMicroUsd: 480_000,
      id: runId,
    };
    renderStatus(statusView({ outcome: "ended", run: null }));
    expect(screen.queryByText(/Spent/u)).not.toBeInTheDocument();
  });

  it("shows no cost for a run the snapshot does not describe", () => {
    renderStatus(statusView({ outcome: "ended", run: null }));
    expect(screen.queryByText(/Spent/u)).not.toBeInTheDocument();
  });

  it.each([
    ["credit_cap", "The search stopped because it reached its cost cap."],
    [
      "pool_exhausted",
      "The search stopped because there is nobody else to read for this proposal.",
    ],
    ["page_cap", "The search stopped because it reached its page limit."],
    [
      "target_reached",
      "The search stopped because it found as many matches as it was asked for.",
    ],
  ] as const)(
    "says in words why a search stopped at %s",
    (stopReason, text) => {
      renderStatus(statusView({ run: runView({ stopReason }) }));
      expect(screen.getByText(text)).toBeInTheDocument();
    },
  );
});

describe("RunStatus Stop search", () => {
  it("is offered while the search is stoppable, and posts only the Role and the run", async () => {
    renderStatus(
      statusView({
        outcome: "in_progress",
        stoppable: true,
        run: runView({ status: "running" }),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop search" }));

    await waitFor(() => expect(stopAction).toHaveBeenCalledOnce());
    expect(Object.fromEntries(stopAction.mock.calls[0]![1].entries())).toEqual({
      roleId,
      runId,
    });
    await waitFor(() => expect(pollHold).toHaveBeenCalledWith(true));
  });

  it("is not offered once the search is no longer stoppable", () => {
    renderStatus(statusView());
    expect(
      screen.queryByRole("button", { name: "Stop search" }),
    ).not.toBeInTheDocument();
  });

  it("says why a search could not be stopped", async () => {
    stopAction.mockResolvedValue({ code: "already-finished", status: "error" });
    renderStatus(statusView({ outcome: "in_progress", stoppable: true }));
    fireEvent.click(screen.getByRole("button", { name: "Stop search" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The search finished before it could be stopped.",
    );
  });

  it("shows a stopped search as stopped and offers nothing more", () => {
    renderStatus(
      statusView({
        outcome: "stopped",
        run: null,
        steps: [{ code: "searching", detailCount: null, inFlight: false }],
      }),
    );
    expect(screen.getByText("Search stopped")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("RunStatus Find more", () => {
  const completed = (run: Partial<SourcingRunStatusRunView>) =>
    statusView({ run: runView({ findMoreAvailable: true, ...run }) });

  it("continues a completed search, posting the Role, the search shown, the chat and a key", async () => {
    renderStatus(completed({ stopReason: "target_reached" }));
    fireEvent.click(screen.getByRole("button", { name: "Find more" }));

    await waitFor(() => expect(findMoreAction).toHaveBeenCalledOnce());
    expect(
      Object.fromEntries(findMoreAction.mock.calls[0]![1].entries()),
    ).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      roleId,
      runId,
      threadId,
    });
    await waitFor(() => expect(pollHold).toHaveBeenCalledWith(true));
  });

  it("says a new search will run and what it can cost, beside the button", () => {
    renderStatus(completed({ stopReason: "target_reached" }));
    expect(
      screen.getByText(
        "Starts a new search with Exa for more people, costing up to $2.50.",
      ),
    ).toBeInTheDocument();
  });

  it("is offered after a search that stopped at its dollar cap, because the child has a cap of its own", () => {
    renderStatus(completed({ stopReason: "credit_cap" }));
    expect(screen.getByRole("button", { name: "Find more" })).toBeEnabled();
    expect(
      screen.getByText(runStatus.stopReasons.creditCap),
    ).toBeInTheDocument();
  });

  it("is hidden when the workspace says no variant is left, or the search did not complete", () => {
    const { unmount } = renderStatus(
      statusView({
        run: runView({
          findMoreAvailable: false,
          stopReason: "target_reached",
        }),
      }),
    );
    expect(screen.queryByRole("button", { name: "Find more" })).toBeNull();
    unmount();
    renderStatus(
      statusView({
        outcome: "failed",
        run: runView({
          failureCode: "provider_timeout",
          findMoreAvailable: true,
        }),
      }),
    );
    expect(screen.queryByRole("button", { name: "Find more" })).toBeNull();
  });

  it.each([
    [
      "plan-exhausted",
      "Every variation of this search has already been tried.",
    ],
    ["continuation-unavailable", "This search can't be continued."],
    [
      "conflict",
      "The search changed before this could start. Reload the page and try again.",
    ],
  ] as const)(
    "drops the button and says why when the door refuses with %s",
    async (code, text) => {
      findMoreAction.mockResolvedValue({ code, status: "error" });
      renderStatus(completed({ stopReason: "target_reached" }));
      fireEvent.click(screen.getByRole("button", { name: "Find more" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(text);
      expect(screen.queryByRole("button", { name: "Find more" })).toBeNull();
      expect(screen.queryByText(/costing up to/u)).toBeNull();
    },
  );

  it("keeps the button when the refusal is not about the search", async () => {
    findMoreAction.mockResolvedValue({ code: "run-active", status: "error" });
    renderStatus(completed({ stopReason: "target_reached" }));
    fireEvent.click(screen.getByRole("button", { name: "Find more" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Find more" })).toBeEnabled();
  });
});

describe("RunStatus failure", () => {
  const failed = (failureCode: string | null, run = true) =>
    statusView({
      outcome: "failed",
      run: run
        ? runView({ evaluationJobId, failureCode, status: "failed" })
        : null,
      steps: [{ code: "searching", detailCount: null, inFlight: false }],
    });

  it("names an Exa rate limit in plain words, with Try again", () => {
    renderStatus(failed("provider_rate_limited"));
    expect(screen.getByText("The search failed")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Exa is limiting how fast we can search right now. Try again in a minute.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(
      screen.queryByText(/provider_rate_limited/u),
    ).not.toBeInTheDocument();
  });

  it.each([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_not_entitled",
    "provider_rate_limited",
    "provider_invalid_request",
    "provider_unavailable",
    "provider_timeout",
    "provider_response_invalid",
    "sourcing_search_outcome_unknown",
    "sourcing_run_spec_invalid",
    "sourcing_scoring_incomplete",
    "role_inactive",
    "requester_inactive",
    "workflow_retries_exhausted",
  ])("has words for the failure code %s", (code) => {
    renderStatus(failed(code));
    const row = screen.getByText("The search failed").closest("div")!;
    expect(row.textContent).not.toContain("Something went wrong.");
    expect(row.textContent).not.toContain(code);
  });

  it("falls back to a plain sentence for a code this build does not know", () => {
    renderStatus(failed("a_future_code"));
    expect(screen.getByText("Something went wrong.")).toBeInTheDocument();
  });

  it("says Try again starts a new search and what it can cost, and a repair that it does not", () => {
    const { unmount } = renderStatus(failed("provider_rate_limited"));
    expect(
      screen.getByText("Starts a new search with Exa that costs up to $2.50."),
    ).toBeInTheDocument();
    unmount();
    renderStatus(failed("sourcing_scoring_incomplete"));
    expect(
      screen.getByText(
        "Judges only the profiles that were not judged. No new search starts.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/costs up to/u)).toBeNull();
  });

  it("draws a failed search the worker never wrote a row for, with its reason and Try again", () => {
    renderStatus(
      statusView({
        outcome: "failed",
        run: runView({
          failureCode: "workflow_retries_exhausted",
          status: "failed",
        }),
        steps: [],
      }),
    );
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(
      screen.getByText(runStatus.failures.workflowRetriesExhausted),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("requests the search again for any failure but scoring, posting no job", async () => {
    renderStatus(failed("provider_rate_limited"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(retryAction).toHaveBeenCalledOnce());
    expect(Object.fromEntries(retryAction.mock.calls[0]![1].entries())).toEqual(
      {
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        roleId,
        runId,
        threadId,
      },
    );
    expect(rescoreAction).not.toHaveBeenCalled();
    await waitFor(() => expect(pollHold).toHaveBeenCalledWith(true));
  });

  it("requests the rescore repair for a search whose scoring was incomplete, naming its job", async () => {
    renderStatus(failed("sourcing_scoring_incomplete"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(rescoreAction).toHaveBeenCalledOnce());
    expect(
      Object.fromEntries(rescoreAction.mock.calls[0]![1].entries()),
    ).toEqual({
      expectedEvaluationJobId: evaluationJobId,
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      roleId,
      runId,
    });
    expect(retryAction).not.toHaveBeenCalled();
  });

  it("posts an empty job fence when none was read, leaving the door to refuse it", async () => {
    renderStatus(
      statusView({
        outcome: "failed",
        run: runView({
          evaluationJobId: null,
          failureCode: "sourcing_scoring_incomplete",
        }),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(rescoreAction).toHaveBeenCalledOnce());
    expect(rescoreAction.mock.calls[0]![1].get("expectedEvaluationJobId")).toBe(
      "",
    );
  });

  it("offers no Try again for an older run the snapshot does not describe", () => {
    renderStatus(failed(null, false));
    expect(screen.getByText("Something went wrong.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says why Try again was refused", async () => {
    retryAction.mockResolvedValue({ code: "run-active", status: "error" });
    renderStatus(failed("provider_timeout"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A search is already running on this Role.",
    );
  });

  it("says why the repair was refused", async () => {
    rescoreAction.mockResolvedValue({ code: "conflict", status: "error" });
    renderStatus(failed("sourcing_scoring_incomplete"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The search changed before this could start. Reload the page and try again.",
    );
  });
});

describe("RunStatus in a read-only chat", () => {
  it("shows the run and offers nothing to do", () => {
    renderStatus(
      statusView({
        outcome: "failed",
        run: runView({
          failureCode: "provider_timeout",
          findMoreAvailable: true,
        }),
        stoppable: true,
      }),
      { readOnly: true },
    );
    expect(screen.getByText("The search failed")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
