import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { marketSignalChangeReasons } from "@provena/domain";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import type { MarketSignalChangeItemView } from "../market-signals-state";
import { MarketSignalChanges } from "./market-signal-changes";

const copy = englishMessages.Product.MarketSignals;
const company = "00000000-0000-4000-8000-000000000001";
const change = (
  overrides: Partial<MarketSignalChangeItemView> = {},
): MarketSignalChangeItemView => ({
  change: "gained",
  changeId: "00000000-0000-4000-8000-000000000301",
  changedOn: "2026-11-23",
  companyName: "Aurora Pay",
  marketCompanyId: company,
  reason: "recorded",
  signal: {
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
  ...overrides,
});

describe("MarketSignalChanges", () => {
  it("says Gained or Lost in a word, names the signal, says why and gives the day", () => {
    renderWithIntl(
      <MarketSignalChanges
        changes={[
          change(),
          change({
            change: "lost",
            changeId: "00000000-0000-4000-8000-000000000302",
            reason: "faded",
          }),
        ]}
        label="Changed today (UTC)"
        linkCompanies
      />,
    );

    const items = within(
      screen.getByRole("list", { name: "Changed today (UTC)" }),
    ).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "GainedAurora PayLayoffs, High strengthNews about it was recorded, Nov 23, 2026",
      "LostAurora PayLayoffs, High strengthIt is old enough to stop counting, Nov 23, 2026",
    ]);
  });

  it("names the team of a team signal in the change", () => {
    renderWithIntl(
      <MarketSignalChanges
        changes={[
          change({
            reason: "rule_true",
            signal: {
              functionKey: "sales",
              kind: "function_shrinking",
              occurredOn: "2026-11-23",
              signalId: "00000000-0000-4000-8000-000000000105",
              source: { basis: "team_headcount_history", type: "data" },
              strength: "medium",
            },
          }),
        ]}
        label="Changed today (UTC)"
        linkCompanies={false}
      />,
    );

    expect(
      within(screen.getByRole("list")).getByText(
        "Team is shrinking (Sales), Medium strength",
      ),
    ).toBeVisible();
  });

  it("says a tender offer appears only when it is reported publicly, on its own change only", () => {
    renderWithIntl(
      <MarketSignalChanges
        changes={[
          change({
            changeId: "00000000-0000-4000-8000-000000000303",
            signal: { ...change().signal, kind: "tender_offer" },
          }),
          change({
            changeId: "00000000-0000-4000-8000-000000000304",
            signal: { ...change().signal, kind: "leadership_arrival" },
          }),
        ]}
        label="Changed today (UTC)"
        linkCompanies
      />,
    );

    const items = within(
      screen.getByRole("list", { name: "Changed today (UTC)" }),
    ).getAllByRole("listitem");
    expect(
      within(items[0]!).getByText(copy.coverage.tender_offer),
    ).toBeVisible();
    expect(
      within(items[1]!).queryByText(copy.coverage.tender_offer),
    ).toBeNull();
    expect(items[1]!.textContent).toContain(
      "Leadership arrival, High strength",
    );
  });

  it("links each company to its page on the overview", () => {
    renderWithIntl(
      <MarketSignalChanges
        changes={[change()]}
        label="Changes"
        linkCompanies
      />,
    );

    expect(screen.getByRole("link", { name: "Aurora Pay" })).toHaveAttribute(
      "href",
      `/beta/market-signals/${company}`,
    );
  });

  it("leaves the company out on its own page", () => {
    renderWithIntl(
      <MarketSignalChanges
        changes={[change()]}
        label="Changes"
        linkCompanies={false}
      />,
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Aurora Pay")).toBeNull();
  });

  it.each(marketSignalChangeReasons)(
    "has words for the reason %s",
    (reason) => {
      renderWithIntl(
        <MarketSignalChanges
          changes={[
            change({
              change: ["rule_true", "fade_extended", "recorded"].includes(
                reason,
              )
                ? "gained"
                : "lost",
              reason,
            }),
          ]}
          label="Changes"
          linkCompanies={false}
        />,
      );

      expect(
        screen.getByText(`${copy.changes.reasons[reason]}, Nov 23, 2026`),
      ).toBeVisible();
    },
  );
});
