import type {
  MarketCompanySignals,
  MarketScoreView,
  MarketSignalChangeView,
  MarketSignalsOverview,
  MarketSignalsOverviewCompany,
  MarketSignalView,
  TargetMarketView,
} from "@provena/application";
import {
  defaultMarketSignalRules,
  marketOpennessForFunction,
  type MarketOpennessCompanyInput,
  type MarketOpennessForFunction,
  type MarketOpennessSignalInput,
  type TalentFunctionKey,
} from "@provena/domain";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const marketIds = {
  company: id(1),
  member: id(7),
  other: id(2),
  role: id(5),
  target: id(2001),
} as const;

export const currentScore: MarketScoreView = {
  opennessScore: 30,
  scoredOn: "2026-11-23",
  state: "current",
};
export const staleScore: MarketScoreView = {
  opennessScore: null,
  scoredOn: "2026-11-20",
  state: "stale",
};
export const unscoredScore: MarketScoreView = {
  opennessScore: null,
  scoredOn: null,
  state: "unscored",
};

export function newsSignal(
  n: number,
  overrides: Partial<MarketSignalView> = {},
): MarketSignalView {
  return {
    functionKey: null,
    kind: "layoffs",
    occurredOn: "2026-11-13",
    origin: "news_research",
    publisher: "news.example.test",
    signalId: id(100 + n),
    sourceUrl: `https://news.example.test/story-${n}`,
    strength: "high",
    ...overrides,
  };
}

export function dataSignal(
  n: number,
  overrides: Partial<MarketSignalView> = {},
): MarketSignalView {
  return {
    functionKey: null,
    kind: "stalled_funding",
    occurredOn: "2026-10-01",
    origin: "data_rule",
    publisher: null,
    signalId: id(100 + n),
    sourceUrl: null,
    strength: "medium",
    ...overrides,
  };
}

/** A signal about one team, which is not in the company's score. */
export function teamSignal(
  n: number,
  overrides: Partial<MarketSignalView> = {},
): MarketSignalView {
  return dataSignal(n, {
    functionKey: "sales",
    kind: "function_shrinking",
    strength: "medium",
    ...overrides,
  });
}

export function overviewCompany(
  n: number,
  overrides: Partial<MarketSignalsOverviewCompany> = {},
): MarketSignalsOverviewCompany {
  return {
    domain: `co${n}.example.test`,
    liveSignalCount: 1,
    marketCompanyId: id(n),
    name: `Company ${n}`,
    score: currentScore,
    signals: [newsSignal(n)],
    signalsTruncated: false,
    ...overrides,
  };
}

export function changeOf(
  n: number,
  overrides: Partial<MarketSignalChangeView> = {},
): MarketSignalChangeView {
  return {
    change: "gained",
    changeId: id(300 + n),
    changedOn: "2026-11-23",
    companyName: "Company 1",
    marketCompanyId: id(1),
    reason: "recorded",
    signal: newsSignal(1),
    ...overrides,
  };
}

export function overviewOf(
  overrides: Partial<MarketSignalsOverview> = {},
): MarketSignalsOverview {
  return {
    asOf: "2026-11-23",
    changes: [
      changeOf(1),
      changeOf(2, {
        change: "lost",
        companyName: "Company 2",
        marketCompanyId: id(2),
        reason: "faded",
        signal: dataSignal(2, { kind: "stalled_funding" }),
      }),
    ],
    changesTruncated: false,
    companies: [
      overviewCompany(1),
      overviewCompany(2, {
        liveSignalCount: 2,
        score: staleScore,
        signals: [newsSignal(3, { occurredOn: "2026-11-01" }), dataSignal(4)],
      }),
      overviewCompany(3, {
        liveSignalCount: 0,
        score: unscoredScore,
        signals: [],
      }),
    ],
    companiesTruncated: false,
    dormantCount: 4,
    latestScoredOn: "2026-11-23",
    trackedCount: 3,
    ...overrides,
  };
}

export function companyOf(
  overrides: Partial<MarketCompanySignals> = {},
): MarketCompanySignals {
  return {
    changes: [changeOf(1)],
    changesTruncated: false,
    domain: "co1.example.test",
    listing: {
      listedOn: null,
      lockVersion: BigInt(4),
      origin: null,
      refreshPending: false,
      setAt: null,
      setByName: null,
      sourceUrl: null,
    },
    liveSignalCount: 1,
    marketCompanyId: id(1),
    name: "Company 1",
    score: currentScore,
    signals: [newsSignal(1)],
    signalsTruncated: false,
    trackingStatus: "tracked",
    ...overrides,
  };
}

export function targetMarketOf(
  overrides: Partial<TargetMarketView> = {},
): TargetMarketView {
  return {
    liveSignalCount: 1,
    marketCompanyId: id(1),
    score: currentScore,
    signals: [newsSignal(1)],
    signalsTruncated: false,
    trackingStatus: "tracked",
    ...overrides,
  };
}

const teamFigures = {
  anchorMonth: "2026-05-01",
  companyBase: 400,
  companyDeclineBp: 100,
  companyNow: 396,
  declineBp: 1786,
  periodMonth: "2026-11-01",
  teamBase: 84,
  teamNow: 69,
};

/** The three live signals a current company holds for a role on sales: one news, one data, one team. */
export function opennessSignals(): readonly MarketOpennessSignalInput[] {
  return [
    {
      detail: "scale_major",
      evidence: null,
      functionKey: null,
      kind: "layoffs",
      occurredOn: "2026-11-13",
      origin: "news_research",
      publisher: "news.example.test",
      signalId: id(301),
      sourceUrl: "https://news.example.test/story-301",
      strength: "high",
    },
    {
      detail: null,
      evidence: {
        anchorHeadcount: 500,
        anchorMonths: 6,
        anchorProvider: "exa",
        declineBp: 1200,
        nowHeadcount: 440,
        nowProvider: "exa",
        pairCount: 3,
        scaleBp: null,
      },
      functionKey: null,
      kind: "headcount_shrinking",
      occurredOn: "2026-11-10",
      origin: "data_rule",
      publisher: null,
      signalId: id(302),
      sourceUrl: null,
      strength: "medium",
    },
    {
      detail: null,
      evidence: teamFigures,
      functionKey: "sales",
      kind: "function_shrinking",
      occurredOn: "2026-11-12",
      origin: "data_rule",
      publisher: null,
      signalId: id(303),
      sourceUrl: null,
      strength: "high",
    },
  ];
}

export function opennessCompanyOf(
  overrides: Partial<
    Extract<MarketOpennessCompanyInput, { state: "current" }>
  > = {},
): MarketOpennessCompanyInput {
  return {
    companyScore: 50,
    marketCompanyId: marketIds.company,
    policyVersionId: id(900),
    scoredOn: "2026-11-23",
    signals: opennessSignals(),
    state: "current",
    ...overrides,
  };
}

/** The domain's answer for the company above and a team, as the use case returns it. */
export function opennessOf(
  functionKey: TalentFunctionKey | null = "sales",
  company: MarketOpennessCompanyInput = opennessCompanyOf(),
): MarketOpennessForFunction {
  return marketOpennessForFunction(
    company.state === "current"
      ? {
          ...company,
          signals: company.signals.filter(
            (signal) =>
              signal.functionKey === null || signal.functionKey === functionKey,
          ),
        }
      : company,
    defaultMarketSignalRules,
    functionKey,
  );
}
