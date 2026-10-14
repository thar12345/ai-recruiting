import {
  act,
  fireEvent,
  render as renderPlain,
  screen,
  within,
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
import { linkStatus } from "@/test/next-link-stub";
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
const loadingStatus = () =>
  within(results()).getByText(
    (_text, element) =>
      element?.getAttribute("role") === "status" &&
      element.classList.contains("sr-only"),
  );

describe("SourcingResults navigation feedback", () => {
  let replaceState: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    replaceState = vi
      .spyOn(history, "replaceState")
      .mockImplementation(() => {});
    mocks.search = "";
    mocks.push.mockReset().mockImplementation(() => holdNavigation());
    linkStatus.pending = false;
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

  it("keeps Previous and Next as links, with a pending hint, while the page loads", async () => {
    linkStatus.pending = true;
    const pages = data({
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
    renderHeld(pages, { ...query, page: 2 });
    await choose("Decision", "Approved");

    for (const name of ["Previous", "Next"]) {
      const link = screen.getByRole("link", { name });
      expect(
        link.querySelector('[data-slot="link-pending-hint"]'),
      ).toHaveAttribute("data-pending", "true");
    }
  });

  it("carries a pending hint in the Focus and Cards links", () => {
    linkStatus.pending = true;
    renderHeld(data());

    for (const name of ["Focus", "Cards"]) {
      expect(
        screen
          .getByRole("link", { name })
          .querySelector('[data-slot="link-pending-hint"]'),
      ).not.toBeNull();
    }
  });
});
