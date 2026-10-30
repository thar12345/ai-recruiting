import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CandidateReviewRunSummary } from "@provena/application";
import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import { linkStatus } from "@/test/next-link-stub";
import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  ReviewRunPicker,
  ReviewRunsUnavailableAlert,
  type ReviewRunPickerCurrentRun,
} from "./review-run-picker";

const mocks = vi.hoisted(() => ({ search: "" }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));

const roleId = "11111111-1111-4111-8111-111111111111";
const chatId = "66666666-6666-4666-8666-666666666666";
const otherChatId = "88888888-8888-4888-8888-888888888888";
const pendingRun: CandidateReviewRunSummary = {
  runId: "22222222-2222-4222-8222-222222222222",
  runNumber: 12,
  completedAt: new Date("2026-09-21T12:00:00Z"),
  storedCount: 60,
  pendingCount: 57,
  skippedCount: 3,
  approvedCount: 0,
  rejectedCount: 0,
  unavailableCount: 0,
  entryPass: "pending",
  entryResultId: "33333333-3333-4333-8333-333333333333",
  source: "crust_search",
  strategyId: chatId,
  threadTitle: null,
  threadNumber: 1,
};
const skippedRun: CandidateReviewRunSummary = {
  ...pendingRun,
  runId: "44444444-4444-4444-8444-444444444444",
  runNumber: 3,
  storedCount: 8,
  pendingCount: 0,
  skippedCount: 2,
  approvedCount: 6,
  entryPass: "skipped",
  entryResultId: "55555555-5555-4555-8555-555555555555",
};
const currentRun: ReviewRunPickerCurrentRun = {
  runId: "99999999-9999-4999-8999-999999999999",
  runNumber: 14,
  source: "crust_search",
  completedAt: "2026-09-25T09:00:00.000Z",
  undecidedCount: 4,
};

const loaded = (
  runs: readonly CandidateReviewRunSummary[],
  hasMore = false,
): CandidateReviewRunsData => ({
  status: "ready",
  result: { outcome: "loaded", runs, hasMore },
});

function renderPicker(
  props: Partial<Parameters<typeof ReviewRunPicker>[0]> = {},
) {
  return renderWithIntl(
    <ReviewRunPicker
      currentRun={null}
      currentSearch=""
      currentThreadId={chatId}
      reviewRuns={loaded([pendingRun, skippedRun])}
      roleId={roleId}
      view="focus"
      {...props}
    />,
  );
}

async function openMenu(triggerName: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: triggerName }));
  return screen.findAllByRole("menuitem");
}

describe("review run picker", () => {
  it("counts pending and skipped rows as undecided and opens each run on Review", async () => {
    renderPicker();

    const items = await openMenu("Choose a run");
    expect(items.map((item) => item.textContent)).toEqual([
      "Run 12 · Sep 21 · 60 undecided",
      "Run 3 · Sep 21 · 2 undecided",
    ]);
    expect(items[0]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${chatId}&run=${pendingRun.runId}`,
    );
    expect(items[1]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${chatId}&run=${skippedRun.runId}`,
    );
    expect(
      screen.queryByRole("menuitem", { name: /Resume review|Review skipped/u }),
    ).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Show older runs" }),
    ).toBeNull();
  });

  it("labels an import run as an import, in this chat and in another", async () => {
    const importRun: CandidateReviewRunSummary = {
      ...pendingRun,
      runNumber: 5,
      source: "linkedin_url_import",
    };
    renderPicker({
      reviewRuns: loaded([
        importRun,
        {
          ...importRun,
          runId: "77777777-7777-4777-8777-777777777777",
          runNumber: 6,
          strategyId: otherChatId,
          threadTitle: "Fintech SDRs",
        },
      ]),
    });

    const items = await openMenu("Choose a run");
    expect(items.map((item) => item.textContent)).toEqual([
      "Import 5 · Sep 21 · 60 undecided",
      "Import 6 · Sep 21 · 60 undecided · Chat: Fintech SDRs",
    ]);
  });

  it("labels the run in view as an import, with and without its counts", () => {
    const view = renderPicker({
      currentRun: { ...currentRun, source: "linkedin_url_import" },
    });
    expect(
      screen.getByRole("button", { name: "Import 14 · Sep 25 · 4 undecided" }),
    ).toBeInTheDocument();
    view.unmount();

    renderPicker({
      currentRun: {
        ...currentRun,
        completedAt: null,
        source: "linkedin_url_import",
        undecidedCount: null,
      },
    });
    expect(
      screen.getByRole("button", { name: "Import 14" }),
    ).toBeInTheDocument();
  });

  it("carries the Cards view to every run it opens (PRO-370)", async () => {
    renderPicker({ currentRun, view: "cards" });

    const items = await openMenu("Run 14 · Sep 25 · 4 undecided");
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item.getAttribute("href")).toMatch(/&resultsView=cards$/u);
    }
  });

  it("lists the run on screen first, once, even when the Role-wide list holds it", async () => {
    renderPicker({
      currentRun: {
        ...currentRun,
        runId: pendingRun.runId,
        runNumber: 12,
        completedAt: "2026-09-21T12:00:00.000Z",
        undecidedCount: 5,
      },
    });

    const items = await openMenu("Run 12 · Sep 21 · 5 undecided");
    expect(items.map((item) => item.textContent)).toEqual([
      "Run 12 · Sep 21 · 5 undecided",
      "Run 3 · Sep 21 · 2 undecided",
    ]);
    expect(items[0]).toHaveAttribute("aria-current", "true");
    expect(items[1]).not.toHaveAttribute("aria-current");
  });

  it("lists the run on screen when the Role-wide list omits it", async () => {
    renderPicker({ currentRun });

    const items = await openMenu("Run 14 · Sep 25 · 4 undecided");
    expect(items.map((item) => item.textContent)).toEqual([
      "Run 14 · Sep 25 · 4 undecided",
      "Run 12 · Sep 21 · 60 undecided",
      "Run 3 · Sep 21 · 2 undecided",
    ]);
    expect(items[0]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${chatId}&run=${currentRun.runId}`,
    );
  });

  it("dates a run by its UTC day", async () => {
    renderPicker({
      currentRun: { ...currentRun, completedAt: "2026-09-21T23:30:00.000Z" },
    });
    expect(
      screen.getByRole("button", { name: "Run 14 · Sep 21 · 4 undecided" }),
    ).toBeVisible();
  });

  it.each<[string, Partial<ReviewRunPickerCurrentRun>]>([
    ["has no count yet", { undecidedCount: null }],
    ["has not completed", { completedAt: null, undecidedCount: null }],
    ["has no date", { completedAt: null }],
  ])("names a run that %s by its number alone", (_name, overrides) => {
    renderPicker({ currentRun: { ...currentRun, ...overrides } });
    expect(screen.getByRole("button", { name: "Run 14" })).toBeVisible();
  });

  it("offers the picker with no run on screen only when other runs exist", () => {
    renderPicker({ currentRun: null });
    expect(screen.getByRole("button", { name: "Choose a run" })).toBeVisible();
  });

  it("pages from the last returned run number when older unfinished work exists", async () => {
    renderPicker({ reviewRuns: loaded([pendingRun, skippedRun], true) });

    const items = await openMenu("Choose a run");
    const more = items.at(-1)!;
    expect(more).toHaveTextContent("Show older runs");
    expect(more).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&reviewRunsBefore=3`,
    );
  });

  it("keeps the chat, the run and the results state when paging older runs, and drops the open candidate", async () => {
    renderPicker({
      currentRun,
      currentSearch: `thread=${chatId}&run=${currentRun.runId}&resultsPage=2&candidate=77777777-7777-4777-8777-777777777777&reviewRunsBefore=9`,
      reviewRuns: loaded([pendingRun, skippedRun], true),
    });

    const items = await openMenu(/^Run 14/u);
    expect(items.at(-1)).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${chatId}&run=${currentRun.runId}&reviewRunsBefore=3&resultsPage=2`,
    );
  });

  it("labels a run of another chat with its title and opens it in that chat", async () => {
    renderPicker({
      currentRun,
      reviewRuns: loaded([
        { ...pendingRun, threadTitle: "Fintech SDRs", strategyId: otherChatId },
        { ...skippedRun, strategyId: otherChatId, threadTitle: null },
        { ...skippedRun, runId: "12121212-1212-4212-8212-121212121212" },
      ]),
    });

    const items = await openMenu(/^Run 14/u);
    expect(items.map((item) => item.textContent)).toEqual([
      "Run 14 · Sep 25 · 4 undecided",
      "Run 12 · Sep 21 · 60 undecided · Chat: Fintech SDRs",
      "Run 3 · Sep 21 · 2 undecided · Chat: New chat",
      "Run 3 · Sep 21 · 2 undecided",
    ]);
    expect(items[1]).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${otherChatId}&run=${pendingRun.runId}`,
    );
  });

  it("reports a failed read, keeping the run on screen and offering nothing else", async () => {
    renderPicker({ currentRun, reviewRuns: { status: "unavailable" } });

    const items = await openMenu(/^Run 14/u);
    expect(items).toHaveLength(1);
    expect(
      screen.queryByRole("menuitem", { name: "Show older runs" }),
    ).toBeNull();
  });

  it("renders nothing for a failed read with no run on screen", () => {
    const { container } = renderPicker({
      reviewRuns: { status: "unavailable" },
    });
    expect(container).toBeEmptyDOMElement();
  });

  it.each<CandidateReviewRunsData>([
    {
      status: "ready",
      result: { outcome: "loaded", runs: [], hasMore: false },
    },
    { status: "ready", result: { outcome: "actor_forbidden" } },
  ])(
    "lists only the run on screen when no other run was returned (%#)",
    async (reviewRuns) => {
      renderPicker({ currentRun, reviewRuns });
      expect(await openMenu(/^Run 14/u)).toHaveLength(1);
    },
  );

  it.each<CandidateReviewRunsData>([
    {
      status: "ready",
      result: { outcome: "loaded", runs: [], hasMore: false },
    },
    { status: "ready", result: { outcome: "actor_forbidden" } },
  ])(
    "shows nothing when no run is on screen and none was returned (%#)",
    (reviewRuns) => {
      const { container } = renderPicker({ reviewRuns });
      expect(container).toBeEmptyDOMElement();
    },
  );

  it("shows nothing when the Role has no chat to open a run in", () => {
    const { container } = renderPicker({
      currentRun,
      currentThreadId: null,
      reviewRuns: loaded([]),
    });
    expect(container).toBeEmptyDOMElement();
  });
});

describe("review runs unavailable alert", () => {
  it("says the saved runs are unavailable and that the candidates remain", () => {
    renderWithIntl(<ReviewRunsUnavailableAlert />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saved review runs aren't available right now",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The candidates below are still available.",
    );
  });
});

describe("review run picker pending state", () => {
  beforeEach(() => {
    mocks.search = "";
    linkStatus.pending = false;
  });

  const opening = (label: string) =>
    englishMessages.Product.Common.opening.replace("{target}", label);

  it("names the chosen run on the trigger at once, with a status, until the server's run matches", async () => {
    const { rerender } = renderPicker({ currentRun });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await openMenu(/^Run 14/u);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Run 12 · Sep 21 · 60 undecided" }),
    );

    const trigger = screen.getByRole("button", {
      name: "Run 12 · Sep 21 · 60 undecided",
    });
    expect(trigger.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      opening("Run 12 · Sep 21 · 60 undecided"),
    );

    rerender(
      <ReviewRunPicker
        currentRun={{
          ...currentRun,
          runId: pendingRun.runId,
          runNumber: 12,
          completedAt: "2026-09-21T12:00:00.000Z",
          undecidedCount: 60,
        }}
        currentSearch=""
        currentThreadId={chatId}
        reviewRuns={loaded([pendingRun, skippedRun])}
        roleId={roleId}
        view="focus"
      />,
    );

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(
      screen
        .getByRole("button", { name: "Run 12 · Sep 21 · 60 undecided" })
        .querySelector(".animate-spin"),
    ).toBeNull();
  });

  it("stops showing the chosen run when the URL's query moves on under the same run", async () => {
    const { rerender } = renderPicker({ currentRun });
    await openMenu(/^Run 14/u);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Run 3 · Sep 21 · 2 undecided" }),
    );
    expect(screen.getByRole("status")).not.toBeEmptyDOMElement();

    mocks.search = "run=elsewhere";
    rerender(
      <ReviewRunPicker
        currentRun={currentRun}
        currentSearch="run=elsewhere"
        currentThreadId={chatId}
        reviewRuns={loaded([pendingRun, skippedRun])}
        roleId={roleId}
        view="focus"
      />,
    );

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(
      screen.getByRole("button", { name: "Run 14 · Sep 25 · 4 undecided" }),
    ).toBeVisible();
  });

  it("goes back to the run on screen when it is chosen again", async () => {
    renderPicker({ currentRun });
    await openMenu(/^Run 14/u);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Run 3 · Sep 21 · 2 undecided" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Run 3/u }));
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Run 14 · Sep 25 · 4 undecided",
      }),
    );

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(
      screen.getByRole("button", { name: "Run 14 · Sep 25 · 4 undecided" }),
    ).toBeVisible();
  });
});
