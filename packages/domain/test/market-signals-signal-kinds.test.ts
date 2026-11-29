import { describe, expect, it } from "vitest";

import vectors from "../src/market-signals/market-signals.vectors.json" with { type: "json" };
import {
  defaultMarketSignalRules,
  defaultMarketSignalRulesDocument,
  isMarketSignalLive,
  marketSignalFadeMonthsRange,
  marketSignalFunctionKinds,
  marketSignalRulesDocumentKinds,
  marketSignalTalentIntelligenceFadeKinds,
  parseMarketSignalRulesDocument,
  talentIntelligencePolicyDefaults,
  marketSignalApplyOutcomes,
  marketSignalChangeKinds,
  marketSignalChangeReasons,
  marketSignalDataRuleKinds,
  marketSignalGainReasons,
  marketSignalKinds,
  marketSignalLossReasons,
  marketSignalOrigins,
  marketSignalReadOutcomes,
  marketSignalRuleStates,
  marketSignalRulesVersion,
  marketSignalStrengths,
  parseMarketSignalRules,
  type MarketSignalKind,
  type MarketSignalRules,
} from "../src/index.js";

function clone(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(defaultMarketSignalRules)) as Record<
    string,
    unknown
  >;
}

describe("market signal vocabulary", () => {
  it("names the twelve kinds and the three a rule writes", () => {
    expect([...marketSignalKinds]).toEqual([
      "layoffs",
      "stalled_funding",
      "headcount_shrinking",
      "hiring_freeze",
      "down_round",
      "leadership_exits",
      "acquired",
      "rto_mandate",
      "vesting_cohort",
      "strategy_change",
      "leadership_arrival",
      "tender_offer",
    ]);
    expect([...marketSignalDataRuleKinds]).toEqual([
      "stalled_funding",
      "headcount_shrinking",
      "vesting_cohort",
    ]);
    expect(
      marketSignalDataRuleKinds.every((kind) =>
        marketSignalKinds.includes(kind),
      ),
    ).toBe(true);
  });

  it("splits the kinds between the stored document and the talent intelligence policy", () => {
    expect([...marketSignalRulesDocumentKinds]).toEqual(
      marketSignalKinds.slice(0, 10),
    );
    expect([...marketSignalTalentIntelligenceFadeKinds]).toEqual([
      "leadership_arrival",
      "tender_offer",
    ]);
    expect(
      [
        ...marketSignalRulesDocumentKinds,
        ...marketSignalTalentIntelligenceFadeKinds,
      ].sort(),
    ).toEqual([...marketSignalKinds].sort());
    expect([...marketSignalFunctionKinds]).toEqual(["leadership_arrival"]);
  });

  it("names the origins, strengths and the closed change vocabulary", () => {
    expect([...marketSignalOrigins]).toEqual(["data_rule", "news_research"]);
    expect([...marketSignalStrengths]).toEqual(["low", "medium", "high"]);
    expect([...marketSignalChangeKinds]).toEqual(["gained", "lost"]);
    expect([...marketSignalChangeReasons]).toEqual([
      "rule_true",
      "no_longer_true",
      "data_stale",
      "faded",
      "fade_extended",
      "recorded",
      "company_dormant",
    ]);
    expect([...marketSignalGainReasons]).toEqual([
      "rule_true",
      "fade_extended",
      "recorded",
    ]);
    expect([...marketSignalLossReasons]).toEqual([
      "no_longer_true",
      "data_stale",
      "faded",
      "company_dormant",
    ]);
    expect(
      [...marketSignalGainReasons, ...marketSignalLossReasons].sort(),
    ).toEqual([...marketSignalChangeReasons].sort());
  });

  it("names what a rule can find and how the doors answer", () => {
    expect([...marketSignalRuleStates]).toEqual([
      "true",
      "false",
      "unknown",
      "stale",
    ]);
    expect([...marketSignalApplyOutcomes]).toEqual([
      "applied",
      "stale",
      "policy_changed",
      "expired",
      "not_found",
      "invalid_request",
    ]);
    expect([...marketSignalReadOutcomes]).toEqual([
      "read",
      "empty",
      "not_found",
      "invalid_request",
    ]);
    expect(marketSignalRulesVersion).toBe("market-signal-rules-v1");
  });
});

describe("market signal rules", () => {
  it("parses the seeded rules back to themselves", () => {
    expect(parseMarketSignalRules(clone())).toEqual(defaultMarketSignalRules);
  });

  it("seeds the three data kinds without a fade and the others with one", () => {
    expect(defaultMarketSignalRulesDocument.fadeMonths).toEqual({
      acquired: 24,
      down_round: 12,
      headcount_shrinking: null,
      hiring_freeze: 6,
      layoffs: 9,
      leadership_exits: 6,
      rto_mandate: 9,
      stalled_funding: null,
      strategy_change: 6,
      vesting_cohort: null,
    });
    expect(defaultMarketSignalRules.fadeMonths).toEqual({
      ...defaultMarketSignalRulesDocument.fadeMonths,
      leadership_arrival: 9,
      tender_offer: 6,
    });
    expect(defaultMarketSignalRules.fadeMonths.leadership_arrival).toBe(
      talentIntelligencePolicyDefaults.market_leadership_arrival_fade_months,
    );
    expect(defaultMarketSignalRules.fadeMonths.tender_offer).toBe(
      talentIntelligencePolicyDefaults.market_tender_offer_fade_months,
    );
    expect(defaultMarketSignalRules.weights).toEqual({
      high: 30,
      low: 10,
      medium: 20,
    });
  });

  it("seeds the vesting window the headcount probe supports", () => {
    expect(defaultMarketSignalRules.vestingCohort).toEqual({
      mediumGrowthBp: 6000,
      minimumGrowthBp: 3000,
      surgeEndMonthsAgo: 42,
      surgeStartMonthsAgo: 54,
    });
  });

  it.each([
    ["a missing key", (rules: Record<string, unknown>) => delete rules.weights],
    [
      "an unknown top-level key",
      (rules: Record<string, unknown>) => (rules.extra = 1),
    ],
    [
      "another schema version",
      (rules: Record<string, unknown>) => (rules.schemaVersion = 2),
    ],
    [
      "a missing kind",
      (rules: Record<string, unknown>) =>
        delete (rules.fadeMonths as Record<string, unknown>).layoffs,
    ],
    [
      "an unknown kind",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).mystery = 3),
    ],
    [
      "a fade on a data kind",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).headcount_shrinking = 6),
    ],
    [
      "no fade on a news kind",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).layoffs = null),
    ],
    [
      "a fade of zero months",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).layoffs = 0),
    ],
    [
      "a fade of 121 months",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).layoffs = 121),
    ],
    [
      "a fractional fade",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).layoffs = 6.5),
    ],
    [
      "a fade given as text",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).layoffs = "9"),
    ],
    [
      "an acquired fade that ends before its peak",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).acquired = 12),
    ],
    [
      "a weight of zero",
      (rules: Record<string, unknown>) =>
        ((rules.weights as Record<string, unknown>).low = 0),
    ],
    [
      "a weight of 1001",
      (rules: Record<string, unknown>) =>
        ((rules.weights as Record<string, unknown>).high = 1001),
    ],
    [
      "an extra strength",
      (rules: Record<string, unknown>) =>
        ((rules.weights as Record<string, unknown>).extreme = 40),
    ],
    [
      "a negative grace period",
      (rules: Record<string, unknown>) => (rules.unknownGraceDays = -1),
    ],
    [
      "a floor above 100 percent",
      (rules: Record<string, unknown>) =>
        ((rules.acquired as Record<string, unknown>).floorBp = 10001),
    ],
    [
      "a lower scale bound above one",
      (rules: Record<string, unknown>) =>
        ((rules.headcount as Record<string, unknown>).minimumScaleBp = 10001),
    ],
    [
      "an upper scale bound below one",
      (rules: Record<string, unknown>) =>
        ((rules.headcount as Record<string, unknown>).maximumScaleBp = 9999),
    ],
    [
      "a shrink window whose short side is not shorter",
      (rules: Record<string, unknown>) =>
        ((rules.headcountShrinking as Record<string, unknown>).shortMonths =
          12),
    ],
    [
      "a high decline below the minimum",
      (rules: Record<string, unknown>) =>
        ((rules.headcountShrinking as Record<string, unknown>).highDeclineBp =
          999),
    ],
    [
      "a stalled maximum below its minimum",
      (rules: Record<string, unknown>) =>
        ((rules.stalledFunding as Record<string, unknown>).maximumMonths = 23),
    ],
    [
      "a stalled maximum beyond the history window",
      (rules: Record<string, unknown>) =>
        ((rules.stalledFunding as Record<string, unknown>).maximumMonths = 61),
    ],
    [
      "no round tokens",
      (rules: Record<string, unknown>) =>
        ((rules.stalledFunding as Record<string, unknown>).roundTokens = []),
    ],
    [
      "a round token that is not a token",
      (rules: Record<string, unknown>) =>
        ((rules.stalledFunding as Record<string, unknown>).roundTokens = [
          "Series B",
        ]),
    ],
    [
      "a repeated round token",
      (rules: Record<string, unknown>) =>
        ((rules.stalledFunding as Record<string, unknown>).roundTokens = [
          "seed",
          "seed",
        ]),
    ],
    [
      "more than forty round tokens",
      (rules: Record<string, unknown>) =>
        ((rules.stalledFunding as Record<string, unknown>).roundTokens =
          Array.from({ length: 41 }, (_, index) => `round_${index}`)),
    ],
    [
      "an unknown stalled key",
      (rules: Record<string, unknown>) =>
        ((rules.stalledFunding as Record<string, unknown>).extra = 1),
    ],
    [
      "a vesting window that ends before it starts",
      (rules: Record<string, unknown>) =>
        ((rules.vestingCohort as Record<string, unknown>).surgeEndMonthsAgo =
          54),
    ],
    [
      "a vesting window beyond the history window",
      (rules: Record<string, unknown>) =>
        ((rules.vestingCohort as Record<string, unknown>).surgeStartMonthsAgo =
          61),
    ],
    [
      "a medium vesting growth below the minimum",
      (rules: Record<string, unknown>) =>
        ((rules.vestingCohort as Record<string, unknown>).mediumGrowthBp =
          2999),
    ],
  ])("refuses %s", (_label, mutate) => {
    const rules = clone();
    mutate(rules);
    expect(parseMarketSignalRules(rules)).toBeNull();
  });

  it.each([null, undefined, "text", 3, [], true])(
    "refuses %j as rules",
    (value) => {
      expect(parseMarketSignalRules(value)).toBeNull();
    },
  );

  it.each(["leadership_arrival", "tender_offer"] as const)(
    "refuses a missing %s fade",
    (kind) => {
      const rules = clone();
      delete (rules.fadeMonths as Record<string, unknown>)[kind];
      expect(parseMarketSignalRules(rules)).toBeNull();
    },
  );

  it.each(["leadership_arrival", "tender_offer"] as const)(
    "holds the %s fade to whole months in the fade range",
    (kind) => {
      for (const bad of [
        null,
        0,
        marketSignalFadeMonthsRange[1] + 1,
        4.5,
        "9",
      ]) {
        const rules = clone();
        (rules.fadeMonths as Record<string, unknown>)[kind] = bad;
        expect(parseMarketSignalRules(rules)).toBeNull();
      }
      for (const good of marketSignalFadeMonthsRange) {
        const rules = clone();
        (rules.fadeMonths as Record<string, unknown>)[kind] = good;
        expect(parseMarketSignalRules(rules)?.fadeMonths[kind]).toBe(good);
      }
    },
  );

  it("refuses the stored ten-fade document as rules in force", () => {
    expect(
      parseMarketSignalRules(
        JSON.parse(JSON.stringify(defaultMarketSignalRulesDocument)),
      ),
    ).toBeNull();
  });

  it("reads the stored document and refuses the twelve-fade rules in force as a document", () => {
    const document = JSON.parse(
      JSON.stringify(defaultMarketSignalRulesDocument),
    );
    expect(parseMarketSignalRulesDocument(document)).toEqual(
      defaultMarketSignalRulesDocument,
    );
    expect(parseMarketSignalRulesDocument(clone())).toBeNull();
  });

  it("accepts a changed fade and keeps the rest", () => {
    const rules = clone();
    (rules.fadeMonths as Record<string, unknown>).layoffs = 12;
    const parsed = parseMarketSignalRules(rules) as MarketSignalRules;
    expect(parsed.fadeMonths.layoffs).toBe(12);
    expect(parsed.weights).toEqual(defaultMarketSignalRules.weights);
  });
});

describe("market signal liveness vectors", () => {
  it("has a closed, uniquely named vector format", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(new Set(vectors.livenessCases.map((item) => item.name)).size).toBe(
      vectors.livenessCases.length,
    );
  });

  it.each(vectors.livenessCases)(
    "$name",
    ({ kind, occurredOn, endedOn, asOf, fadeMonths, expected }) => {
      const rules: MarketSignalRules =
        fadeMonths === null
          ? defaultMarketSignalRules
          : {
              ...defaultMarketSignalRules,
              fadeMonths: {
                ...defaultMarketSignalRules.fadeMonths,
                [kind]: fadeMonths,
              },
            };
      expect(
        isMarketSignalLive(
          { endedOn, kind: kind as MarketSignalKind, occurredOn },
          rules,
          asOf,
        ),
      ).toBe(expected);
    },
  );

  it("never counts a malformed day as live", () => {
    expect(
      isMarketSignalLive(
        { endedOn: null, kind: "layoffs", occurredOn: "2026-02-30" },
        defaultMarketSignalRules,
        "2026-11-20",
      ),
    ).toBe(false);
    expect(
      isMarketSignalLive(
        { endedOn: null, kind: "layoffs", occurredOn: "2026-02-01" },
        defaultMarketSignalRules,
        "not a day",
      ),
    ).toBe(false);
    expect(
      isMarketSignalLive(
        {
          endedOn: "soon",
          kind: "headcount_shrinking",
          occurredOn: "2026-02-01",
        },
        defaultMarketSignalRules,
        "2026-11-20",
      ),
    ).toBe(false);
  });
});
