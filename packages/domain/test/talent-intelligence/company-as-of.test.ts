import { describe, expect, it } from "vitest";

import {
  companyAsOf,
  companyAsOfFunctionKeys,
  companyAsOfSettingsFromPolicy,
  companyAsOfStages,
  companyEarlyJoiner,
  companyGrowthWhileThere,
  companyHeadcountAt,
  companySizeBandOf,
  companySizeBands,
  companyStageOfRoundType,
  companyStageRank,
  talentIntelligencePolicyDefaults,
  type CompanyAsOfSettings,
  type MarketCompanyAsOfHistory,
} from "../../src/index.js";

const settings: CompanyAsOfSettings = companyAsOfSettingsFromPolicy(
  talentIntelligencePolicyDefaults,
);

function history(
  overrides: Partial<MarketCompanyAsOfHistory> = {},
): MarketCompanyAsOfHistory {
  return {
    marketCompanyId: "00000000-0000-4000-8000-000000000001",
    trackingStatus: "tracked",
    listedOn: null,
    fundingStoredOn: "2025-06-01",
    rounds: [],
    headcountPoints: [],
    functionMonths: [],
    ...overrides,
  };
}

const crust = (observedOn: string, headcount: number) =>
  ({ provider: "crust", observedOn, headcount }) as const;
const exa = (observedOn: string, headcount: number) =>
  ({ provider: "exa", observedOn, headcount }) as const;
const round = (
  announcedOn: string,
  roundType: string,
  amountUsd: number | null = 1_000_000,
) => ({ announcedOn, roundType, amountUsd });

describe("company as of settings", () => {
  it("reads the three policy settings and refuses a missing one", () => {
    expect(settings).toEqual({
      headcountToleranceMonths: 3,
      earlyJoinerHeadcountUnder: 50,
      earlyJoinerBeforeStageRank: 5,
    });
    const rest: Record<string, unknown> = {
      ...talentIntelligencePolicyDefaults,
    };
    delete rest.company_as_of_headcount_tolerance_months;
    expect(() => companyAsOfSettingsFromPolicy(rest)).toThrow(RangeError);
    expect(() =>
      companyAsOfSettingsFromPolicy({
        ...talentIntelligencePolicyDefaults,
        company_early_joiner_headcount_under: 1.5,
      }),
    ).toThrow(RangeError);
  });
});

describe("vocabularies", () => {
  it("ranks the stages from one", () => {
    expect(companyAsOfStages).toHaveLength(11);
    expect(companyStageRank("pre_seed")).toBe(1);
    expect(companyStageRank("series_c")).toBe(5);
    expect(companyStageRank("public")).toBe(11);
  });

  it("maps every staged, public and neutral round type and leaves the rest unplaced", () => {
    for (const stage of companyAsOfStages.filter((name) => name !== "public")) {
      expect(companyStageOfRoundType(stage)).toBe(stage);
    }
    for (const type of [
      "ipo",
      "post_ipo_equity",
      "post_ipo_debt",
      "post_ipo_secondary",
    ]) {
      expect(companyStageOfRoundType(type)).toBe("public");
    }
    for (const type of [
      "convertible_note",
      "debt_financing",
      "grant",
      "non_equity_assistance",
      "secondary_market",
    ]) {
      expect(companyStageOfRoundType(type)).toBe("neutral");
    }
    for (const type of [
      "angel",
      "series_unknown",
      "venture_round",
      "private_equity",
      "corporate_round",
      "public",
    ]) {
      expect(companyStageOfRoundType(type)).toBeNull();
    }
  });

  it("leaves other out of the teams a company can be asked about", () => {
    expect(companyAsOfFunctionKeys).toHaveLength(12);
    expect(companyAsOfFunctionKeys).not.toContain("other");
  });

  it("places the edges of every size band", () => {
    const edges: [number, string][] = [
      [0, "up_to_10"],
      [10, "up_to_10"],
      [11, "11_to_50"],
      [50, "11_to_50"],
      [51, "51_to_200"],
      [200, "51_to_200"],
      [201, "201_to_500"],
      [500, "201_to_500"],
      [501, "501_to_1000"],
      [1000, "501_to_1000"],
      [1001, "1001_to_5000"],
      [5000, "1001_to_5000"],
      [5001, "5001_to_10000"],
      [10_000, "5001_to_10000"],
      [10_001, "over_10000"],
    ];
    for (const [headcount, band] of edges) {
      expect(companySizeBandOf(headcount)).toBe(band);
    }
    expect(new Set(edges.map(([, band]) => band))).toEqual(
      new Set(companySizeBands),
    );
    expect(() => companySizeBandOf(-1)).toThrow(RangeError);
    expect(() => companySizeBandOf(1.5)).toThrow(RangeError);
  });
});

describe("companyHeadcountAt", () => {
  it("takes the point on the day", () => {
    const reading = companyHeadcountAt(
      history({ headcountPoints: [crust("2024-03-04", 120)] }),
      "2024-03-04",
      settings,
    );
    expect(reading).toEqual({
      status: "known",
      headcount: 120,
      observedOn: "2024-03-04",
      provider: "crust",
      distanceDays: 0,
    });
    const answer = companyAsOf(
      history({ headcountPoints: [crust("2024-03-04", 120)] }),
      "2024-03-04",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      status: "answered",
      sizeBand: { status: "known", band: "51_to_200" },
    });
  });

  it("takes the nearest point within the tolerance", () => {
    const reading = companyHeadcountAt(
      history({
        headcountPoints: [crust("2024-01-01", 40), crust("2024-05-20", 60)],
      }),
      "2024-03-01",
      settings,
    );
    expect(reading).toMatchObject({
      status: "known",
      headcount: 40,
      distanceDays: 60,
    });
  });

  it("breaks a tie by the earlier day and a same-day tie by Crustdata", () => {
    const tie = companyHeadcountAt(
      history({
        headcountPoints: [crust("2024-03-11", 70), crust("2024-02-20", 30)],
      }),
      "2024-03-01",
      settings,
    );
    // 2024-02-20 is 10 days before, 2024-03-11 is 10 days after.
    expect(tie).toMatchObject({ headcount: 30, observedOn: "2024-02-20" });
    const sameDay = companyHeadcountAt(
      history({
        headcountPoints: [exa("2024-03-01", 99), crust("2024-03-01", 100)],
      }),
      "2024-03-01",
      settings,
    );
    expect(sameDay).toMatchObject({ provider: "crust", headcount: 100 });
    const reversed = companyHeadcountAt(
      history({
        headcountPoints: [crust("2024-03-01", 100), exa("2024-03-01", 99)],
      }),
      "2024-03-01",
      settings,
    );
    expect(reversed).toMatchObject({ provider: "crust" });
  });

  it("uses a nearer Exa point over a farther Crustdata one", () => {
    const reading = companyHeadcountAt(
      history({
        headcountPoints: [crust("2024-01-15", 40), exa("2024-03-02", 44)],
      }),
      "2024-03-01",
      settings,
    );
    expect(reading).toMatchObject({ provider: "exa", headcount: 44 });
  });

  it("is unknown outside the tolerance and at exactly three calendar months it is used", () => {
    const outside = companyHeadcountAt(
      history({ headcountPoints: [crust("2023-11-30", 40)] }),
      "2024-03-01",
      settings,
    );
    expect(outside).toEqual({ status: "unknown", reason: "outside_tolerance" });
    const edge = companyHeadcountAt(
      history({ headcountPoints: [crust("2023-12-01", 40)] }),
      "2024-03-01",
      settings,
    );
    expect(edge).toMatchObject({ status: "known", headcount: 40 });
    const after = companyHeadcountAt(
      history({ headcountPoints: [crust("2024-06-01", 40)] }),
      "2024-03-01",
      settings,
    );
    expect(after).toMatchObject({ status: "known" });
    const afterOutside = companyHeadcountAt(
      history({ headcountPoints: [crust("2024-06-02", 40)] }),
      "2024-03-01",
      settings,
    );
    expect(afterOutside).toMatchObject({ status: "unknown" });
    const answer = companyAsOf(
      history({ headcountPoints: [crust("2023-11-30", 40)] }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      headcount: { status: "unknown", reason: "outside_tolerance" },
      sizeBand: { status: "unknown", reason: "headcount_unknown" },
    });
  });

  it("clamps the tolerance at the end of a month", () => {
    // 2024-05-31 less three months is 2024-02-29.
    const edge = companyHeadcountAt(
      history({ headcountPoints: [crust("2024-02-29", 12)] }),
      "2024-05-31",
      settings,
    );
    expect(edge).toMatchObject({ status: "known" });
    const outside = companyHeadcountAt(
      history({ headcountPoints: [crust("2024-02-28", 12)] }),
      "2024-05-31",
      settings,
    );
    expect(outside).toMatchObject({ status: "unknown" });
  });

  it("says no_points for a company with no point at all", () => {
    expect(companyHeadcountAt(history(), "2024-03-01", settings)).toEqual({
      status: "unknown",
      reason: "no_points",
    });
  });

  it("follows a wider tolerance setting", () => {
    const wide = { ...settings, headcountToleranceMonths: 12 };
    const reading = companyHeadcountAt(
      history({ headcountPoints: [crust("2023-04-01", 5)] }),
      "2024-03-01",
      wide,
    );
    expect(reading).toMatchObject({ status: "known", headcount: 5 });
  });
});

describe("companyAsOf funding", () => {
  it("answers untracked for a company that is not tracked", () => {
    expect(
      companyAsOf(
        history({ trackingStatus: "untracked" }),
        "2024-03-01",
        null,
        settings,
      ),
    ).toEqual({ status: "untracked" });
  });

  it("answers dormant companies from their history and says so", () => {
    const answer = companyAsOf(
      history({
        trackingStatus: "dormant",
        headcountPoints: [crust("2024-03-01", 8)],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      status: "answered",
      trackingStatus: "dormant",
      headcount: { status: "known", headcount: 8 },
    });
  });

  it("says no_round_before, never pre_seed, when funding was read and holds nothing by the day", () => {
    const answer = companyAsOf(
      history({ rounds: [round("2025-01-01", "seed")] }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      lastRound: { status: "unknown", reason: "no_round_before" },
      totalRaised: { status: "unknown", reason: "no_round_before" },
      stage: { status: "unknown", reason: "no_round_before" },
    });
  });

  it("says funding_not_enriched when funding was never read", () => {
    const answer = companyAsOf(
      history({ fundingStoredOn: null }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      lastRound: { status: "unknown", reason: "funding_not_enriched" },
      totalRaised: { status: "unknown", reason: "funding_not_enriched" },
      stage: { status: "unknown", reason: "funding_not_enriched" },
    });
  });

  it("answers funding_not_enriched for a held round when funding was never stored", () => {
    const answer = companyAsOf(
      history({
        fundingStoredOn: null,
        rounds: [round("2023-01-01", "series_a")],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      lastRound: { status: "unknown", reason: "funding_not_enriched" },
      stage: { status: "unknown", reason: "funding_not_enriched" },
    });
  });

  it("counts a round announced on the day", () => {
    const answer = companyAsOf(
      history({
        rounds: [
          round("2023-01-01", "series_a"),
          round("2024-03-01", "series_b"),
        ],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      lastRound: {
        status: "known",
        announcedOn: "2024-03-01",
        roundType: "series_b",
      },
      totalRaised: { status: "known", usd: 2_000_000, roundCount: 2 },
      stage: { status: "known", stage: "series_b", source: "round" },
    });
  });

  it("lets headcount stand while stage is unknown", () => {
    const answer = companyAsOf(
      history({
        fundingStoredOn: null,
        headcountPoints: [crust("2024-03-01", 33)],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      headcount: { status: "known", headcount: 33 },
      sizeBand: { status: "known", band: "11_to_50" },
      stage: { status: "unknown", reason: "funding_not_enriched" },
    });
  });

  it("is not moved by a later neutral round and says round_not_staged for an unplaced one", () => {
    const neutral = companyAsOf(
      history({
        rounds: [
          round("2023-01-01", "series_a"),
          round("2024-01-01", "debt_financing"),
        ],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(neutral).toMatchObject({
      lastRound: { roundType: "debt_financing" },
      stage: { status: "known", stage: "series_a", announcedOn: "2023-01-01" },
    });
    const unplaced = companyAsOf(
      history({
        rounds: [
          round("2023-01-01", "series_a"),
          round("2024-01-01", "venture_round"),
        ],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(unplaced).toMatchObject({
      stage: { status: "unknown", reason: "round_not_staged" },
    });
  });

  it("orders rounds of one day so the highest stage sets the stage", () => {
    const answer = companyAsOf(
      history({
        rounds: [
          round("2024-01-01", "series_b"),
          round("2024-01-01", "series_a"),
          round("2024-01-01", "venture_round"),
          round("2024-01-01", "grant"),
        ],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({
      lastRound: { roundType: "series_b" },
      stage: { stage: "series_b" },
    });
  });

  it("gives public from a listing on or before the day, even without funding", () => {
    const listed = companyAsOf(
      history({ fundingStoredOn: null, listedOn: "2024-03-01" }),
      "2024-03-01",
      null,
      settings,
    );
    expect(listed).toMatchObject({
      stage: { status: "known", stage: "public", source: "listing" },
      lastRound: { status: "unknown", reason: "funding_not_enriched" },
    });
    const notYet = companyAsOf(
      history({ fundingStoredOn: null, listedOn: "2024-03-02" }),
      "2024-03-01",
      null,
      settings,
    );
    expect(notYet).toMatchObject({
      stage: { status: "unknown", reason: "funding_not_enriched" },
    });
  });

  it("maps ipo rounds to public", () => {
    const answer = companyAsOf(
      history({ rounds: [round("2024-02-01", "post_ipo_equity")] }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({ stage: { stage: "public" } });
  });

  it("is stale for a day past the last read by more than the tolerance", () => {
    const edge = companyAsOf(
      history({
        fundingStoredOn: "2024-03-01",
        rounds: [round("2024-01-01", "seed")],
      }),
      "2024-06-01",
      null,
      settings,
    );
    expect(edge).toMatchObject({ stage: { stage: "seed" } });
    const stale = companyAsOf(
      history({
        fundingStoredOn: "2024-03-01",
        rounds: [round("2024-01-01", "seed")],
      }),
      "2024-06-02",
      null,
      settings,
    );
    expect(stale).toMatchObject({
      lastRound: { status: "unknown", reason: "funding_stale" },
      totalRaised: { status: "unknown", reason: "funding_stale" },
      stage: { status: "unknown", reason: "funding_stale" },
    });
    const listed = companyAsOf(
      history({ fundingStoredOn: "2024-03-01", listedOn: "2024-01-01" }),
      "2024-12-01",
      null,
      settings,
    );
    expect(listed).toMatchObject({
      stage: { stage: "public", source: "listing" },
    });
  });

  it("sums every round and says amount_missing with the known lower bound", () => {
    const known = companyAsOf(
      history({
        rounds: [
          round("2023-01-01", "seed", 500_000),
          round("2024-01-01", "debt_financing", 250_000),
        ],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(known).toMatchObject({
      totalRaised: { status: "known", usd: 750_000, roundCount: 2 },
    });
    const missing = companyAsOf(
      history({
        rounds: [
          round("2023-01-01", "seed", 500_000),
          round("2024-01-01", "series_a", null),
          round("2024-02-01", "series_b", null),
        ],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(missing).toMatchObject({
      totalRaised: {
        status: "unknown",
        reason: "amount_missing",
        knownUsd: 500_000,
        roundsWithoutAmount: 2,
      },
      stage: { stage: "series_b" },
    });
  });
});

describe("companyAsOf team headcount", () => {
  const months = [
    {
      functionKey: "sales",
      periodMonth: "2024-01-01",
      observedOn: "2024-01-20",
      headcount: 14,
      labelCount: 2,
    },
    {
      functionKey: "sales",
      periodMonth: "2024-02-01",
      observedOn: "2024-02-25",
      headcount: 16,
      labelCount: 1,
    },
    {
      functionKey: "engineering",
      periodMonth: "2024-03-01",
      observedOn: "2024-03-01",
      headcount: 40,
      labelCount: 1,
    },
  ] as const;

  it("is null when no team is asked", () => {
    const answer = companyAsOf(
      history({ functionMonths: months }),
      "2024-03-01",
      null,
      settings,
    );
    expect(answer).toMatchObject({ functionHeadcount: null });
  });

  it("takes the nearest month of the asked team with its label count", () => {
    const answer = companyAsOf(
      history({ functionMonths: months }),
      "2024-03-01",
      "sales",
      settings,
    );
    expect(answer).toMatchObject({
      functionHeadcount: {
        status: "known",
        functionKey: "sales",
        headcount: 16,
        periodMonth: "2024-02-01",
        labelCount: 1,
      },
    });
  });

  it("is outside_tolerance for a far month and no_points for a team with none", () => {
    const far = companyAsOf(
      history({ functionMonths: months }),
      "2025-01-01",
      "sales",
      settings,
    );
    expect(far).toMatchObject({
      functionHeadcount: { status: "unknown", reason: "outside_tolerance" },
    });
    const none = companyAsOf(
      history({ functionMonths: months }),
      "2024-03-01",
      "legal",
      settings,
    );
    expect(none).toMatchObject({
      functionHeadcount: { status: "unknown", reason: "no_points" },
    });
  });

  it("breaks a tie between months by the earlier one", () => {
    const answer = companyAsOf(
      history({
        functionMonths: [
          { ...months[0], observedOn: "2024-02-10", headcount: 1 },
          { ...months[1], observedOn: "2024-02-20", headcount: 2 },
        ],
      }),
      "2024-02-15",
      "sales",
      settings,
    );
    expect(answer).toMatchObject({ functionHeadcount: { headcount: 1 } });
  });
});

describe("outputs", () => {
  it("are frozen all the way down", () => {
    const answer = companyAsOf(
      history({
        headcountPoints: [crust("2024-03-01", 33)],
        rounds: [round("2024-01-01", "seed")],
      }),
      "2024-03-01",
      null,
      settings,
    );
    expect(Object.isFrozen(answer)).toBe(true);
    if (answer.status === "answered") {
      expect(Object.isFrozen(answer.headcount)).toBe(true);
      expect(Object.isFrozen(answer.stage)).toBe(true);
    }
    const joiner = companyEarlyJoiner(
      history(),
      { precision: "day", value: "2024-03-01" },
      settings,
    );
    expect(Object.isFrozen(joiner)).toBe(true);
    const growth = companyGrowthWhileThere(
      history(),
      "2024-01-01",
      "2024-03-01",
      settings,
    );
    expect(Object.isFrozen(growth)).toBe(true);
  });
});

describe("companyEarlyJoiner", () => {
  const day = (value: string) => ({ precision: "day", value }) as const;

  it("is untracked for an untracked company", () => {
    expect(
      companyEarlyJoiner(
        history({ trackingStatus: "untracked" }),
        day("2024-03-01"),
        settings,
      ),
    ).toEqual({ status: "untracked" });
  });

  it("is yes when the headcount was under the threshold", () => {
    const answer = companyEarlyJoiner(
      history({ headcountPoints: [crust("2024-03-01", 30)] }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({
      answer: "yes",
      headcountPart: {
        verdict: "yes",
        headcount: 30,
        headcountUnder: 50,
        provider: "crust",
      },
    });
  });

  it("is no at exactly the threshold, since under is strict", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 50)],
        rounds: [round("2023-01-01", "series_c")],
      }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({ answer: "no" });
  });

  it("is yes with a big headcount when series C came 8 months after the start", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [
          round("2023-01-01", "series_a"),
          round("2024-11-01", "series_c"),
        ],
      }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({
      answer: "yes",
      headcountPart: { verdict: "no", headcount: 400 },
      roundPart: {
        verdict: "yes",
        namedStage: "series_c",
        deciding: {
          announcedOn: "2024-11-01",
          roundType: "series_c",
          source: "round",
        },
      },
    });
  });

  it("is yes with an unknown headcount and a series A after the start", () => {
    const answer = companyEarlyJoiner(
      history({ rounds: [round("2024-06-01", "series_a")] }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({
      answer: "yes",
      headcountPart: { verdict: "unknown", reason: "no_points" },
      roundPart: { verdict: "yes" },
    });
  });

  it("is no with a big headcount and a series C before the start", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [round("2023-06-01", "series_c")],
      }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({
      answer: "no",
      roundPart: {
        verdict: "no",
        deciding: { announcedOn: "2023-06-01", stage: "series_c" },
      },
    });
  });

  it("is unknown with a big headcount and only a later series D", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [round("2025-01-01", "series_d")],
      }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({
      answer: "unknown",
      roundPart: { verdict: "unknown", reason: "no_named_round" },
    });
  });

  it("is not before a round announced on the start day", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [round("2024-03-01", "series_c")],
      }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({
      answer: "no",
      roundPart: { verdict: "no", deciding: { announcedOn: "2024-03-01" } },
    });
  });

  it("leaves the headcount unknown for a year start and uses the whole year for rounds", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-01-01", 5)],
        rounds: [round("2025-03-01", "seed")],
      }),
      { precision: "year", value: "2024" },
      settings,
    );
    expect(answer).toMatchObject({
      answer: "yes",
      headcountPart: { verdict: "unknown", reason: "start_too_vague" },
      roundPart: { verdict: "yes" },
    });
    const inside = companyEarlyJoiner(
      history({ rounds: [round("2024-06-01", "series_c")] }),
      { precision: "year", value: "2024" },
      settings,
    );
    expect(inside).toMatchObject({
      answer: "unknown",
      roundPart: { verdict: "unknown", reason: "no_named_round" },
    });
  });

  it("proves nothing from a month start in the month of the series C", () => {
    const inside = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [round("2024-03-15", "series_c")],
      }),
      { precision: "month", value: "2024-03" },
      settings,
    );
    expect(inside).toMatchObject({
      answer: "unknown",
      roundPart: { verdict: "unknown", reason: "no_named_round" },
    });
  });

  it("stays unknown when a round of the named rank is inside a month start and another follows it", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [
          round("2024-03-15", "series_c"),
          round("2024-10-01", "series_c"),
        ],
      }),
      { precision: "month", value: "2024-03" },
      settings,
    );
    expect(answer).toMatchObject({
      answer: "unknown",
      roundPart: { verdict: "unknown", reason: "no_named_round" },
    });
  });

  it("stays unknown when a lower stage follows a round of the named rank inside the start's month", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [
          round("2024-03-15", "series_d"),
          round("2024-10-01", "series_b"),
        ],
      }),
      { precision: "month", value: "2024-03" },
      settings,
    );
    expect(answer).toMatchObject({
      answer: "unknown",
      roundPart: { verdict: "unknown", reason: "no_named_round" },
    });
  });

  it("stays unknown when a listing is inside a year start and a public round follows", () => {
    const publicRank = { ...settings, earlyJoinerBeforeStageRank: 11 };
    const answer = companyEarlyJoiner(
      history({
        listedOn: "2024-06-01",
        rounds: [round("2025-02-01", "post_ipo_equity")],
      }),
      { precision: "year", value: "2024" },
      publicRank,
    );
    expect(answer).toMatchObject({
      answer: "unknown",
      roundPart: { verdict: "unknown", reason: "no_named_round" },
    });
  });

  it("is still yes when the named rank is only reached after the whole start period", () => {
    const answer = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [round("2024-04-02", "series_c")],
      }),
      { precision: "month", value: "2024-03" },
      settings,
    );
    expect(answer).toMatchObject({
      answer: "yes",
      roundPart: { verdict: "yes" },
    });
  });

  it("uses the first day of a month start for the headcount", () => {
    const answer = companyEarlyJoiner(
      history({ headcountPoints: [crust("2024-03-01", 20)] }),
      { precision: "month", value: "2024-03" },
      settings,
    );
    expect(answer).toMatchObject({
      headcountPart: { verdict: "yes", observedOn: "2024-03-01" },
    });
  });

  it("follows a different named stage", () => {
    const series = { ...settings, earlyJoinerBeforeStageRank: 3 };
    const before = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [round("2024-09-01", "series_a")],
      }),
      day("2024-03-01"),
      series,
    );
    expect(before).toMatchObject({
      answer: "yes",
      roundPart: { namedStage: "series_a" },
    });
    const after = companyEarlyJoiner(
      history({
        headcountPoints: [crust("2024-03-01", 400)],
        rounds: [round("2023-09-01", "series_b")],
      }),
      day("2024-03-01"),
      series,
    );
    expect(after).toMatchObject({ answer: "no" });
  });

  it("counts a listing as the public stage", () => {
    const answer = companyEarlyJoiner(
      history({
        fundingStoredOn: null,
        headcountPoints: [crust("2024-03-01", 400)],
        listedOn: "2020-01-01",
      }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({
      answer: "no",
      roundPart: {
        verdict: "no",
        deciding: { source: "listing", roundType: null },
      },
    });
  });

  it("names funding_not_enriched when nothing was read and nothing is listed", () => {
    const answer = companyEarlyJoiner(
      history({
        fundingStoredOn: null,
        headcountPoints: [crust("2024-03-01", 400)],
      }),
      day("2024-03-01"),
      settings,
    );
    expect(answer).toMatchObject({
      answer: "unknown",
      roundPart: { verdict: "unknown", reason: "funding_not_enriched" },
    });
  });

  it("refuses a start that is not a date", () => {
    expect(() =>
      companyEarlyJoiner(
        history(),
        { precision: "day", value: "2024-02-30" },
        settings,
      ),
    ).toThrow(RangeError);
  });
});

describe("companyGrowthWhileThere", () => {
  it("gives the ratio in basis points from one provider", () => {
    const answer = companyGrowthWhileThere(
      history({
        headcountPoints: [crust("2023-01-01", 50), crust("2024-01-01", 150)],
      }),
      "2023-01-01",
      "2024-01-01",
      settings,
    );
    expect(answer).toMatchObject({
      status: "answered",
      growth: {
        status: "known",
        provider: "crust",
        start: { observedOn: "2023-01-01", headcount: 50 },
        end: { observedOn: "2024-01-01", headcount: 150 },
        ratioBp: 30_000,
      },
    });
  });

  it("floors the ratio", () => {
    const answer = companyGrowthWhileThere(
      history({
        headcountPoints: [crust("2023-01-01", 3), crust("2024-01-01", 4)],
      }),
      "2023-01-01",
      "2024-01-01",
      settings,
    );
    expect(answer).toMatchObject({ growth: { ratioBp: 13_333 } });
  });

  it("falls back to Exa when it alone has both days", () => {
    const answer = companyGrowthWhileThere(
      history({
        headcountPoints: [
          crust("2023-01-01", 50),
          exa("2023-01-02", 60),
          exa("2024-01-01", 90),
        ],
      }),
      "2023-01-01",
      "2024-01-01",
      settings,
    );
    expect(answer).toMatchObject({
      growth: {
        status: "known",
        provider: "exa",
        start: { headcount: 60 },
        ratioBp: 15_000,
      },
    });
  });

  it("is unknown when the providers have no day in common", () => {
    const answer = companyGrowthWhileThere(
      history({
        headcountPoints: [crust("2023-01-01", 50), exa("2024-01-01", 90)],
      }),
      "2023-01-01",
      "2024-01-01",
      settings,
    );
    expect(answer).toMatchObject({
      growth: { status: "unknown", reason: "no_common_provider" },
    });
  });

  it("names the day with no point of any provider", () => {
    const noStart = companyGrowthWhileThere(
      history({ headcountPoints: [crust("2024-01-01", 90)] }),
      "2022-01-01",
      "2024-01-01",
      settings,
    );
    expect(noStart).toMatchObject({
      growth: { status: "unknown", reason: "start_unknown" },
    });
    const noEnd = companyGrowthWhileThere(
      history({ headcountPoints: [crust("2022-01-01", 90)] }),
      "2022-01-01",
      "2024-01-01",
      settings,
    );
    expect(noEnd).toMatchObject({
      growth: { status: "unknown", reason: "end_unknown" },
    });
  });

  it("is unknown for a zero start", () => {
    const answer = companyGrowthWhileThere(
      history({
        headcountPoints: [crust("2023-01-01", 0), crust("2024-01-01", 10)],
      }),
      "2023-01-01",
      "2024-01-01",
      settings,
    );
    expect(answer).toMatchObject({
      growth: { status: "unknown", reason: "start_zero" },
    });
  });

  it("is untracked for an untracked company and refuses an end before its start", () => {
    expect(
      companyGrowthWhileThere(
        history({ trackingStatus: "untracked" }),
        "2023-01-01",
        "2024-01-01",
        settings,
      ),
    ).toEqual({ status: "untracked" });
    expect(() =>
      companyGrowthWhileThere(history(), "2024-01-02", "2024-01-01", settings),
    ).toThrow(RangeError);
  });
});
