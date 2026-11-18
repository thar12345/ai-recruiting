import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"));

import { toJobStatusModel } from "@/features/chat/job-watch-view-model";
import type { ChatJobWatch } from "@/features/chat/job-watch-contract";
import { PackPanelHostProvider } from "@/features/chat/pack-panel-host";
import { followHistory } from "@/test/next-navigation-search-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import { JobStatusCardView } from "./job-status-card-view";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function watch(overrides: Partial<ChatJobWatch> = {}): ChatJobWatch {
  return {
    costCapMicroUsd: null,
    costMicroUsd: 0,
    failureCode: null,
    matchCount: null,
    nearMissCount: null,
    roleId: id(8),
    runId: id(9),
    runNumber: 2,
    scannedCount: null,
    settledAt: null,
    state: "searching",
    toolCallId: id(5),
    watchId: id(4),
    ...overrides,
  };
}
const ended = {
  settledAt: "2026-11-13T10:05:00.000Z",
};

function draw(value: ChatJobWatch | null, halted = false) {
  renderWithIntl(
    <JobStatusCardView halted={halted} model={toJobStatusModel(value)} />,
  );
  return screen.getByRole("group", {
    name: value?.runNumber === 2 ? "Search 2 status" : "Search status",
  });
}

describe("JobStatusCardView", () => {
  it("names the search and starts at the first step, also before its watch is read", () => {
    const card = draw(null);
    expect(card).toBeVisible();
    const steps = within(
      within(card).getByRole("list", { name: "Progress" }),
    ).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "StartingIn progress",
      "SearchingWaiting",
      "Judging the profilesWaiting",
    ]);
    expect(
      within(card).queryByRole("link", { name: /Candidates/u }),
    ).not.toBeInTheDocument();
  });

  it("gives each step its state as words, not as an icon or a colour alone", () => {
    const card = draw(watch({ scannedCount: 40, state: "judging" }));
    const steps = within(card).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "StartingDone",
      "SearchingDone",
      "Reading 40 profilesDone",
      "Judging the profilesIn progress",
    ]);
    for (const step of steps)
      expect(step.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("says Reading N profiles while the search reads", () => {
    const card = draw(watch({ scannedCount: 40 }));
    expect(
      within(within(card).getByRole("list")).getByText("Reading 40 profiles"),
    ).toBeVisible();
  });

  it("uses the singular for one profile", () => {
    const card = draw(watch({ scannedCount: 1 }));
    expect(
      within(within(card).getByRole("list")).getByText("Reading 1 profile"),
    ).toBeVisible();
  });

  it("announces only the current step, politely, as one status line", () => {
    const card = draw(watch({ scannedCount: 40 }));
    const statuses = within(card).getAllByRole("status");
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toHaveTextContent("Reading 40 profiles");
    expect(statuses[0]).toHaveClass("sr-only");
  });

  it("spins only the current step and stops the motion for reduced motion", () => {
    const card = draw(watch());
    const spinners = card.querySelectorAll("svg.animate-spin");
    expect(spinners).toHaveLength(1);
    expect(spinners[0]).toHaveClass("motion-reduce:animate-none");
  });

  it("shows a finished search as one line with its match count, and no steps", () => {
    const card = draw(
      watch({
        ...ended,
        matchCount: 7,
        nearMissCount: 3,
        state: "done",
      }),
    );
    expect(within(card).getByRole("status")).toHaveTextContent(
      "Done: 7 matches and 3 near misses",
    );
    expect(within(card).queryByRole("list")).not.toBeInTheDocument();
  });

  it("says Done with the singular and with no counts", () => {
    const one = draw(watch({ ...ended, matchCount: 1, state: "done" }));
    expect(within(one).getByRole("status")).toHaveTextContent(
      /^Done: 1 match$/u,
    );
  });

  it("says Done alone when the run recorded no counts", () => {
    const card = draw(watch({ ...ended, state: "done" }));
    expect(within(card).getByRole("status")).toHaveTextContent(/^Done$/u);
  });

  it("shows a stopped search as the word Stopped", () => {
    const card = draw(watch({ ...ended, state: "stopped" }));
    expect(within(card).getByRole("status")).toHaveTextContent(/^Stopped$/u);
    expect(within(card).queryByRole("list")).not.toBeInTheDocument();
  });

  it.each([
    ["provider_timeout", "Exa took too long to answer."],
    [
      "requester_inactive",
      "The person who started this search no longer has access, so the search stopped.",
    ],
    [null, "Something went wrong."],
  ] as const)(
    "shows a failed search as the word Failed with its reason for %s",
    (failureCode, reason) => {
      const card = draw(watch({ ...ended, failureCode, state: "failed" }));
      expect(within(card).getByRole("status")).toHaveTextContent(
        `Failed: ${reason}`,
      );
    },
  );

  it("links to the Role's Candidates tab and nowhere else", () => {
    const card = draw(watch());
    const links = within(card).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName("Open the Candidates tab");
    expect(links[0]).toHaveAttribute("href", `/roles/${id(8)}/candidates`);
  });

  it("keeps the link on a settled search, and draws no link without a Role", () => {
    const settled = draw(
      watch({
        ...ended,
        state: "failed",
        failureCode: "provider_timeout",
      }),
    );
    expect(within(settled).getByRole("link")).toBeVisible();
  });

  it("shows what the search has cost, with its cap when it has one", () => {
    const capped = draw(
      watch({ costCapMicroUsd: 500_000, costMicroUsd: 21_000 }),
    );
    expect(within(capped).getByText("Spent $0.02 of $0.50")).toBeVisible();
  });

  it("shows the cost without a cap when the run has none", () => {
    const card = draw(watch({ costMicroUsd: 21_000 }));
    expect(within(card).getByText("Spent $0.02")).toBeVisible();
  });

  it("shows no cost line before anything was spent", () => {
    const card = draw(watch());
    expect(within(card).queryByText(/Spent/u)).not.toBeInTheDocument();
  });

  it("asks for a reload once the poller gave up, and says so in the live region", () => {
    const moving = draw(watch(), true);
    const message =
      "This status stopped updating. Reload the page to see where the search is.";
    expect(within(moving).getAllByText(message)).toHaveLength(2);
    expect(within(moving).getByRole("status")).toHaveTextContent(message);
  });

  it("says nothing about reloading for a search that already ended", () => {
    const card = draw(watch({ ...ended, matchCount: 2, state: "done" }), true);
    expect(
      within(card).queryByText(/Reload the page/u),
    ).not.toBeInTheDocument();
  });
});

describe("JobStatusCardView live region", () => {
  const modelOf = (value: ChatJobWatch | null) => toJobStatusModel(value);
  const searching = watch({ scannedCount: 40 });

  it("keeps one live region mounted from running to every ending, changing only its words", () => {
    for (const [value, words] of [
      [
        watch({
          ...ended,
          matchCount: 7,
          nearMissCount: 2,
          state: "done",
        }),
        "Done: 7 matches and 2 near misses",
      ],
      [watch({ ...ended, state: "stopped" }), "Stopped"],
      [
        watch({ ...ended, failureCode: "provider_timeout", state: "failed" }),
        "Failed: Exa took too long to answer.",
      ],
    ] as const) {
      const view = renderWithIntl(
        <JobStatusCardView halted={false} model={modelOf(searching)} />,
      );
      const region = within(
        screen.getByRole("group", { name: "Search 2 status" }),
      ).getByRole("status");
      expect(region).toHaveTextContent("Reading 40 profiles");

      view.rerender(
        <JobStatusCardView halted={false} model={modelOf(value)} />,
      );
      const after = within(
        screen.getByRole("group", { name: "Search 2 status" }),
      ).getByRole("status");
      expect(after).toBe(region);
      expect(after).toHaveTextContent(words);
      view.unmount();
    }
  });

  it("holds the live region through the steps, the halted note and the ending", () => {
    const view = renderWithIntl(
      <JobStatusCardView halted={false} model={modelOf(watch())} />,
    );
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Searching");
    view.rerender(
      <JobStatusCardView halted model={modelOf(watch({ scannedCount: 40 }))} />,
    );
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent(/Reload the page/u);
    view.rerender(
      <JobStatusCardView
        halted={false}
        model={modelOf(watch({ ...ended, state: "stopped" }))}
      />,
    );
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent(/^Stopped$/u);
  });

  it("gives the visible ending no live role of its own, so nothing is announced twice", () => {
    renderWithIntl(
      <JobStatusCardView
        halted={false}
        model={modelOf(watch({ ...ended, state: "stopped" }))}
      />,
    );
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByText("Stopped")).toHaveLength(2);
  });
});

describe("JobStatusCardView pack opener", () => {
  let restore: () => void = () => undefined;
  beforeEach(() => {
    restore = followHistory();
  });
  afterEach(() => {
    restore();
  });

  const finished = watch({
    matchCount: 7,
    nearMissCount: 3,
    settledAt: ended.settledAt,
    state: "done",
  });

  it("offers Open Candidate Pack on a finished search where the chat has a panel, and opens it", () => {
    renderWithIntl(
      <PackPanelHostProvider turnOf={new Map()}>
        <JobStatusCardView halted={false} model={toJobStatusModel(finished)} />
      </PackPanelHostProvider>,
    );
    const open = screen.getByRole("button", { name: "Open Candidate Pack" });
    fireEvent.click(open);
    const params = new URLSearchParams(location.search);
    expect(params.get("pack")).toBe(id(9));
    expect(params.get("role")).toBe(id(8));
    expect(params.get("call")).toBe(id(5));
  });

  it("offers it on no search that is not done, and where there is no panel", () => {
    for (const unfinished of [
      watch({ state: "searching" }),
      watch({ settledAt: ended.settledAt, state: "failed" }),
      watch({ settledAt: ended.settledAt, state: "stopped" }),
    ]) {
      const { unmount } = renderWithIntl(
        <PackPanelHostProvider turnOf={new Map()}>
          <JobStatusCardView
            halted={false}
            model={toJobStatusModel(unfinished)}
          />
        </PackPanelHostProvider>,
      );
      expect(
        screen.queryByRole("button", { name: "Open Candidate Pack" }),
      ).toBeNull();
      unmount();
    }
    renderWithIntl(
      <JobStatusCardView halted={false} model={toJobStatusModel(finished)} />,
    );
    expect(
      screen.queryByRole("button", { name: "Open Candidate Pack" }),
    ).toBeNull();
  });
});
