import { screen, within } from "@testing-library/react";
import type { Route } from "next";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import type {
  MarketSignalItemView,
  MarketSignalSummaryView,
} from "../market-signals-state";
import { MarketSignalSummary } from "./market-signal-summary";

const news: MarketSignalItemView = {
  functionKey: null,
  kind: "layoffs",
  occurredOn: "2026-11-13",
  signalId: "00000000-0000-4000-8000-000000000101",
  source: {
    publisher: "news.example.test",
    type: "news",
    url: "https://news.example.test/story-1",
  },
  strength: "high",
};
const data: MarketSignalItemView = {
  functionKey: null,
  kind: "stalled_funding",
  occurredOn: "2026-10-01",
  signalId: "00000000-0000-4000-8000-000000000102",
  source: { basis: "funding_history", type: "data" },
  strength: "medium",
};
const current: MarketSignalSummaryView = {
  liveSignalCount: 2,
  score: 50,
  scoreState: "current",
  scoredOn: "2026-11-23",
  signals: [news, data],
  signalsTruncated: false,
};

describe("MarketSignalSummary", () => {
  it("draws the score in the same component as the signals that make it up", () => {
    const { container } = renderWithIntl(
      <MarketSignalSummary summary={current} />,
    );

    expect(screen.getByText("Openness score 50")).toBeVisible();
    expect(screen.getByText("Worked out Nov 23, 2026 (UTC)")).toBeVisible();
    const list = screen.getByRole("list", { name: "Live signals" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(container.firstElementChild).toContainElement(list);
    expect(container.firstElementChild).toContainElement(
      screen.getByText("Openness score 50"),
    );
  });

  it("lists the signals in the order it is given", () => {
    renderWithIntl(<MarketSignalSummary summary={current} />);

    expect(
      within(screen.getByRole("list", { name: "Live signals" }))
        .getAllByRole("listitem")
        .map(
          (item) =>
            within(item).getAllByText(/Layoffs|Funding has stalled/u)[0]
              ?.textContent,
        ),
    ).toEqual(["Layoffs", "Funding has stalled"]);
  });

  it("draws no number for a stale score, and says so with the last known signals under their day", () => {
    renderWithIntl(
      <MarketSignalSummary
        summary={{
          ...current,
          score: null,
          scoreState: "stale",
          scoredOn: "2026-11-20",
        }}
      />,
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(
      screen.getByText(
        "Out of date: the score was last worked out Nov 20, 2026 (UTC), so no number is shown. These are the last known signals.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("list", { name: "Last known signals, Nov 20, 2026" }),
    ).toBeVisible();
  });

  it("says a company never scored is not scored yet", () => {
    renderWithIntl(
      <MarketSignalSummary
        summary={{
          ...current,
          liveSignalCount: 0,
          score: null,
          scoreState: "unscored",
          scoredOn: null,
          signals: [],
        }}
      />,
    );

    expect(screen.getByText("Not scored yet.")).toBeVisible();
    expect(screen.getByText("No live market signals")).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText(/Openness score/u)).toBeNull();
  });

  it("hides the score when the list is cut short, says how many signals there are and links to the company page", () => {
    renderWithIntl(
      <MarketSignalSummary
        detailHref={
          "/beta/market-signals/00000000-0000-4000-8000-000000000001" as Route
        }
        summary={{
          ...current,
          liveSignalCount: 51,
          score: null,
          signalsTruncated: true,
        }}
      />,
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(
      screen.getByText(
        "51 live signals, showing 2. No score is shown while the list is cut short.",
        { exact: false },
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Show all 51 signals" }),
    ).toHaveAttribute(
      "href",
      "/beta/market-signals/00000000-0000-4000-8000-000000000001",
    );
  });

  it("says the same without a link where the full list is already the page", () => {
    renderWithIntl(
      <MarketSignalSummary
        summary={{
          ...current,
          liveSignalCount: 101,
          score: null,
          signalsTruncated: true,
        }}
      />,
    );

    expect(screen.getByText(/101 live signals, showing 2/u)).toBeVisible();
    expect(screen.queryByRole("link", { name: /Show all/u })).toBeNull();
  });

  it("draws no score for a current company with nothing live", () => {
    renderWithIntl(
      <MarketSignalSummary
        summary={{
          ...current,
          liveSignalCount: 0,
          score: null,
          signals: [],
        }}
      />,
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(screen.getByText("No live market signals")).toBeVisible();
  });
});
