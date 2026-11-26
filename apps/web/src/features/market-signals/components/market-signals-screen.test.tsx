import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: navigation.refresh }),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  changeOf,
  overviewCompany,
  overviewOf,
  staleScore,
} from "../market-signals-test-fixtures";
import type { MarketSignalsOverviewState } from "../market-signals-state";
import { toMarketSignalsOverviewView } from "../market-signals-view-model";
import { MarketSignalsScreen } from "./market-signals-screen";

const copy = englishMessages.Product.MarketSignals;
const company = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function ready(
  overrides: Parameters<typeof overviewOf>[0] = {},
): Extract<MarketSignalsOverviewState, { status: "ready" }> {
  return {
    status: "ready",
    view: toMarketSignalsOverviewView(overviewOf(overrides)),
  };
}

beforeEach(() => {
  navigation.refresh.mockReset();
});

describe("MarketSignalsScreen", () => {
  it("shows the heading, the counts and the day of the latest score", () => {
    renderWithIntl(<MarketSignalsScreen state={ready()} />);

    expect(
      screen.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "3 companies are tracked and 4 are dormant. Latest score worked out Nov 23, 2026 (UTC).",
      ),
    ).toBeVisible();
  });

  it("says no company has a score when none was scored", () => {
    renderWithIntl(
      <MarketSignalsScreen
        state={ready({
          dormantCount: 1,
          latestScoredOn: null,
          trackedCount: 1,
        })}
      />,
    );

    expect(
      screen.getByText(
        "1 company is tracked and 1 is dormant. No company has a score yet.",
      ),
    ).toBeVisible();
  });

  it("lists the tracked companies in the order given, each with its signals and score beside them", () => {
    renderWithIntl(<MarketSignalsScreen state={ready()} />);

    const list = screen.getByRole("list", {
      name: copy.overview.companiesTitle,
    });
    const items = within(list).getAllByRole("listitem", {
      // Only the company cards, not the signal lists inside them.
    });
    const cards = items.filter((item) => item.querySelector("h3") !== null);
    expect(
      cards.map(
        (card) => within(card).getByRole("heading", { level: 3 }).textContent,
      ),
    ).toEqual(["Company 1", "Company 2", "Company 3"]);
    expect(within(cards[0]!).getByText("Openness score 30")).toBeVisible();
    expect(within(cards[0]!).getByText("Layoffs")).toBeVisible();
    expect(within(cards[1]!).queryByText(/Openness score/u)).toBeNull();
    expect(
      within(cards[1]!).getByRole("list", {
        name: "Last known signals, Nov 20, 2026",
      }),
    ).toBeVisible();
    expect(within(cards[2]!).getByText("Not scored yet.")).toBeVisible();
    expect(within(cards[2]!).getByText(copy.summary.none)).toBeVisible();
  });

  it("links each company name to its page, in the list and in the changes", () => {
    renderWithIntl(<MarketSignalsScreen state={ready()} />);

    const links = screen.getAllByRole("link", { name: "Company 1" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `/beta/market-signals/${company(1)}`,
      `/beta/market-signals/${company(1)}`,
    ]);
    expect(
      within(
        screen.getByRole("heading", { level: 3, name: "Company 1" }),
      ).getByRole("link"),
    ).toHaveAttribute("href", `/beta/market-signals/${company(1)}`);
  });

  it("hides the score of a company whose list is cut short and links to its page", () => {
    renderWithIntl(
      <MarketSignalsScreen
        state={ready({
          companies: [
            overviewCompany(1, { liveSignalCount: 51, signalsTruncated: true }),
          ],
          trackedCount: 1,
        })}
      />,
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Show all 51 signals" }),
    ).toHaveAttribute("href", `/beta/market-signals/${company(1)}`);
  });

  it("lists today's changes with Gained and Lost in words, newest first", () => {
    renderWithIntl(<MarketSignalsScreen state={ready()} />);

    const list = screen.getByRole("list", { name: copy.overview.changesTitle });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("Gained")).toBeVisible();
    expect(within(items[1]!).getByText("Lost")).toBeVisible();
    expect(
      within(items[1]!).getByText(
        "It is old enough to stop counting, Nov 23, 2026",
        {
          exact: false,
        },
      ),
    ).toBeVisible();
  });

  it("says no signal changed today, in UTC", () => {
    renderWithIntl(<MarketSignalsScreen state={ready({ changes: [] })} />);

    expect(screen.getByText("No signal changed today (UTC)")).toBeVisible();
    expect(
      screen.queryByRole("list", { name: copy.overview.changesTitle }),
    ).toBeNull();
  });

  it("says the list of changes is cut short", () => {
    renderWithIntl(
      <MarketSignalsScreen
        state={ready({ changes: [changeOf(1)], changesTruncated: true })}
      />,
    );

    expect(
      screen.getByText("This list is cut short at 1 changes."),
    ).toBeVisible();
  });

  it("says no company is tracked when none is, and still says nothing changed", () => {
    renderWithIntl(
      <MarketSignalsScreen
        state={ready({
          changes: [],
          companies: [],
          dormantCount: 0,
          latestScoredOn: null,
          trackedCount: 0,
        })}
      />,
    );

    expect(screen.getByText(copy.overview.empty.title)).toBeVisible();
    expect(screen.getByText(copy.overview.empty.description)).toBeVisible();
    expect(screen.getByText("No signal changed today (UTC)")).toBeVisible();
  });

  it("says the list of companies is cut short", () => {
    renderWithIntl(
      <MarketSignalsScreen
        state={ready({
          companies: [overviewCompany(1, { score: staleScore })],
          companiesTruncated: true,
          trackedCount: 201,
        })}
      />,
    );

    expect(
      screen.getByText(
        "This list is cut short: it shows 1 of 201 tracked companies.",
      ),
    ).toBeVisible();
  });

  it("is read only: no form and no button", () => {
    renderWithIntl(<MarketSignalsScreen state={ready()} />);

    expect(document.querySelector("form")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });

  it("says the read failed with an alert and a Try again button, never an empty list", () => {
    renderWithIntl(<MarketSignalsScreen state={{ status: "unavailable" }} />);

    expect(screen.getByRole("alert")).toHaveTextContent(copy.unavailable.title);
    expect(screen.getByText(copy.unavailable.description)).toBeVisible();
    expect(screen.queryByText(copy.overview.empty.title)).toBeNull();
    expect(screen.queryByText(/No signal changed today/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: copy.tryAgain }));
    expect(navigation.refresh).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
