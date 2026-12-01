import { describe, expect, it } from "vitest";

import vectors from "../src/market-signals/market-signals.vectors.json" with { type: "json" };
import {
  defaultMarketSignalRules,
  defaultMarketSignalRulesDocument,
  isMarketSignalLive,
  marketSignalFadeMonthsRange,
  marketSignalFunctionKeys,
  marketSignalFunctionKinds,
  marketSignalFunctionRequiredKinds,
  marketSignalRulesDocumentKinds,
  marketSignalSearchKinds,
  marketSignalStrengthForLevel,
  marketSignalTalentIntelligenceDataRuleKinds,
  marketSignalTalentIntelligenceFadeKinds,
  marketSignalTalentIntelligenceRuleRanges,
  talentFunctionKeys,
  talentIntelligencePolicySettings,
  parseMarketSignalRulesDocument,
  findTalentIntelligencePolicySetting,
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

type FedRules = {
  enrichment: { freshDays: number };
  fadeMonths: Record<string, number | null>;
  functionShrinking: Record<string, number>;
  hiringSlowdown: Record<string, number | string | undefined>;
  recentRaise: { months: number; strength: string | undefined };
};

function clone(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(defaultMarketSignalRules)) as Record<
    string,
    unknown
  >;
}

describe("market signal vocabulary", () => {
  it("names the fifteen kinds and the six a rule writes", () => {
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
      "recent_raise",
      "function_shrinking",
      "hiring_slowdown",
    ]);
    expect([...marketSignalDataRuleKinds]).toEqual([
      "stalled_funding",
      "headcount_shrinking",
      "vesting_cohort",
      "recent_raise",
      "function_shrinking",
      "hiring_slowdown",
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
    expect([...marketSignalTalentIntelligenceDataRuleKinds]).toEqual([
      "recent_raise",
      "function_shrinking",
      "hiring_slowdown",
    ]);
    expect(
      [
        ...marketSignalRulesDocumentKinds,
        ...marketSignalTalentIntelligenceFadeKinds,
        ...marketSignalTalentIntelligenceDataRuleKinds,
      ].sort(),
    ).toEqual([...marketSignalKinds].sort());
  });

  it("lets two kinds carry a function and requires it of one", () => {
    expect([...marketSignalFunctionKinds]).toEqual([
      "leadership_arrival",
      "function_shrinking",
    ]);
    expect([...marketSignalFunctionRequiredKinds]).toEqual([
      "function_shrinking",
    ]);
    expect([...marketSignalFunctionKeys]).toEqual(
      talentFunctionKeys.filter((key) => key !== "other"),
    );
    expect(marketSignalFunctionKeys).toHaveLength(12);
  });

  it("records every kind on a search except the one that always names a team", () => {
    expect(marketSignalSearchKinds).toHaveLength(14);
    expect(marketSignalSearchKinds).not.toContain("function_shrinking");
    expect(marketSignalSearchKinds).toEqual(
      marketSignalKinds.filter((kind) => kind !== "function_shrinking"),
    );
  });

  it("reads a strength level as low, medium or high and nothing else", () => {
    expect([1, 2, 3].map(marketSignalStrengthForLevel)).toEqual([
      "low",
      "medium",
      "high",
    ]);
    expect(() => marketSignalStrengthForLevel(0)).toThrow();
    expect(() => marketSignalStrengthForLevel(4)).toThrow();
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

  it("reads the rules in force with every setting that feeds them at each of its Member limits", () => {
    const feeds: readonly (readonly [
      string,
      (rules: FedRules, value: number) => void,
    ])[] = [
      [
        "market_leadership_arrival_fade_months",
        (rules, value) => (rules.fadeMonths.leadership_arrival = value),
      ],
      [
        "market_tender_offer_fade_months",
        (rules, value) => (rules.fadeMonths.tender_offer = value),
      ],
      [
        "market_recent_raise_months",
        (rules, value) => (rules.recentRaise.months = value),
      ],
      [
        "market_recent_raise_strength_level",
        (rules, value) =>
          (rules.recentRaise.strength = ["low", "medium", "high"][value - 1]),
      ],
      [
        "market_function_shrinking_months",
        (rules, value) => (rules.functionShrinking.months = value),
      ],
      [
        "market_function_shrinking_min_decline_percent",
        (rules, value) =>
          (rules.functionShrinking.minimumDeclinePercent = value),
      ],
      [
        "market_function_shrinking_high_decline_percent",
        (rules, value) => (rules.functionShrinking.highDeclinePercent = value),
      ],
      [
        "market_function_shrinking_min_team_headcount",
        (rules, value) =>
          (rules.functionShrinking.minimumTeamHeadcount = value),
      ],
      [
        "market_function_shrinking_min_gap_percent",
        (rules, value) => (rules.functionShrinking.minimumGapPercent = value),
      ],
      [
        "market_hiring_slowdown_average_months",
        (rules, value) => (rules.hiringSlowdown.averageMonths = value),
      ],
      [
        "market_hiring_slowdown_min_drop_percent",
        (rules, value) => (rules.hiringSlowdown.minimumDropPercent = value),
      ],
      [
        "market_hiring_slowdown_min_average_open_jobs",
        (rules, value) => (rules.hiringSlowdown.minimumAverageOpenJobs = value),
      ],
      [
        "market_hiring_slowdown_strength_level",
        (rules, value) =>
          (rules.hiringSlowdown.strength = ["low", "medium", "high"][
            value - 1
          ]),
      ],
      [
        "market_enrichment_fresh_days",
        (rules, value) => (rules.enrichment.freshDays = value),
      ],
    ];
    for (const [key, apply] of feeds) {
      const setting = findTalentIntelligencePolicySetting(key)!;
      for (const value of [setting.minimum, setting.maximum]) {
        const rules = clone() as unknown as FedRules;
        apply(rules, value);
        expect(
          parseMarketSignalRules(rules),
          `${key} at ${value}`,
        ).not.toBeNull();
      }
    }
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
      function_shrinking: null,
      hiring_slowdown: null,
      leadership_arrival: 9,
      recent_raise: null,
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

  it("seeds the talent intelligence data rules from the policy defaults", () => {
    expect(defaultMarketSignalRules.recentRaise).toEqual({
      months: 6,
      strength: "medium",
    });
    expect(defaultMarketSignalRules.functionShrinking).toEqual({
      highDeclinePercent: 30,
      minimumDeclinePercent: 15,
      minimumGapPercent: 5,
      minimumTeamHeadcount: 10,
      months: 6,
    });
    expect(defaultMarketSignalRules.hiringSlowdown).toEqual({
      averageMonths: 6,
      minimumAverageOpenJobs: 10,
      minimumDropPercent: 50,
      strength: "low",
    });
    expect(defaultMarketSignalRules.enrichment).toEqual({ freshDays: 62 });
  });

  it("holds each data rule range to the policy limits of its setting", () => {
    const limit = (key: string) => {
      const setting = talentIntelligencePolicySettings.find(
        (item) => item.key === key,
      )!;
      return [setting.minimum, setting.maximum];
    };
    const ranges = marketSignalTalentIntelligenceRuleRanges;
    expect([...ranges.recentRaise.months]).toEqual(
      limit("market_recent_raise_months"),
    );
    expect([...ranges.functionShrinking.months]).toEqual(
      limit("market_function_shrinking_months"),
    );
    expect([...ranges.functionShrinking.minimumDeclinePercent]).toEqual(
      limit("market_function_shrinking_min_decline_percent"),
    );
    expect([...ranges.functionShrinking.highDeclinePercent]).toEqual(
      limit("market_function_shrinking_high_decline_percent"),
    );
    expect([...ranges.functionShrinking.minimumTeamHeadcount]).toEqual(
      limit("market_function_shrinking_min_team_headcount"),
    );
    expect([...ranges.functionShrinking.minimumGapPercent]).toEqual(
      limit("market_function_shrinking_min_gap_percent"),
    );
    expect([...ranges.hiringSlowdown.averageMonths]).toEqual(
      limit("market_hiring_slowdown_average_months"),
    );
    expect([...ranges.hiringSlowdown.minimumDropPercent]).toEqual(
      limit("market_hiring_slowdown_min_drop_percent"),
    );
    expect([...ranges.hiringSlowdown.minimumAverageOpenJobs]).toEqual(
      limit("market_hiring_slowdown_min_average_open_jobs"),
    );
    expect([...ranges.enrichment.freshDays]).toEqual(
      limit("market_enrichment_fresh_days"),
    );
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
      "a fade on recent raise",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).recent_raise = 6),
    ],
    [
      "a fade on function shrinking",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).function_shrinking = 6),
    ],
    [
      "a fade on hiring slowdown",
      (rules: Record<string, unknown>) =>
        ((rules.fadeMonths as Record<string, unknown>).hiring_slowdown = 6),
    ],
    [
      "a missing recent raise group",
      (rules: Record<string, unknown>) => delete rules.recentRaise,
    ],
    [
      "a missing enrichment group",
      (rules: Record<string, unknown>) => delete rules.enrichment,
    ],
    [
      "an unknown recent raise key",
      (rules: Record<string, unknown>) =>
        ((rules.recentRaise as Record<string, unknown>).extra = 1),
    ],
    [
      "a recent raise of 37 months",
      (rules: Record<string, unknown>) =>
        ((rules.recentRaise as Record<string, unknown>).months = 37),
    ],
    [
      "a recent raise of no months",
      (rules: Record<string, unknown>) =>
        ((rules.recentRaise as Record<string, unknown>).months = 0),
    ],
    [
      "a recent raise strength that is not a strength",
      (rules: Record<string, unknown>) =>
        ((rules.recentRaise as Record<string, unknown>).strength = "extreme"),
    ],
    [
      "a team window of 2 months",
      (rules: Record<string, unknown>) =>
        ((rules.functionShrinking as Record<string, unknown>).months = 2),
    ],
    [
      "a team decline of 101 percent",
      (rules: Record<string, unknown>) =>
        ((
          rules.functionShrinking as Record<string, unknown>
        ).minimumDeclinePercent = 101),
    ],
    [
      "a fractional team size",
      (rules: Record<string, unknown>) =>
        ((
          rules.functionShrinking as Record<string, unknown>
        ).minimumTeamHeadcount = 10.5),
    ],
    [
      "a team gap given as text",
      (rules: Record<string, unknown>) =>
        ((
          rules.functionShrinking as Record<string, unknown>
        ).minimumGapPercent = "5"),
    ],
    [
      "a missing hiring slowdown strength",
      (rules: Record<string, unknown>) =>
        delete (rules.hiringSlowdown as Record<string, unknown>).strength,
    ],
    [
      "a hiring slowdown average of 13 months",
      (rules: Record<string, unknown>) =>
        ((rules.hiringSlowdown as Record<string, unknown>).averageMonths = 13),
    ],
    [
      "a hiring slowdown drop of zero percent",
      (rules: Record<string, unknown>) =>
        ((rules.hiringSlowdown as Record<string, unknown>).minimumDropPercent =
          0),
    ],
    [
      "freshness of 30 days",
      (rules: Record<string, unknown>) =>
        ((rules.enrichment as Record<string, unknown>).freshDays = 30),
    ],
    [
      "freshness of 366 days",
      (rules: Record<string, unknown>) =>
        ((rules.enrichment as Record<string, unknown>).freshDays = 366),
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

  it("accepts a team high threshold below its minimum, so every team signal is high", () => {
    const rules = clone();
    (rules.functionShrinking as Record<string, unknown>).highDeclinePercent = 1;
    expect(parseMarketSignalRules(rules)?.functionShrinking).toMatchObject({
      highDeclinePercent: 1,
      minimumDeclinePercent: 15,
    });
  });

  it("refuses the stored ten-fade document as rules in force", () => {
    expect(
      parseMarketSignalRules(
        JSON.parse(JSON.stringify(defaultMarketSignalRulesDocument)),
      ),
    ).toBeNull();
  });

  it("reads the stored document and refuses the rules in force as a document", () => {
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
