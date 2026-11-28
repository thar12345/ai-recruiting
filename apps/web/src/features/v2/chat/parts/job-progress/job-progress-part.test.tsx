import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  jobProgressFailedSample,
  jobProgressRunningSample,
  jobProgressSample,
} from "@/features/v2/sample-data/chat/job-progress";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { JobProgressPart } from "./job-progress-part";
import { jobProgressPollMs } from "./use-job-progress-polling";
import type { JobProgressData } from "./schema";

function renderPart(data: JobProgressData) {
  const { actions, calls } = recordingV2ChatPartActions();
  const view = renderWithIntl(
    <JobProgressPart data={data} actions={actions} />,
  );

  return { ...view, calls };
}

function stepItem(label: string): HTMLElement {
  const item = within(screen.getByRole("list", { name: "Steps" }))
    .getByText(label)
    .closest("li");

  if (item === null) throw new Error(`No step named ${label}`);

  return item;
}

function expectNoActionCalls(calls: ReturnType<typeof renderPart>["calls"]) {
  for (const list of Object.values(calls)) expect(list).toEqual([]);
}

describe("JobProgressPart", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a completed job with its notes and when it finished and runs next", () => {
    const { calls } = renderPart(jobProgressSample);

    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Talent intelligence refresh",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", {
        name: "Job progress Talent intelligence refresh",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Talent intelligence refresh: Completed",
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(
      within(stepItem("Check tracked companies")).getByText("8 companies"),
    ).toBeInTheDocument();
    expect(
      within(stepItem("Update signals")).getByText("4 gained, 2 lost"),
    ).toBeInTheDocument();
    expect(screen.getByText("Finished at 06:16")).toBeInTheDocument();
    expect(
      screen.getByText("next refresh tomorrow at 06:00"),
    ).toBeInTheDocument();
    expectNoActionCalls(calls);
  });

  it("shows a running job with the live step in bold words and the next step pending", () => {
    renderPart(jobProgressRunningSample);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Sourcing cycle 4 · Founding Engineer: Running",
    );
    const live = stepItem("Judge profiles");

    expect(live).toHaveAttribute("data-status", "inProgress");
    expect(within(live).getByText("In progress")).toBeInTheDocument();
    const queued = stepItem("Add to the review queue");

    expect(queued).toHaveAttribute("data-status", "pending");
    expect(within(queued).getByText("Pending")).toHaveClass("sr-only");
    expect(screen.getByText("Started 2 minutes ago")).toBeInTheDocument();
    expect(screen.getByText("$12.40 spent so far")).toBeInTheDocument();
  });

  it("shows a failed job with the failed step, the reason and that nothing was charged", () => {
    const { calls } = renderPart(jobProgressFailedSample);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Contact enrichment · Oliver Grant: Failed",
    );
    const failed = stepItem("Look up email");

    expect(failed).toHaveAttribute("data-status", "failed");
    expect(within(failed).getByText("Failed")).toBeInTheDocument();
    expect(
      screen.getByText("The provider timed out. Nothing was charged."),
    ).toBeInTheDocument();
    expectNoActionCalls(calls);
  });

  it("says what a failed job was charged when it was charged", () => {
    renderPart({
      job: "enrichment",
      title: "Contact enrichment · Oliver Grant",
      status: "failed",
      steps: [{ label: "Look up email", status: "failed" }],
      reason: "The provider timed out.",
      chargedCents: 120,
    });

    expect(
      screen.getByText("The provider timed out. $1.20 was charged."),
    ).toBeInTheDocument();
  });

  it("tints the failed status without relying on colour alone", () => {
    renderPart(jobProgressFailedSample);

    const pill = screen
      .getAllByText("Failed")
      .find((element) => element.dataset.slot === "v2-tag");

    expect(pill).toHaveClass("bg-v2-error/10", "text-v2-error");
    expect(pill).not.toHaveClass("border-v2-input");
  });

  it("shows a note instead of the status word and keeps the status for screen readers", () => {
    renderPart({
      ...jobProgressSample,
      steps: [
        {
          label: "Check tracked companies",
          status: "done",
          note: "8 companies",
        },
      ],
    });
    const done = stepItem("Check tracked companies");

    expect(within(done).getByText("Done")).toHaveClass("sr-only");
    expect(within(done).getByText("8 companies")).not.toHaveClass("sr-only");
  });

  it("finishes just now with its spend once the scripted polls run out, then stops polling", () => {
    renderPart(jobProgressRunningSample);

    expect(vi.getTimerCount()).toBe(1);
    act(() => {
      vi.advanceTimersByTime(jobProgressPollMs);
    });

    expect(stepItem("Add to the review queue")).toHaveAttribute(
      "data-status",
      "inProgress",
    );
    expect(screen.getByRole("status")).toHaveTextContent(": Running");
    expect(screen.getByText("$16.10 spent so far")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(jobProgressPollMs);
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Sourcing cycle 4 · Founding Engineer: Completed",
    );
    expect(screen.getByText("Finished just now")).toBeInTheDocument();
    expect(screen.getByText("$18.20 spent")).toBeInTheDocument();
    expect(screen.queryByText(/^next /u)).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      vi.advanceTimersByTime(jobProgressPollMs * 3);
    });

    expect(screen.getByRole("status")).toHaveTextContent(": Completed");
  });

  it("sets no timer for a running job with no scripted polls", () => {
    renderPart({
      job: "sourcingCycle",
      title: "Sourcing cycle 4 · Founding Engineer",
      status: "running",
      steps: [{ label: "Judge profiles", status: "inProgress" }],
      startedMinutesAgo: 2,
      spendCents: 1240,
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("sets no timer for a finished or failed job", () => {
    renderPart(jobProgressSample);
    renderPart(jobProgressFailedSample);

    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears its timer when it unmounts mid-run", () => {
    const { unmount } = renderPart(jobProgressRunningSample);

    expect(vi.getTimerCount()).toBe(1);
    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  it("names its group by its own heading for two cards at once", () => {
    const { actions } = recordingV2ChatPartActions();

    renderWithIntl(
      <>
        <JobProgressPart data={jobProgressSample} actions={actions} />
        <JobProgressPart data={jobProgressFailedSample} actions={actions} />
      </>,
    );

    expect(
      screen.getByRole("group", {
        name: "Job progress Talent intelligence refresh",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", {
        name: "Job progress Contact enrichment · Oliver Grant",
      }),
    ).toBeInTheDocument();
  });
});
