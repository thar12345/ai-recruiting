import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import type {
  MarketSignalSummaryView,
  TargetMarketCellView,
} from "../market-signals-state";
import {
  MarketTargetDisclosure,
  MarketTargetSection,
} from "./market-target-signals";

const copy = englishMessages.Product.MarketSignals;
const company = "00000000-0000-4000-8000-000000000901";
const summary: MarketSignalSummaryView = {
  liveSignalCount: 1,
  score: 30,
  scoreState: "current",
  scoredOn: "2026-11-23",
  signals: [
    {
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
    },
  ],
  signalsTruncated: false,
};
const matched: TargetMarketCellView = {
  marketCompanyId: company,
  status: "matched",
  summary,
};

describe("MarketTargetDisclosure", () => {
  it("draws nothing when the read failed, because the page says so once", () => {
    const { container } = renderWithIntl(
      <MarketTargetDisclosure cell={{ status: "unavailable" }} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("counts the live signals on the button and keeps the score out of it", () => {
    renderWithIntl(<MarketTargetDisclosure cell={matched} />);

    const button = screen.getByRole("button", { name: "Market signals (1)" });
    expect(button.textContent).toBe("Market signals (1)");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Openness score/u)).toBeNull();
  });

  it("opens to the summary with the score beside the signals and a link when the list is cut short", () => {
    renderWithIntl(
      <MarketTargetDisclosure
        cell={{
          ...matched,
          summary: {
            ...summary,
            liveSignalCount: 51,
            score: null,
            signalsTruncated: true,
          },
        }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Market signals (51)" }),
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Show all 51 signals" }),
    ).toHaveAttribute("href", `/beta/market-signals/${company}`);
  });

  it("reads a tracked company with nothing live, and one that is not tracked, as plain text", () => {
    const { unmount } = renderWithIntl(
      <MarketTargetDisclosure
        cell={{
          ...matched,
          summary: { ...summary, liveSignalCount: 0, score: null, signals: [] },
        }}
      />,
    );
    expect(screen.getByText(copy.target.noLive)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();

    renderWithIntl(<MarketTargetDisclosure cell={{ status: "untracked" }} />);
    expect(screen.getByText(copy.target.untracked)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("MarketTargetSection", () => {
  it("names the company and draws the score beside its signals", () => {
    renderWithIntl(
      <MarketTargetSection cell={matched} companyName="Aurora Pay" />,
    );

    const section = screen
      .getByRole("heading", { name: "Market signals for Aurora Pay" })
      .closest("section")!;
    expect(within(section).getByText("Openness score 30")).toBeVisible();
    expect(within(section).getByText("Layoffs")).toBeVisible();
  });

  it("says a company no market company matches is not tracked", () => {
    renderWithIntl(
      <MarketTargetSection
        cell={{ status: "untracked" }}
        companyName="Aurora Pay"
      />,
    );

    expect(screen.getByText(copy.target.untracked)).toBeVisible();
  });

  it("says the signals could not be loaded and draws no score", () => {
    renderWithIntl(
      <MarketTargetSection
        cell={{ status: "unavailable" }}
        companyName="Aurora Pay"
      />,
    );

    expect(screen.getByText(copy.target.unavailableCard)).toBeVisible();
    expect(screen.queryByText(/Openness score/u)).toBeNull();
  });
});
