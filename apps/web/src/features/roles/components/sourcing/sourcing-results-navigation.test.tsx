import {
  act,
  fireEvent,
  render as renderPlain,
  screen,
} from "@testing-library/react";
import {
  Suspense,
  use,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  search: "",
}));
vi.mock("./sourcing-status-poller", () => ({
  useSourcingAddressWriter: () => (url: string) =>
    history.replaceState(null, "", url),
  useSourcingPollHold: () => undefined,
  useSourcingStatusRun: () => undefined,
}));
vi.mock("@/features/roles/sourcing-actions", () => ({
  requestSourcingRunRescoreAction: vi.fn(),
}));
vi.mock("@/features/roles/linkedin-import-actions", () => ({
  importLinkedInProfilesAction: vi.fn(),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: vi.fn(),
  rejectCandidateFromResultsAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mocks.push,
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));

import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import { sourcingResultsQuerySignature } from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { decisionActor } from "./results-test-harness";
import { SourcingResults } from "./sourcing-results";
import {
  data,
  query,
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
const copy = englishMessages.Product.Role.sourcing;
const checklistRun = Object.freeze({
  ...run,
  judgementCriteriaCount: 0,
  kind: "checklist" as const,
  matchCount: 2,
  nearMissCount: 1,
  hiddenCount: 0,
});

/** What `router.push` does under the App Router: it updates state inside the
 * transition, and the new page is not ready yet. The update suspends, so the
 * transition stays pending and the old page stays up until `release`. */
let holdNavigation: () => void = () => undefined;
function NeverReady({ hold }: Readonly<{ hold: Promise<never> | null }>) {
  if (hold !== null) use(hold);
  return null;
}
function HeldRouter({ children }: Readonly<{ children: ReactNode }>) {
  const [hold, setHold] = useState<Promise<never> | null>(null);
  useEffect(() => {
    holdNavigation = () => setHold(new Promise<never>(() => undefined));
  }, []);
  return (
    <Suspense fallback={null}>
      {children}
      <NeverReady hold={hold} />
    </Suspense>
  );
}

function renderHeld(
  dataValue: SourcingResultsData,
  state = query,
): ReturnType<typeof renderPlain> {
  const element: ReactElement = (
    <HeldRouter>
      <SourcingResults
        actor={decisionActor}
        candidateId={null}
        data={dataValue}
        reviewRuns={noOtherRuns}
        roleId={roleId}
        query={state}
        querySignature={sourcingResultsQuerySignature(
          new URLSearchParams(mocks.search),
        )}
      />
    </HeldRouter>
  );
  return renderWithIntl(element);
}

async function choose(name: string, option: string) {
  const trigger = screen.getByRole("combobox", { name });
  await act(async () => {
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
  const item = await screen.findByRole("option", { name: option });
  await act(async () => {
    item.focus();
    fireEvent.keyDown(item, { key: "Enter" });
  });
}

const results = () => document.querySelector("[aria-busy]") as HTMLElement;
/** The results' own live region, the first thing in the busy region. */
const loadingStatus = () => {
  const region = results().firstElementChild;
  if (region === null || region.getAttribute("role") !== "status") {
    throw new Error("The results' live region is missing.");
  }
  return region as HTMLElement;
};

describe("SourcingResults navigation feedback", () => {
  let replaceState: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    replaceState = vi
      .spyOn(history, "replaceState")
      .mockImplementation(() => {});
    mocks.search = "";
    mocks.push.mockReset().mockImplementation(() => holdNavigation());
  });
  afterEach(() => {
    replaceState.mockRestore();
  });

  it("keeps a status region mounted and idle while nothing is loading", () => {
    renderHeld(data());

    expect(results()).toHaveAttribute("aria-busy", "false");
    expect(loadingStatus()).toBeEmptyDOMElement();
  });

  it("shows a filter's new value at once, keeps every control enabled and announces the load", async () => {
    renderHeld(data());
    expect(
      screen.getByRole("combobox", { name: "Decision" }),
    ).toHaveTextContent("All");

    await choose("Decision", "Undecided");

    expect(mocks.push).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("combobox", { name: "Decision" }),
    ).toHaveTextContent("Undecided");
    expect(results()).toHaveAttribute("aria-busy", "true");
    expect(loadingStatus()).toHaveTextContent(copy.results.loading);
    for (const control of screen.getAllByRole("combobox")) {
      expect(control).toBeEnabled();
    }
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeEnabled();
  });

  it("builds a second change on the first instead of the page on screen", async () => {
    renderHeld(data());

    await choose("Decision", "Undecided");
    await choose("Score", "80 and above");

    expect(mocks.push).toHaveBeenCalledTimes(2);
    const second = String(mocks.push.mock.calls[1]?.[0]);
    expect(second).toContain("resultsReview=undecided");
    expect(second).toContain("resultsScore=80_plus");
    expect(
      screen.getByRole("combobox", { name: "Decision" }),
    ).toHaveTextContent("Undecided");
    expect(screen.getByRole("combobox", { name: "Score" })).toHaveTextContent(
      "80 and above",
    );
  });

  it("selects the other band tab at once without disabling either", () => {
    renderHeld(data({ run: checklistRun }), { ...query, band: "match" });
    const matches = screen.getByRole("tab", { name: "Matches (2)" });
    const nearMisses = screen.getByRole("tab", { name: "Near misses (1)" });
    expect(matches).toHaveAttribute("aria-selected", "true");

    fireEvent.click(nearMisses);

    expect(
      screen.getByRole("tab", { name: "Near misses (1)" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Matches (2)" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(matches).toBeEnabled();
    expect(nearMisses).toBeEnabled();
    expect(mocks.push).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsBand=near_miss`,
      { scroll: false },
    );
  });

  it("shows the chosen page and page size at once", async () => {
    const pages = data({
      rows: [row],
      pagination: {
        page: 1,
        pageSize: 25,
        totalCount: 80,
        totalPages: 4,
        rangeStart: 1,
        rangeEnd: 25,
        hasPrevious: false,
        hasNext: true,
      },
    });
    renderHeld(pages);

    await choose("Page", "3");
    expect(screen.getByRole("combobox", { name: "Page" })).toHaveTextContent(
      "3",
    );

    await choose("Candidates per page", "50");
    expect(
      screen.getByRole("combobox", { name: "Candidates per page" }),
    ).toHaveTextContent("50");
    expect(screen.getByRole("combobox", { name: "Page" })).toHaveTextContent(
      "1",
    );
  });

  describe("links that move the page", () => {
    const secondOfFour = data({
      rows: [row],
      pagination: {
        page: 2,
        pageSize: 25,
        totalCount: 80,
        totalPages: 4,
        rangeStart: 26,
        rangeEnd: 50,
        hasPrevious: true,
        hasNext: true,
      },
    });

    it("announces and marks the page busy when Next is clicked, and still names the next page in its href", () => {
      renderHeld(secondOfFour, { ...query, page: 2 });
      const next = screen.getByRole("link", { name: "Next" });
      expect(next).toHaveAttribute(
        "href",
        expect.stringContaining("resultsPage=3"),
      );

      fireEvent.click(next);

      expect(mocks.push).toHaveBeenCalledOnce();
      expect(String(mocks.push.mock.calls[0]?.[0])).toContain("resultsPage=3");
      expect(results()).toHaveAttribute("aria-busy", "true");
      expect(loadingStatus()).toHaveTextContent(copy.results.loading);
      expect(screen.getByRole("combobox", { name: "Page" })).toHaveTextContent(
        "3",
      );
    });

    it("announces and marks the page busy when Previous is clicked", () => {
      renderHeld(secondOfFour, { ...query, page: 2 });

      fireEvent.click(screen.getByRole("link", { name: "Previous" }));

      expect(String(mocks.push.mock.calls[0]?.[0])).not.toContain(
        "resultsPage=",
      );
      expect(results()).toHaveAttribute("aria-busy", "true");
      expect(loadingStatus()).toHaveTextContent(copy.results.loading);
    });

    it("leaves a modified click to the browser", () => {
      renderHeld(secondOfFour, { ...query, page: 2 });

      fireEvent.click(screen.getByRole("link", { name: "Next" }), {
        ctrlKey: true,
      });

      expect(mocks.push).not.toHaveBeenCalled();
      expect(results()).toHaveAttribute("aria-busy", "false");
    });

    it("builds Previous, Next and the view links on a filter that is still loading", async () => {
      renderHeld(secondOfFour, { ...query, page: 2 });

      await choose("Decision", "Undecided");

      // The choice also restarts at page one: Next leads to page two of the
      // new filter, not to page three of the old one.
      const next = screen.getByRole("link", { name: "Next" });
      expect(next.getAttribute("href")).toContain("resultsReview=undecided");
      expect(next.getAttribute("href")).toContain("resultsPage=2");
      expect(screen.queryByRole("link", { name: "Previous" })).toBeNull();
      for (const name of ["Focus", "Cards"]) {
        expect(
          screen.getByRole("link", { name }).getAttribute("href"),
        ).toContain("resultsReview=undecided");
      }
    });

    it("moves the view at once and announces it", () => {
      renderHeld(data());

      fireEvent.click(screen.getByRole("link", { name: "Cards" }));

      expect(String(mocks.push.mock.calls[0]?.[0])).toContain(
        "resultsView=cards",
      );
      expect(screen.getByRole("link", { name: "Cards" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(screen.getByRole("link", { name: "Focus" })).not.toHaveAttribute(
        "aria-current",
      );
      expect(loadingStatus()).toHaveTextContent(copy.results.loading);
    });
  });
});
