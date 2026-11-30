import { renderHook } from "@testing-library/react";
import {
  defaultMarketSignalRules,
  marketNewsDetailStrengths,
  marketOpennessSentenceFor,
  marketOpennessSentenceTemplates,
  type MarketOpennessSentence,
  type MarketSignalKind,
} from "@provena/domain";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../messages/en.json";
import { IntlTestProvider } from "@/test/render-with-intl";

import { useMarketOpennessSentence } from "./market-openness-sentence";

function render() {
  return renderHook(() => useMarketOpennessSentence(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <IntlTestProvider>{children}</IntlTestProvider>
    ),
  }).result.current;
}

const sentence = (
  template: MarketOpennessSentence["template"],
  values: MarketOpennessSentence["values"] = {},
): MarketOpennessSentence => ({ template, values });

const dataSentences: readonly (readonly [MarketOpennessSentence, string])[] = [
  [
    sentence("headcount_fell", { from: 500, months: 6, to: 440 }),
    "Headcount fell from 500 to 440 in 6 months",
  ],
  [
    sentence("headcount_fell", { from: 5, months: 1, to: 4 }),
    "Headcount fell from 5 to 4 in 1 month",
  ],
  [
    sentence("headcount_fell_percent", { months: 12, percent: 12 }),
    "Headcount fell 12% in 12 months",
  ],
  [
    sentence("funding_stalled", { months: 30, percent: 25 }),
    "No new funding round for 30 months, after headcount grew 25%",
  ],
  [
    sentence("cohort_vesting", { fromMonths: 48, percent: 50, toMonths: 36 }),
    "Headcount grew 50% between 48 and 36 months ago, so many people are reaching the end of their vesting",
  ],
  [
    sentence("raised_amount", { amountUsd: 40_000_000, months: 3 }),
    "Raised $40M 3 months ago",
  ],
  [
    sentence("raised_amount", { amountUsd: 40_000_000, months: 0 }),
    "Raised $40M this month",
  ],
  [sentence("raised", { months: 1 }), "Raised a funding round 1 month ago"],
  [
    sentence("team_fell", { from: 84, months: 6, teamKey: "sales", to: 69 }),
    "Sales headcount fell from 84 to 69 in 6 months",
  ],
  [
    sentence("open_jobs_fell", { average: 40, months: 3, to: 20 }),
    "Open jobs fell to 20 from an average of 40 over the previous 3 months",
  ],
  [
    sentence("news_arrival_function_head", { teamKey: "sales" }),
    "A new head of Sales arrived",
  ],
];

describe("the sentence of a reason", () => {
  it.each(dataSentences)("renders %j", (input, expected) => {
    expect(render()(input)).toBe(expected);
  });

  it("renders every template the domain can write, with the catalogue", () => {
    const write = render();
    const news = Object.entries(marketNewsDetailStrengths).flatMap(
      ([kind, details]) =>
        Object.keys(details).map((detail) =>
          marketOpennessSentenceFor(
            kind as MarketSignalKind,
            null,
            detail,
            "sales",
            defaultMarketSignalRules,
          ),
        ),
    );
    const written = [
      ...dataSentences.map(([input]) => input),
      ...news.map((entry) => entry!),
    ];
    expect(new Set(written.map((entry) => entry.template))).toEqual(
      new Set(marketOpennessSentenceTemplates),
    );
    for (const entry of written) {
      const text = write(entry);
      expect(text).not.toBeNull();
      expect(text).not.toMatch(/[{}]/u);
      expect(
        Object.keys(englishMessages.Product.MarketSignals.reasons),
      ).toContain(entry.template);
    }
  });

  it("renders the sentence of a news detail without values", () => {
    expect(render()(sentence("news_scale_major"))).toBe(
      "Reported major layoffs",
    );
    expect(render()(sentence("news_exit_function_head"))).toBe(
      "The head of a function left",
    );
  });

  it("is null when a value the sentence needs is missing or of the wrong kind", () => {
    const write = render();
    expect(write(sentence("headcount_fell", { from: 5, to: 4 }))).toBeNull();
    expect(
      write(sentence("headcount_fell", { from: "5", months: 1, to: 4 })),
    ).toBeNull();
    expect(
      write(sentence("team_fell", { from: 1, months: 1, to: 1 })),
    ).toBeNull();
    expect(
      write(
        sentence("team_fell", { from: 1, months: 1, teamKey: "other", to: 1 }),
      ),
    ).toBeNull();
    expect(write(sentence("news_arrival_function_head"))).toBeNull();
    expect(write(sentence("raised"))).toBeNull();
  });
});
