import { describe, expect, it } from "vitest";

import {
  defaultMarketSignalRules,
  isMarketSignalLive,
  marketNewsDetailStrengths,
  marketOpennessForFunction,
  marketOpennessForPerson,
  marketOpennessScore,
  marketOpennessScoreCap,
  marketOpennessSentenceFor,
  marketOpennessSentenceTemplates,
  marketSignalFadesOn,
  marketSignalKinds,
  readMarketSignalFigures,
  type MarketOpennessCompanyInput,
  type MarketOpennessSignalInput,
  type MarketSignalKind,
} from "../../src/index.js";

const rules = defaultMarketSignalRules;
const scoredOn = "2026-11-30";
const companyId = "00000000-0000-4000-8000-0000000000c1";
const policyVersionId = "00000000-0000-4000-8000-0000000000a1";

const teamFigures = {
  anchorMonth: "2026-05-01",
  companyBase: 400,
  companyDeclineBp: 100,
  companyNow: 396,
  declineBp: 1_786,
  periodMonth: "2026-11-01",
  teamBase: 84,
  teamNow: 69,
};

const headcountFigures = {
  anchorHeadcount: 500,
  anchorMonths: 6,
  anchorProvider: "exa",
  declineBp: 1_200,
  nowHeadcount: 440,
  nowProvider: "exa",
  pairCount: 3,
  scaleBp: null,
};

let counter = 0;
function signal(
  overrides: Partial<MarketOpennessSignalInput> &
    Pick<MarketOpennessSignalInput, "kind" | "strength">,
): MarketOpennessSignalInput {
  counter += 1;
  return {
    detail: null,
    evidence: null,
    functionKey: null,
    occurredOn: "2026-11-01",
    origin: "news_research",
    publisher: null,
    signalId: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    sourceUrl: null,
    ...overrides,
  };
}

function newsSignal(
  kind: MarketSignalKind,
  detail: string,
  strength: MarketOpennessSignalInput["strength"],
  extra: Partial<MarketOpennessSignalInput> = {},
): MarketOpennessSignalInput {
  return signal({
    detail,
    kind,
    publisher: "example.com",
    sourceUrl: "https://example.com/story",
    strength,
    ...extra,
  });
}

function dataSignal(
  kind: MarketSignalKind,
  strength: MarketOpennessSignalInput["strength"],
  evidence: MarketOpennessSignalInput["evidence"],
  extra: Partial<MarketOpennessSignalInput> = {},
): MarketOpennessSignalInput {
  return signal({
    evidence,
    kind,
    origin: "data_rule",
    strength,
    ...extra,
  });
}

function current(
  signals: readonly MarketOpennessSignalInput[],
  companyScore: number,
): MarketOpennessCompanyInput {
  return {
    companyScore,
    marketCompanyId: companyId,
    policyVersionId,
    scoredOn,
    signals,
    state: "current",
  };
}

const companyWide = (): MarketOpennessSignalInput[] => [
  dataSignal("headcount_shrinking", "medium", headcountFigures),
  newsSignal("layoffs", "scale_small", "low"),
];

const salesShrinking = () =>
  dataSignal("function_shrinking", "high", teamFigures, {
    functionKey: "sales",
  });

function ready(
  result: ReturnType<typeof marketOpennessForFunction>,
): Extract<ReturnType<typeof marketOpennessForFunction>, { state: "current" }> {
  if (result.state !== "current") throw new Error("expected current");
  return result;
}

describe("openness for a role", () => {
  it("scores company-wide signals alone as the stored score", () => {
    const result = ready(
      marketOpennessForFunction(current(companyWide(), 30), rules, "sales"),
    );
    expect(result.score).toBe(30);
    expect(result.companyScore).toBe(30);
    expect(result.functionKey).toBe("sales");
    expect(result.reasons.map((reason) => reason.scope)).toEqual([
      "company",
      "company",
    ]);
  });

  it("adds a matching team signal and reads it as a team reason", () => {
    const result = ready(
      marketOpennessForFunction(
        current([...companyWide(), salesShrinking()], 30),
        rules,
        "sales",
      ),
    );
    expect(result.score).toBe(60);
    expect(result.companyScore).toBe(30);
    const [first] = result.reasons;
    expect(first).toMatchObject({
      fadesOn: null,
      kind: "function_shrinking",
      scope: "team",
      weight: 30,
      sentence: {
        template: "team_fell",
        values: { from: 84, months: 6, teamKey: "sales", to: 69 },
      },
    });
  });

  it("refuses a signal for another team", () => {
    const stray = dataSignal("function_shrinking", "high", teamFigures, {
      functionKey: "engineering",
    });
    expect(() =>
      marketOpennessForFunction(current([stray], 0), rules, "sales"),
    ).toThrow();
  });

  it("counts company-wide signals only for no team and for other", () => {
    for (const team of [null, "other"] as const) {
      expect(
        ready(
          marketOpennessForFunction(current(companyWide(), 30), rules, team),
        ),
      ).toMatchObject({ functionKey: null, score: 30 });
      expect(() =>
        marketOpennessForFunction(
          current([...companyWide(), salesShrinking()], 30),
          rules,
          team,
        ),
      ).toThrow();
    }
  });

  it("passes the other states through with no score and no reasons", () => {
    expect(
      marketOpennessForFunction(
        { marketCompanyId: companyId, scoredOn: "2026-11-27", state: "stale" },
        null,
        "sales",
      ),
    ).toEqual({
      marketCompanyId: companyId,
      scoredOn: "2026-11-27",
      state: "stale",
    });
    for (const state of ["unscored", "untracked"] as const) {
      expect(
        marketOpennessForFunction(
          { marketCompanyId: companyId, state },
          null,
          "sales",
        ),
      ).toEqual({ marketCompanyId: companyId, state });
    }
  });

  it("throws for a current company without rules", () => {
    expect(() =>
      marketOpennessForFunction(current([], 0), null, "sales"),
    ).toThrow();
  });

  it("orders by weight, then recency, then the tie breaks", () => {
    const heavy = newsSignal("layoffs", "scale_major", "high", {
      occurredOn: "2026-10-01",
    });
    const recentMedium = newsSignal(
      "hiring_freeze",
      "freeze_company_wide",
      "medium",
      {
        occurredOn: "2026-11-20",
      },
    );
    const olderMedium = newsSignal(
      "rto_mandate",
      "mandate_relocation",
      "medium",
      {
        occurredOn: "2026-11-02",
      },
    );
    const sameDayLaterKind = newsSignal(
      "strategy_change",
      "strategy_pivot",
      "medium",
      {
        occurredOn: "2026-11-20",
      },
    );
    const low = newsSignal("layoffs", "scale_small", "low", {
      occurredOn: "2026-11-29",
    });
    const result = ready(
      marketOpennessForFunction(
        current([low, olderMedium, sameDayLaterKind, recentMedium, heavy], 0),
        rules,
        null,
      ),
    );
    expect(result.reasons.map((reason) => reason.signalId)).toEqual([
      heavy.signalId,
      recentMedium.signalId,
      sameDayLaterKind.signalId,
      olderMedium.signalId,
      low.signalId,
    ]);
  });

  it("breaks a full tie by team, then by id", () => {
    const base = {
      kind: "leadership_arrival",
      occurredOn: "2026-11-10",
      strength: "medium",
    } as const;
    const companyWideArrival = newsSignal(base.kind, "arrival_ceo", "medium", {
      occurredOn: base.occurredOn,
      signalId: "00000000-0000-4000-8000-0000000000f2",
    });
    const salesArrival = newsSignal(
      base.kind,
      "arrival_function_head",
      "medium",
      {
        functionKey: "sales",
        occurredOn: base.occurredOn,
        signalId: "00000000-0000-4000-8000-0000000000f1",
      },
    );
    const result = ready(
      marketOpennessForFunction(
        current([salesArrival, companyWideArrival], 0),
        rules,
        "sales",
      ),
    );
    expect(result.reasons.map((reason) => reason.scope)).toEqual([
      "company",
      "team",
    ]);
  });

  it("weighs an acquisition on its curve at the day it was scored", () => {
    const acquired = newsSignal("acquired", "deal_completed", "high", {
      occurredOn: "2026-11-01",
    });
    const result = ready(
      marketOpennessForFunction(current([acquired], 0), rules, null),
    );
    const reason = result.reasons[0]!;
    expect(reason.weight).toBeGreaterThanOrEqual(1);
    expect(reason.weight).toBeLessThan(30);
    expect(result.score).toBe(reason.weight);
  });

  it("caps the score", () => {
    const many = Array.from({ length: 400 }, () =>
      newsSignal("layoffs", "scale_major", "high"),
    );
    expect(
      ready(marketOpennessForFunction(current(many, 0), rules, null)).score,
    ).toBe(marketOpennessScoreCap);
  });

  it("equals the company score for company-wide sets", () => {
    const strengths = ["low", "medium", "high"] as const;
    for (let seed = 0; seed < 60; seed += 1) {
      const signals = Array.from({ length: (seed % 7) + 1 }, (_, index) =>
        newsSignal(
          marketSignalKinds[(seed + index) % 9]!,
          "scale_small",
          strengths[(seed * 3 + index) % 3]!,
          { occurredOn: `2026-0${(index % 9) + 1}-15` },
        ),
      );
      expect(
        ready(marketOpennessForFunction(current(signals, 0), rules, null))
          .score,
      ).toBe(marketOpennessScore(signals, rules, scoredOn));
    }
  });
});

describe("sentences", () => {
  const sentenceCases: readonly (readonly [
    string,
    MarketSignalKind,
    Record<string, number | string | null> | null,
    string | null,
    string | null,
    string,
    Record<string, number | string>,
  ])[] = [
    [
      "headcount_fell",
      "headcount_shrinking",
      headcountFigures,
      null,
      null,
      "headcount_fell",
      { from: 500, months: 6, to: 440 },
    ],
    [
      "headcount_fell_percent",
      "headcount_shrinking",
      { ...headcountFigures, nowProvider: "crust", scaleBp: 9_500 },
      null,
      null,
      "headcount_fell_percent",
      { months: 6, percent: 12 },
    ],
    [
      "funding_stalled",
      "stalled_funding",
      {
        anchorHeadcount: 100,
        growthBp: 2_550,
        peakHeadcount: 125,
        provider: "exa",
        roundMonths: 30,
        roundOn: "2024-05-01",
      },
      null,
      null,
      "funding_stalled",
      { months: 30, percent: 25 },
    ],
    [
      "cohort_vesting",
      "vesting_cohort",
      {
        endHeadcount: 150,
        growthBp: 5_000,
        pairCount: 2,
        scaleBp: null,
        startHeadcount: 100,
      },
      null,
      null,
      "cohort_vesting",
      {
        fromMonths: rules.vestingCohort.surgeStartMonthsAgo,
        percent: 50,
        toMonths: rules.vestingCohort.surgeEndMonthsAgo,
      },
    ],
    [
      "raised_amount",
      "recent_raise",
      {
        amountUsd: 40_000_000,
        roundMonths: 3,
        roundOn: "2026-08-15",
        roundType: "series_b",
      },
      null,
      null,
      "raised_amount",
      { amountUsd: 40_000_000, months: 3 },
    ],
    [
      "raised",
      "recent_raise",
      {
        amountUsd: null,
        roundMonths: 0,
        roundOn: "2026-11-15",
        roundType: "series_b",
      },
      null,
      null,
      "raised",
      { months: 0 },
    ],
    [
      "team_fell",
      "function_shrinking",
      teamFigures,
      null,
      "sales",
      "team_fell",
      { from: 84, months: 6, teamKey: "sales", to: 69 },
    ],
    [
      "open_jobs_fell",
      "hiring_slowdown",
      {
        averageMonths: 3,
        averageOpenJobs: 40,
        dropBp: 5_000,
        openJobs: 20,
        periodMonth: "2026-11-01",
      },
      null,
      null,
      "open_jobs_fell",
      { average: 40, months: 3, to: 20 },
    ],
  ];

  it.each(sentenceCases)(
    "writes %s from stored figures",
    (_name, kind, figures, detail, team, template, values) => {
      expect(
        marketOpennessSentenceFor(
          kind,
          figures === null ? null : readMarketSignalFigures(kind, figures),
          detail,
          team as "sales" | null,
          rules,
        ),
      ).toEqual({ template, values });
    },
  );

  const newsCases = Object.entries(marketNewsDetailStrengths).flatMap(
    ([kind, details]) =>
      Object.keys(details).map((detail) => [kind, detail] as const),
  );

  it("has one news template per closed detail", () => {
    expect(
      marketOpennessSentenceTemplates.filter((key) => key.startsWith("news_")),
    ).toEqual(newsCases.map(([, detail]) => `news_${detail}`));
    expect(marketOpennessSentenceTemplates).toHaveLength(30);
    expect(newsCases).toHaveLength(22);
  });

  it.each(newsCases)("writes the news sentence of %s %s", (kind, detail) => {
    const team = detail === "arrival_function_head" ? "sales" : null;
    expect(
      marketOpennessSentenceFor(
        kind as MarketSignalKind,
        null,
        detail,
        team,
        rules,
      ),
    ).toEqual({
      template: `news_${detail}`,
      values: team === null ? {} : { teamKey: "sales" },
    });
  });

  it("has a sentence for every template", () => {
    const written = new Set<string>(
      sentenceCases.map(([, , , , , template]) => template),
    );
    for (const [, detail] of newsCases) written.add(`news_${detail}`);
    expect([...written].sort()).toEqual(
      [...marketOpennessSentenceTemplates].sort(),
    );
  });

  it("writes no sentence for a head arrival without a team", () => {
    expect(
      marketOpennessSentenceFor(
        "leadership_arrival",
        null,
        "arrival_function_head",
        null,
        rules,
      ),
    ).toBeNull();
  });

  it("writes no sentence for a detail of another kind or none", () => {
    expect(
      marketOpennessSentenceFor("layoffs", null, "exit_ceo", null, rules),
    ).toBeNull();
    expect(
      marketOpennessSentenceFor("layoffs", null, null, null, rules),
    ).toBeNull();
    expect(
      marketOpennessSentenceFor("layoffs", null, "toString", null, rules),
    ).toBeNull();
  });

  it("gives unreadable figures no figures and no sentence", () => {
    const old = dataSignal(
      "function_shrinking",
      "high",
      { teamNow: 3 },
      {
        functionKey: "sales",
      },
    );
    const result = ready(
      marketOpennessForFunction(current([old], 0), rules, "sales"),
    );
    expect(result.reasons[0]).toMatchObject({ figures: null, sentence: null });
    expect(result.score).toBe(30);
  });

  it("reads figures only with exact keys and values of the right kind", () => {
    expect(readMarketSignalFigures("function_shrinking", teamFigures)).toEqual(
      teamFigures,
    );
    expect(
      readMarketSignalFigures("function_shrinking", {
        ...teamFigures,
        extra: 1,
      }),
    ).toBeNull();
    expect(
      readMarketSignalFigures("function_shrinking", {
        ...teamFigures,
        teamNow: 1.5,
      }),
    ).toBeNull();
    expect(
      readMarketSignalFigures("function_shrinking", {
        ...teamFigures,
        periodMonth: "2026-02-30",
      }),
    ).toBeNull();
    expect(
      readMarketSignalFigures("headcount_shrinking", {
        ...headcountFigures,
        nowProvider: "other",
      }),
    ).toBeNull();
    expect(
      readMarketSignalFigures("recent_raise", {
        amountUsd: 1,
        roundMonths: 1,
        roundOn: "2026-01-01",
        roundType: "Series B",
      }),
    ).toBeNull();
    expect(readMarketSignalFigures("layoffs", {})).toBeNull();
    expect(readMarketSignalFigures("hiring_slowdown", null)).toBeNull();
  });

  it("shows a news reason's page and publisher and no figures", () => {
    const result = ready(
      marketOpennessForFunction(
        current([newsSignal("layoffs", "scale_major", "high")], 30),
        rules,
        null,
      ),
    );
    expect(result.reasons[0]).toMatchObject({
      figures: null,
      origin: "news_research",
      source: { publisher: "example.com", url: "https://example.com/story" },
    });
  });
});

describe("fade days", () => {
  const fadeKinds = (marketSignalKinds as readonly MarketSignalKind[]).filter(
    (kind) => rules.fadeMonths[kind] !== null,
  );

  it("rolls a missing day into the first of the next month", () => {
    const oneMonth = {
      ...rules,
      fadeMonths: { ...rules.fadeMonths, layoffs: 1 },
    };
    expect(
      marketSignalFadesOn(
        { kind: "layoffs", occurredOn: "2026-01-31" },
        oneMonth,
      ),
    ).toBe("2026-03-01");
    expect(
      marketSignalFadesOn(
        { kind: "layoffs", occurredOn: "2024-01-31" },
        oneMonth,
      ),
    ).toBe("2024-03-01");
    expect(
      marketSignalFadesOn(
        { kind: "layoffs", occurredOn: "2026-11-30" },
        {
          ...rules,
          fadeMonths: { ...rules.fadeMonths, layoffs: 3 },
        },
      ),
    ).toBe("2027-03-01");
  });

  it("keeps the day number when the month has it", () => {
    const six = {
      ...rules,
      fadeMonths: { ...rules.fadeMonths, layoffs: 6 },
    };
    expect(
      marketSignalFadesOn({ kind: "layoffs", occurredOn: "2026-03-15" }, six),
    ).toBe("2026-09-15");
    expect(
      marketSignalFadesOn({ kind: "layoffs", occurredOn: "2026-08-31" }, six),
    ).toBe("2027-03-01");
  });

  it("is null for a data kind and a malformed day", () => {
    expect(
      marketSignalFadesOn(
        { kind: "function_shrinking", occurredOn: "2026-01-01" },
        rules,
      ),
    ).toBeNull();
    expect(
      marketSignalFadesOn({ kind: "layoffs", occurredOn: "2026-02-30" }, rules),
    ).toBeNull();
  });

  it("is the first day the signal is no longer live, for every day of two years", () => {
    const start = Date.UTC(2023, 11, 1);
    for (const kind of fadeKinds) {
      for (let offset = 0; offset < 366 + 366; offset += 1) {
        const occurredOn = new Date(start + offset * 86_400_000)
          .toISOString()
          .slice(0, 10);
        const fades = marketSignalFadesOn({ kind, occurredOn }, rules);
        expect(fades).not.toBeNull();
        const before = new Date(Date.parse(`${fades}T00:00:00Z`) - 86_400_000)
          .toISOString()
          .slice(0, 10);
        const input = { endedOn: null, kind, occurredOn };
        expect(isMarketSignalLive(input, rules, before)).toBe(true);
        expect(isMarketSignalLive(input, rules, fades!)).toBe(false);
      }
    }
  });
});

describe("openness for a person", () => {
  it("passes a person without a tracked employer through", () => {
    for (const employment of [
      "no_facts",
      "no_current_employer",
      "untracked",
    ] as const) {
      expect(
        marketOpennessForPerson({ employment, personId: "p" }, null),
      ).toEqual({ employment, personId: "p" });
    }
  });

  it("scores the employer for the function of the current job", () => {
    const person = marketOpennessForPerson(
      {
        company: current([...companyWide(), salesShrinking()], 30),
        employment: "tracked",
        functionKey: "sales",
        marketCompanyId: companyId,
        personId: "p",
      },
      rules,
    );
    if (person.employment !== "tracked") throw new Error("expected tracked");
    expect(person.openness).toMatchObject({ score: 60, state: "current" });
  });
});
