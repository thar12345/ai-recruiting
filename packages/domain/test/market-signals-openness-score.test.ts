import { describe, expect, it } from "vitest";

import vectors from "../src/market-signals/market-signals.vectors.json" with { type: "json" };
import {
  defaultMarketSignalRules,
  deriveMarketCompanySignals,
  emptyMarketCompanyEnrichmentFacts,
  isMarketSignalLive,
  marketOpennessScore,
  marketOpennessScoreCap,
  marketOpennessScoreForFunction,
  marketSignalWeight,
  type MarketScoredSignal,
  type MarketSignalFunctionKey,
  type MarketSignalKind,
  type MarketSignalStrength,
} from "../src/index.js";

const asOf = vectors.asOfDateUtc;

function scored(signal: {
  kind: string;
  strength: string;
  occurredOn: string;
  functionKey?: string | null;
}): MarketScoredSignal {
  return {
    functionKey: signal.functionKey ?? null,
    kind: signal.kind as MarketSignalKind,
    occurredOn: signal.occurredOn,
    strength: signal.strength as MarketSignalStrength,
  };
}

describe("openness score vectors", () => {
  it("has uniquely named cases", () => {
    expect(new Set(vectors.scoreCases.map((item) => item.name)).size).toBe(
      vectors.scoreCases.length,
    );
  });

  it.each(vectors.scoreCases)("scores: $name", ({ signals, expected }) => {
    const live = signals
      .map(scored)
      .filter((signal) =>
        isMarketSignalLive(
          { endedOn: null, kind: signal.kind, occurredOn: signal.occurredOn },
          defaultMarketSignalRules,
          asOf,
        ),
      );
    expect(marketOpennessScore(live, defaultMarketSignalRules, asOf)).toBe(
      expected,
    );
  });

  it.each(vectors.scoreCases)(
    "derives the same score from stored rows: $name",
    ({ signals, expected }) => {
      const evaluation = deriveMarketCompanySignals(
        {
          enrichment: emptyMarketCompanyEnrichmentFacts,
          funding: null,
          listedOn: null,
          points: [],
          signals: signals.map((signal, index) => ({
            dedupeKey: `news:${index}`,
            endedOn: null,
            functionKey: (signal.functionKey ??
              null) as MarketSignalFunctionKey | null,
            id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
            isLive: false,
            kind: signal.kind as MarketSignalKind,
            lastConfirmedOn: null,
            occurredOn: signal.occurredOn,
            origin: "news_research",
            strength: signal.strength as MarketSignalStrength,
          })),
          trackingStatus: "tracked",
        },
        defaultMarketSignalRules,
        asOf,
      );
      expect(evaluation.derivation.score).toBe(expected);
    },
  );
});

describe("marketSignalWeight", () => {
  it("is the weight of the strength for a kind that does not build up", () => {
    for (const [strength, weight] of [
      ["low", 10],
      ["medium", 20],
      ["high", 30],
    ] as const) {
      expect(
        marketSignalWeight(
          { functionKey: null, kind: "layoffs", occurredOn: asOf, strength },
          defaultMarketSignalRules,
          asOf,
        ),
      ).toBe(weight);
    }
  });

  it("is at least 1 for a live acquired signal at the floor of a tiny weight", () => {
    const rules = {
      ...defaultMarketSignalRules,
      weights: { high: 3, low: 1, medium: 2 },
    };
    expect(
      marketSignalWeight(
        {
          functionKey: null,
          kind: "acquired",
          occurredOn: asOf,
          strength: "low",
        },
        rules,
        asOf,
      ),
    ).toBe(1);
  });

  it.each([
    ["2026-11-20", 15],
    ["2026-08-20", 19],
    ["2026-05-20", 23],
    ["2026-02-20", 26],
    ["2025-11-20", 30],
    ["2025-08-20", 26],
    ["2025-05-20", 23],
    ["2025-02-20", 19],
    ["2024-12-20", 16],
  ])(
    "builds a high acquired signal up to the peak and fades it after (event %s adds %i)",
    (occurredOn, expected) => {
      expect(
        marketSignalWeight(
          { functionKey: null, kind: "acquired", occurredOn, strength: "high" },
          defaultMarketSignalRules,
          asOf,
        ),
      ).toBe(expected);
    },
  );

  it("reads a malformed event day as the plain weight", () => {
    expect(
      marketSignalWeight(
        {
          functionKey: null,
          kind: "acquired",
          occurredOn: "nonsense",
          strength: "medium",
        },
        defaultMarketSignalRules,
        asOf,
      ),
    ).toBe(20);
  });
});

describe("marketOpennessScore", () => {
  it("caps the score", () => {
    const many = Array.from({ length: 400 }, () =>
      scored({ kind: "layoffs", occurredOn: asOf, strength: "high" }),
    );
    expect(marketOpennessScore(many, defaultMarketSignalRules, asOf)).toBe(
      marketOpennessScoreCap,
    );
    expect(marketOpennessScoreCap).toBe(10_000);
  });

  it("does not count a team signal, however strong", () => {
    const team = scored({
      functionKey: "sales",
      kind: "function_shrinking",
      occurredOn: asOf,
      strength: "high",
    });
    const company = scored({
      kind: "layoffs",
      occurredOn: asOf,
      strength: "medium",
    });
    expect(marketOpennessScore([team], defaultMarketSignalRules, asOf)).toBe(0);
    expect(
      marketOpennessScore([team, company], defaultMarketSignalRules, asOf),
    ).toBe(marketOpennessScore([company], defaultMarketSignalRules, asOf));
  });

  it("is zero for no signal", () => {
    expect(marketOpennessScore([], defaultMarketSignalRules, asOf)).toBe(0);
  });
});

describe("openness score for a team", () => {
  const rules = defaultMarketSignalRules;
  const company = scored({
    kind: "layoffs",
    occurredOn: asOf,
    strength: "medium",
  });
  const sales = scored({
    functionKey: "sales",
    kind: "function_shrinking",
    occurredOn: asOf,
    strength: "high",
  });
  const engineering = scored({
    functionKey: "engineering",
    kind: "function_shrinking",
    occurredOn: asOf,
    strength: "low",
  });

  it("counts the signals that name the team and ignores the others", () => {
    const all = [company, sales, engineering];
    expect(marketOpennessScoreForFunction(all, rules, asOf, "sales")).toBe(
      marketSignalWeight(company, rules, asOf) +
        marketSignalWeight(sales, rules, asOf),
    );
    expect(
      marketOpennessScoreForFunction(all, rules, asOf, "engineering"),
    ).toBe(
      marketSignalWeight(company, rules, asOf) +
        marketSignalWeight(engineering, rules, asOf),
    );
    expect(marketOpennessScoreForFunction(all, rules, asOf, "legal")).toBe(
      marketSignalWeight(company, rules, asOf),
    );
  });

  it("counts company-wide signals only for no team and for other", () => {
    const all = [company, sales];
    const expected = marketOpennessScore(all, rules, asOf);
    expect(marketOpennessScoreForFunction(all, rules, asOf, null)).toBe(
      expected,
    );
    expect(marketOpennessScoreForFunction(all, rules, asOf, "other")).toBe(
      expected,
    );
  });

  it("caps like the company score", () => {
    const many = Array.from({ length: 400 }, () => sales);
    expect(marketOpennessScoreForFunction(many, rules, asOf, "sales")).toBe(
      marketOpennessScoreCap,
    );
  });
});
