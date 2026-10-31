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

vi.mock("../sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => pollHold(pending),
}));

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

  it("says how many profiles were read, so far and in the end", () => {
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
      screen.getByText("Searching with Exa, 12 profiles read so far"),
    ).toBeInTheDocument();
    unmount();

    renderStatus(statusView());
    expect(
      screen.getByText("Searched with Exa and read 87 profiles"),
    ).toBeInTheDocument();
  });

  it("says one profile in the singular and an unknown count without a number", () => {
    const { unmount } = renderStatus(
      statusView({
        steps: [{ code: "reading_profiles", detailCount: 1, inFlight: false }],
      }),
    );
    expect(
      screen.getByText("Searched with Exa and read 1 profile"),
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
    expect(screen.getByText("Spent $0.21 of $2.50")).toBeInTheDocument();
  });

  it("reads a spend with no cap on its own", () => {
    renderStatus(
      statusView({ run: runView({ costCapMicroUsd: null, costMicroUsd: 0 }) }),
    );
    expect(screen.getByText("Spent $0.00")).toBeInTheDocument();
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

  it("continues a completed search, posting the Role, the chat and a key", async () => {
    renderStatus(completed({ stopReason: "target_reached" }));
    fireEvent.click(screen.getByRole("button", { name: "Find more" }));

    await waitFor(() => expect(findMoreAction).toHaveBeenCalledOnce());
    expect(
      Object.fromEntries(findMoreAction.mock.calls[0]![1].entries()),
    ).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      roleId,
      threadId,
    });
    await waitFor(() => expect(pollHold).toHaveBeenCalledWith(true));
  });

  it.each(["credit_cap", "pool_exhausted"] as const)(
    "is hidden once the search stopped at %s",
    (stopReason) => {
      renderStatus(completed({ stopReason }));
      expect(
        screen.queryByRole("button", { name: "Find more" }),
      ).not.toBeInTheDocument();
    },
  );

  it("is hidden when no variants are left, or the search did not complete", () => {
    const { unmount } = renderStatus(
      statusView({ run: runView({ findMoreAvailable: false }) }),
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

  it("says why a continuation was refused", async () => {
    findMoreAction.mockResolvedValue({
      code: "plan-exhausted",
      status: "error",
    });
    renderStatus(completed({ stopReason: "target_reached" }));
    fireEvent.click(screen.getByRole("button", { name: "Find more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Every variation of this search has already been tried.",
    );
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

  it("requests the search again for any failure but scoring, posting no run", async () => {
    renderStatus(failed("provider_rate_limited"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(retryAction).toHaveBeenCalledOnce());
    expect(Object.fromEntries(retryAction.mock.calls[0]![1].entries())).toEqual(
      {
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        roleId,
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
