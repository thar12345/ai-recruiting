import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), set: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("../market-signals-actions", () => ({
  setMarketCompanyListedOnAction: (state: unknown, formData: FormData) =>
    mocks.set(state, formData),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  changeOf,
  companyOf,
  dataSignal,
  newsSignal,
  opennessOf,
  staleScore,
} from "../market-signals-test-fixtures";
import type {
  MarketCompanyState,
  MarketTeamOpennessState,
} from "../market-signals-state";
import {
  toMarketCompanyView,
  toMarketTeamOpennessView,
} from "../market-signals-view-model";
import { MarketCompanySignalsScreen } from "./market-company-signals-screen";

const copy = englishMessages.Product.MarketSignals;
const now = new Date("2026-11-23T22:30:00.000Z");

function ready(
  overrides: Parameters<typeof companyOf>[0] = {},
): Extract<MarketCompanyState, { status: "ready" }> {
  return {
    status: "ready",
    view: toMarketCompanyView(companyOf(overrides), now),
  };
}

beforeEach(() => {
  mocks.refresh.mockReset();
  mocks.set.mockReset();
});

describe("MarketCompanySignalsScreen", () => {
  it("names the company, its website and whether it is tracked", () => {
    renderWithIntl(<MarketCompanySignalsScreen state={ready()} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Company 1" }),
    ).toBeVisible();
    expect(screen.getByText("co1.example.test")).toBeVisible();
    expect(screen.getByText(copy.detail.status.tracked)).toBeVisible();
  });

  it("says a dormant company is dormant", () => {
    renderWithIntl(
      <MarketCompanySignalsScreen
        state={ready({ trackingStatus: "dormant" })}
      />,
    );

    expect(screen.getByText(copy.detail.status.dormant)).toBeVisible();
  });

  it("links back to the overview", () => {
    renderWithIntl(<MarketCompanySignalsScreen state={ready()} />);

    expect(
      screen.getByRole("link", { name: copy.detail.back }),
    ).toHaveAttribute("href", "/beta/market-signals");
  });

  it("lists every live signal with the score beside them, and no link to a page that is this one", () => {
    renderWithIntl(
      <MarketCompanySignalsScreen
        state={ready({
          liveSignalCount: 2,
          signals: [newsSignal(1), dataSignal(2)],
        })}
      />,
    );

    const section = screen
      .getByRole("heading", { name: copy.detail.signalsTitle })
      .closest("section")!;
    expect(within(section).getByText("Openness score 30")).toBeVisible();
    expect(
      within(
        within(section).getByRole("list", { name: copy.summary.signalsLabel }),
      ).getAllByRole("listitem"),
    ).toHaveLength(2);
    expect(
      within(section).queryByRole("link", { name: /Show all/u }),
    ).toBeNull();
  });

  it("hides the score and says the list is cut short when more than 100 signals are live", () => {
    renderWithIntl(
      <MarketCompanySignalsScreen
        state={ready({ liveSignalCount: 101, signalsTruncated: true })}
      />,
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(screen.getByText(/101 live signals, showing 1/u)).toBeVisible();
  });

  it("draws no number for a stale score and shows the last known signals", () => {
    renderWithIntl(
      <MarketCompanySignalsScreen state={ready({ score: staleScore })} />,
    );

    expect(screen.queryByText(/Openness score/u)).toBeNull();
    expect(
      screen.getByRole("list", { name: "Last known signals, Nov 20, 2026" }),
    ).toBeVisible();
  });

  it("lists the changes of the last 90 days without linking the company", () => {
    renderWithIntl(
      <MarketCompanySignalsScreen
        state={ready({
          changes: [
            changeOf(1),
            changeOf(2, { change: "lost", reason: "faded" }),
          ],
        })}
      />,
    );

    const list = screen.getByRole("list", { name: copy.detail.changesTitle });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).queryByRole("link")).toBeNull();
    expect(within(list).getByText("Gained")).toBeVisible();
    expect(within(list).getByText("Lost")).toBeVisible();
  });

  it("says no signal changed in 90 days, and when the history is cut short", () => {
    const { unmount } = renderWithIntl(
      <MarketCompanySignalsScreen state={ready({ changes: [] })} />,
    );
    expect(screen.getByText(copy.detail.noChanges)).toBeVisible();
    unmount();

    renderWithIntl(
      <MarketCompanySignalsScreen
        state={ready({ changes: [changeOf(1)], changesTruncated: true })}
      />,
    );
    expect(
      screen.getByText("This list is cut short at 1 changes."),
    ).toBeVisible();
  });

  it("asks for a team under the signals and above the listing", () => {
    renderWithIntl(<MarketCompanySignalsScreen state={ready()} />);

    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings.indexOf(copy.detail.signalsTitle)).toBeLessThan(
      headings.indexOf(copy.teamOpenness.title),
    );
    expect(headings.indexOf(copy.teamOpenness.title)).toBeLessThan(
      headings.indexOf(copy.listing.title),
    );
    expect(screen.getByText(copy.teamOpenness.choose)).toBeVisible();
  });

  it("shows the score for the chosen team with its reasons", () => {
    const view = toMarketTeamOpennessView(opennessOf("sales"));
    const teamOpenness: MarketTeamOpennessState = {
      status: "ready",
      view: view!,
    };
    renderWithIntl(
      <MarketCompanySignalsScreen
        state={ready()}
        team="sales"
        teamOpenness={teamOpenness}
      />,
    );

    expect(screen.getByText("80 for a role in Sales")).toBeVisible();
    expect(
      screen.getByText("Sales headcount fell from 84 to 69 in 6 months"),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: copy.functions.sales }),
    ).toHaveAttribute("aria-current", "true");
  });

  it("says a dormant company is dormant under the team it was asked for", () => {
    renderWithIntl(
      <MarketCompanySignalsScreen
        state={ready({ trackingStatus: "dormant" })}
        team="sales"
        teamOpenness={{ status: "ready", view: { state: "unscored" } }}
      />,
    );

    expect(screen.getByText(copy.teamOpenness.dormant)).toBeVisible();
    expect(screen.queryByText(copy.teamOpenness.unscored)).toBeNull();
  });

  it("leaves the rest of the page whole when the team's openness could not be read", () => {
    renderWithIntl(
      <MarketCompanySignalsScreen
        state={ready()}
        team="sales"
        teamOpenness={{ status: "unavailable" }}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.teamOpenness.unavailable,
    );
    expect(
      screen.getByRole("heading", { name: copy.detail.signalsTitle }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: copy.listing.title }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: copy.detail.changesTitle }),
    ).toBeVisible();
  });

  it("has the listing section, and the listing form is the only form on the page", async () => {
    renderWithIntl(<MarketCompanySignalsScreen state={ready()} />);

    expect(
      screen.getByRole("heading", { name: copy.listing.title }),
    ).toBeVisible();
    expect(document.querySelector("form")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: copy.listing.markListed }),
    );
    await screen.findByRole("dialog");

    expect(document.querySelectorAll("form")).toHaveLength(1);
    expect(screen.getByRole("dialog").querySelector("form")).not.toBeNull();
  });

  it("has no button but the one that opens the listing dialog", () => {
    renderWithIntl(<MarketCompanySignalsScreen state={ready()} />);

    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual([copy.listing.markListed]);
  });

  it("says the read failed with an alert and Try again, and has no listing form", () => {
    renderWithIntl(
      <MarketCompanySignalsScreen state={{ status: "unavailable" }} />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(copy.unavailable.title);
    expect(
      screen.queryByRole("heading", { name: copy.listing.title }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: copy.tryAgain }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
