import { describe, expect, it } from "vitest";

import {
  changeOf,
  companyOf,
  currentScore,
  dataSignal,
  marketIds,
  newsSignal,
  opennessCompanyOf,
  opennessOf,
  overviewOf,
  staleScore,
  targetMarketOf,
  unscoredScore,
} from "./market-signals-test-fixtures";
import {
  publisherOf,
  toMarketCompanyView,
  toMarketSignalItemView,
  toMarketSignalsOverviewView,
  toMarketSignalSummaryView,
  toMarketTeamOpennessView,
  toTargetMarketCells,
  utcDayOf,
  utcMomentOf,
} from "./market-signals-view-model";

const live = (overrides: Record<string, unknown> = {}) => ({
  liveSignalCount: 1,
  signals: [newsSignal(1)],
  signalsTruncated: false,
  ...overrides,
});

describe("a signal as the screens draw it", () => {
  it("keeps the page and publisher of a news signal as its source", () => {
    expect(toMarketSignalItemView(newsSignal(1))).toEqual({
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
    });
  });

  it("gives a data rule signal a data source and no page", () => {
    expect(toMarketSignalItemView(dataSignal(2)).source).toEqual({
      basis: "funding_history",
      type: "data",
    });
  });

  it("names the history each data rule reads", () => {
    const basis = (
      kind: Parameters<typeof dataSignal>[1] extends infer T
        ? T extends { kind?: infer K }
          ? K
          : never
        : never,
    ) => toMarketSignalItemView(dataSignal(2, { kind })).source;
    expect(basis("recent_raise")).toEqual({
      basis: "funding_rounds",
      type: "data",
    });
    expect(basis("hiring_slowdown")).toEqual({
      basis: "open_jobs_history",
      type: "data",
    });
    expect(
      toMarketSignalItemView(
        dataSignal(2, { functionKey: "sales", kind: "function_shrinking" }),
      ),
    ).toMatchObject({
      functionKey: "sales",
      source: { basis: "team_headcount_history", type: "data" },
    });
  });

  it("refuses a signal drawn as data whose kind is not a data rule", () => {
    expect(() =>
      toMarketSignalItemView(
        dataSignal(2, { kind: "layoffs", origin: "data_rule" }),
      ),
    ).toThrow("must be a data rule");
  });

  it("keeps the function of a signal and nothing else about it", () => {
    expect(toMarketSignalItemView(newsSignal(1)).functionKey).toBeNull();
    expect(
      toMarketSignalItemView(
        newsSignal(1, { functionKey: "finance", kind: "leadership_arrival" }),
      ).functionKey,
    ).toBe("finance");
  });

  it("names the history a headcount rule reads", () => {
    for (const kind of ["headcount_shrinking", "vesting_cohort"] as const) {
      expect(toMarketSignalItemView(dataSignal(2, { kind })).source).toEqual({
        basis: "headcount_history",
        type: "data",
      });
    }
  });
});

describe("the score that sits beside the signals", () => {
  it("keeps a current score together with every live signal that makes it up", () => {
    expect(toMarketSignalSummaryView(live(), currentScore)).toEqual({
      liveSignalCount: 1,
      score: 30,
      scoreState: "current",
      scoredOn: "2026-11-23",
      signals: [toMarketSignalItemView(newsSignal(1))],
      signalsTruncated: false,
    });
  });

  it("drops the number of a stale score and keeps its day and the last known signals", () => {
    expect(toMarketSignalSummaryView(live(), staleScore)).toMatchObject({
      score: null,
      scoreState: "stale",
      scoredOn: "2026-11-20",
      signals: [{ signalId: newsSignal(1).signalId }],
    });
  });

  it("has no score for a company never scored", () => {
    expect(toMarketSignalSummaryView(live(), unscoredScore)).toMatchObject({
      score: null,
      scoreState: "unscored",
      scoredOn: null,
    });
  });

  it("hides a current score when the list of signals is cut short", () => {
    expect(
      toMarketSignalSummaryView(
        live({ liveSignalCount: 51, signalsTruncated: true }),
        currentScore,
      ),
    ).toMatchObject({
      liveSignalCount: 51,
      score: null,
      scoreState: "current",
      signalsTruncated: true,
    });
  });

  it("hides a current score that has no signal beside it", () => {
    expect(
      toMarketSignalSummaryView(live({ liveSignalCount: 0, signals: [] }), {
        ...currentScore,
        opennessScore: 0,
      }),
    ).toMatchObject({ liveSignalCount: 0, score: null, signals: [] });
  });
});

describe("the overview", () => {
  it("projects the counts, the companies and the changes, and keeps the order it was given", () => {
    const view = toMarketSignalsOverviewView(overviewOf());

    expect(view).toMatchObject({
      asOf: "2026-11-23",
      companiesTruncated: false,
      dormantCount: 4,
      latestScoredOn: "2026-11-23",
      trackedCount: 3,
    });
    expect(view.companies.map((company) => company.name)).toEqual([
      "Company 1",
      "Company 2",
      "Company 3",
    ]);
    expect(view.companies.map((company) => company.summary.score)).toEqual([
      30,
      null,
      null,
    ]);
    expect(view.changes.map((change) => change.change)).toEqual([
      "gained",
      "lost",
    ]);
    expect(view.changes[1]).toMatchObject({
      companyName: "Company 2",
      reason: "faded",
      signal: { source: { basis: "funding_history", type: "data" } },
    });
  });

  it("is frozen", () => {
    const view = toMarketSignalsOverviewView(overviewOf());

    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.companies)).toBe(true);
    expect(Object.isFrozen(view.companies[0])).toBe(true);
  });
});

describe("one company", () => {
  const now = new Date("2026-11-23T22:30:00.000Z");

  it("carries the summary, the history and the day today in UTC", () => {
    const view = toMarketCompanyView(companyOf(), now);

    expect(view).toMatchObject({
      changes: [{ changeId: changeOf(1).changeId }],
      changesTruncated: false,
      domain: "co1.example.test",
      name: "Company 1",
      summary: { score: 30 },
      todayUtc: "2026-11-23",
      trackingStatus: "tracked",
    });
  });

  it("reads the day in UTC whatever the zone of the server", () => {
    expect(utcDayOf(new Date("2026-11-23T23:59:59.999Z"))).toBe("2026-11-23");
    expect(utcDayOf(new Date("2026-11-24T00:00:00.000Z"))).toBe("2026-11-24");
    expect(utcMomentOf("2026-11-23").toISOString()).toBe(
      "2026-11-23T00:00:00.000Z",
    );
  });

  it("shows a listing nobody decided as no day and nothing pending", () => {
    expect(toMarketCompanyView(companyOf(), now).listing).toEqual({
      listedOn: null,
      lockVersion: "4",
      origin: null,
      publisher: null,
      refreshPending: false,
      setAt: null,
      setByName: null,
      sourceUrl: null,
    });
  });

  it("names the host of a news page as its publisher and keeps the page", () => {
    const view = toMarketCompanyView(
      companyOf({
        listing: {
          listedOn: "2025-03-01",
          lockVersion: BigInt(0),
          origin: "news",
          refreshPending: false,
          setAt: null,
          setByName: null,
          sourceUrl: "https://News.Example.test/path/listing?x=1",
        },
      }),
      now,
    );

    expect(view.listing).toMatchObject({
      listedOn: "2025-03-01",
      origin: "news",
      publisher: "news.example.test",
      refreshPending: false,
      sourceUrl: "https://News.Example.test/path/listing?x=1",
    });
  });

  it.each([true, false])(
    "takes whether a Member's decision waits for an evaluation from the database: %s",
    (pending) => {
      const setAt = new Date("2026-11-23T22:00:00Z");
      const view = toMarketCompanyView(
        companyOf({
          listing: {
            listedOn: "2025-03-01",
            lockVersion: BigInt(9),
            origin: "member",
            refreshPending: pending,
            setAt,
            setByName: "Active Member",
            sourceUrl: null,
          },
          score: {
            opennessScore: 30,
            scoredOn: "2026-11-23",
            state: "current",
          },
        }),
        now,
      );

      expect(view.listing).toEqual({
        listedOn: "2025-03-01",
        lockVersion: "9",
        origin: "member",
        publisher: null,
        refreshPending: pending,
        setAt: setAt.toISOString(),
        setByName: "Active Member",
        sourceUrl: null,
      });
    },
  );

  it("carries a Member with no display name as no name, whatever the score says", () => {
    const view = toMarketCompanyView(
      companyOf({
        listing: {
          listedOn: null,
          lockVersion: BigInt(1),
          origin: "member",
          refreshPending: false,
          setAt: new Date("2026-11-23T10:00:00Z"),
          setByName: null,
          sourceUrl: null,
        },
        score: unscoredScore,
      }),
      now,
    );

    expect(view.listing).toMatchObject({
      refreshPending: false,
      setByName: null,
    });
  });

  it("names no publisher for a page that is not a URL", () => {
    expect(publisherOf("not a url")).toBeNull();
    expect(publisherOf(null)).toBeNull();
    expect(publisherOf("https://news.example.test/a")).toBe(
      "news.example.test",
    );
  });
});

describe("the market of a Role's targets", () => {
  it("reads a matched target with its summary, an untracked one and a dormant one", () => {
    const cells = toTargetMarketCells({
      companies: [
        { market: targetMarketOf(), targetCompanyId: marketIds.target },
        { market: null, targetCompanyId: "untracked" },
        {
          market: targetMarketOf({ trackingStatus: "dormant" }),
          targetCompanyId: "dormant",
        },
      ],
      outcome: "loaded",
    });

    expect(cells(marketIds.target)).toMatchObject({
      marketCompanyId: marketIds.company,
      status: "matched",
      summary: { score: 30 },
    });
    expect(cells("untracked")).toEqual({ status: "untracked" });
    expect(cells("dormant")).toMatchObject({
      marketCompanyId: marketIds.company,
      status: "matched",
    });
  });

  it("is unavailable for a target the read did not name", () => {
    const cells = toTargetMarketCells({ companies: [], outcome: "loaded" });

    expect(cells(marketIds.target)).toEqual({ status: "unavailable" });
  });

  it.each([
    ["no read", null],
    ["a refusal", { outcome: "actor_forbidden" as const }],
    ["a missing Role", { outcome: "role_not_found" as const }],
  ])("is unavailable, never untracked, for %s", (_name, read) => {
    expect(toTargetMarketCells(read)(marketIds.target)).toEqual({
      status: "unavailable",
    });
  });
});

describe("how open a company is for a team", () => {
  it("keeps the score with its reasons in the order the domain gave", () => {
    const view = toMarketTeamOpennessView(opennessOf("sales"));
    if (view?.state !== "current") throw new Error("expected current");
    expect(view).toMatchObject({
      companyScore: 50,
      score: 80,
      scoredOn: "2026-11-23",
    });
    expect(view.reasons.map((reason) => reason.signalId)).toEqual([
      "00000000-0000-4000-8000-000000000301",
      "00000000-0000-4000-8000-000000000303",
      "00000000-0000-4000-8000-000000000302",
    ]);
    expect(view.reasons.map((reason) => reason.scope)).toEqual([
      "company",
      "team",
      "company",
    ]);
    expect(view.reasons[1]).toMatchObject({
      fadesOn: null,
      sentence: {
        template: "team_fell",
        values: { from: 84, months: 6, teamKey: "sales", to: 69 },
      },
      source: null,
      weight: 30,
    });
    expect(view.reasons[0]).toMatchObject({
      source: { publisher: "news.example.test" },
    });
  });

  it("scores company-wide signals alone when the team has none", () => {
    const view = toMarketTeamOpennessView(opennessOf("legal"));
    expect(view).toMatchObject({ score: 50, state: "current" });
  });

  it("keeps only the state and the day of a stale company, and only the state of an unscored one", () => {
    expect(
      toMarketTeamOpennessView(
        opennessOf("sales", {
          marketCompanyId: "00000000-0000-4000-8000-000000000001",
          scoredOn: "2026-11-20",
          state: "stale",
        }),
      ),
    ).toEqual({ scoredOn: "2026-11-20", state: "stale" });
    expect(
      toMarketTeamOpennessView(
        opennessOf("sales", {
          marketCompanyId: "00000000-0000-4000-8000-000000000001",
          state: "unscored",
        }),
      ),
    ).toEqual({ state: "unscored" });
  });

  it("has no view for a company that is not tracked, which a found page cannot be", () => {
    expect(
      toMarketTeamOpennessView(
        opennessOf("sales", {
          marketCompanyId: "00000000-0000-4000-8000-000000000001",
          state: "untracked",
        }),
      ),
    ).toBeNull();
    expect(opennessCompanyOf().state).toBe("current");
  });
});
