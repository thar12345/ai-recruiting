import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { marketSignalKinds } from "@provena/domain";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import type { MarketSignalItemView } from "../market-signals-state";
import { MarketSignalItem } from "./market-signal-item";

const copy = englishMessages.Product.MarketSignals;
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

function show(signal: MarketSignalItemView) {
  return renderWithIntl(
    <ul>
      <MarketSignalItem signal={signal} />
    </ul>,
  );
}

describe("MarketSignalItem", () => {
  it("says the kind and the strength in words, the day it happened and where the news was read", () => {
    show(news);

    const item = screen.getByRole("listitem");
    expect(within(item).getByText("Layoffs")).toBeVisible();
    expect(within(item).getByText("High strength")).toBeVisible();
    expect(within(item).getByText("Happened Nov 13, 2026")).toBeVisible();
    expect(within(item).getByText("Source:")).toBeVisible();
    expect(
      within(item).getByRole("link", {
        name: "Read on news.example.test (opens in a new tab)",
      }),
    ).toHaveAttribute("href", "https://news.example.test/story-1");
  });

  it("shows a rule over the company's data with the history it reads and no link", () => {
    show({
      functionKey: null,
      kind: "stalled_funding",
      occurredOn: "2026-10-01",
      signalId: "00000000-0000-4000-8000-000000000102",
      source: { basis: "funding_history", type: "data" },
      strength: "medium",
    });

    const item = screen.getByRole("listitem");
    expect(within(item).getByText("Funding has stalled")).toBeVisible();
    expect(within(item).getByText("Medium strength")).toBeVisible();
    expect(within(item).getByText("True since Oct 1, 2026")).toBeVisible();
    expect(within(item).getByText(copy.origins.funding_history)).toBeVisible();
    expect(within(item).queryByRole("link")).toBeNull();
    expect(within(item).queryByText("Source:")).toBeNull();
  });

  it("says a headcount rule reads the headcount history", () => {
    show({
      functionKey: null,
      kind: "headcount_shrinking",
      occurredOn: "2026-10-01",
      signalId: "00000000-0000-4000-8000-000000000103",
      source: { basis: "headcount_history", type: "data" },
      strength: "low",
    });

    expect(screen.getByText(copy.origins.headcount_history)).toBeVisible();
    expect(screen.getByText("Low strength")).toBeVisible();
  });

  it.each([
    ["recent_raise", "funding_rounds", "Recent funding round"],
    ["hiring_slowdown", "open_jobs_history", "Hiring has slowed"],
  ] as const)(
    "names what the new company-wide rule %s reads, with no team line",
    (kind, basis, name) => {
      show({
        functionKey: null,
        kind,
        occurredOn: "2026-10-01",
        signalId: "00000000-0000-4000-8000-000000000104",
        source: { basis, type: "data" },
        strength: "low",
      });

      const item = screen.getByRole("listitem");
      expect(within(item).getByText(name)).toBeVisible();
      expect(within(item).getByText(copy.origins[basis])).toBeVisible();
      expect(within(item).queryByText(/^Team:/u)).toBeNull();
      expect(within(item).queryByText(copy.item.teamOnly)).toBeNull();
    },
  );

  it("says a signal about a team names the team and counts for that team only, in words", () => {
    show({
      functionKey: "customer_success",
      kind: "function_shrinking",
      occurredOn: "2026-10-01",
      signalId: "00000000-0000-4000-8000-000000000105",
      source: { basis: "team_headcount_history", type: "data" },
      strength: "high",
    });

    const item = screen.getByRole("listitem");
    expect(within(item).getByText("Team is shrinking")).toBeVisible();
    expect(within(item).getByText("Team: Customer success")).toBeVisible();
    expect(
      within(item).getByText(
        "Counts for roles on this team only. It does not change the company's openness score.",
      ),
    ).toBeVisible();
    expect(
      within(item).getByText(copy.origins.team_headcount_history),
    ).toBeVisible();
  });

  it("says the same of a leadership arrival that heads a function", () => {
    show({ ...news, functionKey: "engineering", kind: "leadership_arrival" });

    expect(screen.getByText("Team: Engineering")).toBeVisible();
    expect(screen.getByText(copy.item.teamOnly)).toBeVisible();
  });

  it.each(Object.keys(copy.functions))("has a name for the team %s", (key) => {
    show({
      ...news,
      functionKey: key as MarketSignalItemView["functionKey"],
      kind: "leadership_arrival",
    });

    expect(
      screen.getByText(
        `Team: ${copy.functions[key as keyof typeof copy.functions]}`,
      ),
    ).toBeVisible();
  });

  it.each(marketSignalKinds)("has a word for the kind %s", (kind) => {
    show({ ...news, kind });

    expect(screen.getByText(copy.kinds[kind])).toBeVisible();
  });

  it.each(["high", "medium", "low"] as const)(
    "has a word and a decorative icon for the strength %s",
    (strength) => {
      const { container } = show({ ...news, strength });

      expect(screen.getByText(copy.strengths[strength])).toBeVisible();
      const icons = [...container.querySelectorAll("svg")].filter(
        (icon) =>
          !icon.closest("a") && icon.getAttribute("aria-hidden") === "true",
      );
      expect(icons).toHaveLength(1);
    },
  );

  it("formats the day in UTC, so the first moment of a day stays that day", () => {
    show({ ...news, occurredOn: "2026-01-01" });

    expect(screen.getByText("Happened Jan 1, 2026")).toBeVisible();
  });

  it("says a tender offer appears only when it is reported publicly, and no other kind says so", () => {
    show({ ...news, kind: "tender_offer", strength: "medium" });

    expect(screen.getByText(copy.coverage.tender_offer)).toBeVisible();
    expect(copy.coverage.tender_offer).toBe(
      "Tender offers appear here only when they are reported publicly, so small or internal ones are often missed.",
    );
  });

  it.each(marketSignalKinds.filter((kind) => kind !== "tender_offer"))(
    "gives no coverage sentence for the kind %s",
    (kind) => {
      show({ ...news, kind });

      expect(screen.queryByText(copy.coverage.tender_offer)).toBeNull();
    },
  );

  it("shows no figure of any evidence", () => {
    show(news);

    expect(screen.getByRole("listitem").textContent).toBe(
      "LayoffsHigh strengthHappened Nov 13, 2026Source: news.example.test",
    );
  });
});
