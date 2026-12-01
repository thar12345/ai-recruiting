import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type { SetMarketCompanyListedOnCommand } from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import {
  createMarketSignalsReadRepository,
  type MarketSignalsReadQueryExecutor,
} from "../src/market-signals-read-repository.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = {
  auth: uuid(8),
  company: uuid(1),
  member: uuid(7),
  role: uuid(5),
};
const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.member };
const error = () => new Error("database unavailable");
const today = "2026-11-23";

function repository(rows: unknown) {
  const execute = vi
    .fn<MarketSignalsReadQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createMarketSignalsReadRepository(execute, error),
  };
}
const sqlOf = (execute: ReturnType<typeof repository>["execute"]) =>
  (execute.mock.calls[0]?.[0] as readonly string[]).join("");

const newsSignal = (n: number, overrides: Record<string, unknown> = {}) => ({
  functionKey: null,
  kind: "layoffs",
  occurredOn: "2026-11-13",
  origin: "news_research",
  publisher: "news.example.test",
  signalId: uuid(100 + n),
  sourceUrl: `https://news.example.test/story-${n}`,
  strength: "high",
  ...overrides,
});
const dataSignal = (n: number, overrides: Record<string, unknown> = {}) => ({
  functionKey: null,
  kind: "vesting_cohort",
  occurredOn: "2026-10-01",
  origin: "data_rule",
  publisher: null,
  signalId: uuid(100 + n),
  sourceUrl: null,
  strength: "low",
  ...overrides,
});
const teamSignal = (n: number, overrides: Record<string, unknown> = {}) =>
  dataSignal(n, {
    functionKey: "sales",
    kind: "function_shrinking",
    strength: "medium",
    ...overrides,
  });
const current = { opennessScore: 30, scoredOn: today, state: "current" };
const stale = { opennessScore: null, scoredOn: "2026-11-20", state: "stale" };
const unscored = { opennessScore: null, scoredOn: null, state: "unscored" };

const overviewCompany = (
  n: number,
  overrides: Record<string, unknown> = {},
) => ({
  domain: `co${n}.example.test`,
  liveSignalCount: 1,
  marketCompanyId: uuid(n),
  name: `Company ${n}`,
  score: current,
  signals: [newsSignal(n)],
  signalsTruncated: false,
  ...overrides,
});
const change = (n: number, overrides: Record<string, unknown> = {}) => ({
  change: "gained",
  changeId: uuid(300 + n),
  changedOn: today,
  companyName: "Company 1",
  marketCompanyId: uuid(1),
  reason: "recorded",
  signal: newsSignal(1),
  ...overrides,
});
const summary = {
  asOf: today,
  changesTruncated: false,
  companiesTruncated: false,
  dormantCount: 2,
  latestScoredOn: today,
  trackedCount: 2,
};
const overviewRow = {
  changesJson: [change(1)],
  companiesJson: [
    overviewCompany(1),
    overviewCompany(2, {
      liveSignalCount: 2,
      score: stale,
      signals: [newsSignal(2), dataSignal(3)],
    }),
  ],
  outcome: "loaded",
  summaryJson: summary,
};

describe("the market signals overview read", () => {
  it("reads the summary, the companies with their signals and score, and the changes of the day", async () => {
    const { execute, port } = repository([overviewRow]);

    expect(await port.loadMarketSignalsOverview(actor)).toEqual({
      outcome: "loaded",
      overview: {
        asOf: today,
        changes: [change(1)],
        changesTruncated: false,
        companies: [
          overviewCompany(1),
          overviewCompany(2, {
            liveSignalCount: 2,
            score: stale,
            signals: [newsSignal(2), dataSignal(3)],
          }),
        ],
        companiesTruncated: false,
        dormantCount: 2,
        latestScoredOn: today,
        trackedCount: 2,
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(sqlOf(execute)).toContain(
      "from private.load_market_signals_overview(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.member, ids.auth]);
  });

  it("reads the function of a team signal and of a function-head arrival", async () => {
    const arrival = newsSignal(4, {
      functionKey: "engineering",
      kind: "leadership_arrival",
      strength: "medium",
    });
    const { port } = repository([
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            liveSignalCount: 3,
            signals: [newsSignal(1), arrival, teamSignal(2)],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ]);
    const result = await port.loadMarketSignalsOverview(actor);
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(
      result.overview.companies[0]?.signals.map((signal) => [
        signal.kind,
        signal.functionKey,
      ]),
    ).toEqual([
      ["layoffs", null],
      ["leadership_arrival", "engineering"],
      ["function_shrinking", "sales"],
    ]);
  });

  it("reads an overview with nothing in it", async () => {
    const { port } = repository([
      {
        changesJson: [],
        companiesJson: [],
        outcome: "loaded",
        summaryJson: {
          ...summary,
          dormantCount: 0,
          latestScoredOn: null,
          trackedCount: 0,
        },
      },
    ]);

    expect(await port.loadMarketSignalsOverview(actor)).toEqual({
      outcome: "loaded",
      overview: {
        asOf: today,
        changes: [],
        changesTruncated: false,
        companies: [],
        companiesTruncated: false,
        dormantCount: 0,
        latestScoredOn: null,
        trackedCount: 0,
      },
    });
  });

  it("reads a list cut at 200 companies and a day cut at 100 changes", async () => {
    const companies = Array.from({ length: 200 }, (_, index) =>
      overviewCompany(1000 + index, { score: unscored }),
    );
    const changes = Array.from({ length: 100 }, (_, index) =>
      change(index + 1),
    );
    const { port } = repository([
      {
        changesJson: changes,
        companiesJson: companies,
        outcome: "loaded",
        summaryJson: {
          ...summary,
          changesTruncated: true,
          companiesTruncated: true,
          trackedCount: 201,
        },
      },
    ]);

    const result = await port.loadMarketSignalsOverview(actor);
    expect(result).toMatchObject({
      outcome: "loaded",
      overview: { changesTruncated: true, companiesTruncated: true },
    });
    expect(
      result.outcome === "loaded" && result.overview.companies.length,
    ).toBe(200);
  });

  it("reads a publisher of 253 code points and refuses one of 254, as the database counts them", async () => {
    const long = (length: number) =>
      newsSignal(1, { publisher: "\u{1d49c}".repeat(length) });
    const asRow = (length: number) => ({
      ...overviewRow,
      companiesJson: [overviewCompany(1, { signals: [long(length)] })],
      summaryJson: { ...summary, trackedCount: 1 },
    });

    expect(
      await repository([asRow(253)]).port.loadMarketSignalsOverview(actor),
    ).toMatchObject({ outcome: "loaded" });
    await expect(
      repository([asRow(254)]).port.loadMarketSignalsOverview(actor),
    ).rejects.toThrow("database unavailable");
  });

  it("answers a refusal with nothing", async () => {
    const { port } = repository([
      {
        changesJson: null,
        companiesJson: null,
        outcome: "actor_forbidden",
        summaryJson: null,
      },
    ]);

    expect(await port.loadMarketSignalsOverview(actor)).toEqual({
      outcome: "actor_forbidden",
    });
  });

  const tooMany = Array.from({ length: 51 }, (_, index) =>
    newsSignal(index + 10, { occurredOn: "2026-11-01" }),
  );
  it.each([
    ["an unknown outcome", { ...overviewRow, outcome: "empty" }],
    [
      "a refusal that carries a summary",
      {
        changesJson: null,
        companiesJson: null,
        outcome: "actor_forbidden",
        summaryJson: summary,
      },
    ],
    [
      "a summary with an extra key",
      { ...overviewRow, summaryJson: { ...summary, extra: 1 } },
    ],
    [
      "a summary day that is not a real day",
      { ...overviewRow, summaryJson: { ...summary, asOf: "2026-02-30" } },
    ],
    [
      "a tracked count that disagrees with the list",
      { ...overviewRow, summaryJson: { ...summary, trackedCount: 3 } },
    ],
    [
      "a list flagged cut that is not at its cap",
      { ...overviewRow, summaryJson: { ...summary, companiesTruncated: true } },
    ],
    [
      "a change list flagged cut that is under its cap",
      { ...overviewRow, summaryJson: { ...summary, changesTruncated: true } },
    ],
    [
      "a company with an extra key",
      {
        ...overviewRow,
        companiesJson: [
          { ...overviewCompany(1), evidence: {} },
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a signal with an extra key",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { signals: [{ ...newsSignal(1), detail: "x" }] }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a signal of an unknown kind",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { signals: [newsSignal(1, { kind: "other" })] }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a data rule kind with the news origin",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [newsSignal(1, { kind: "stalled_funding" })],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a news signal without a page",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [newsSignal(1, { sourceUrl: null })],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a news signal with a page that is not https",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [
              newsSignal(1, { sourceUrl: "http://news.example.test/story" }),
            ],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a news signal with a page over 2,048 characters",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [
              newsSignal(1, { sourceUrl: `https://${"a".repeat(2_041)}` }),
            ],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a news signal without a publisher",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { signals: [newsSignal(1, { publisher: null })] }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a data rule signal with a page",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [
              dataSignal(1, { sourceUrl: "https://news.example.test/x" }),
            ],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a data rule signal with a publisher",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [dataSignal(1, { publisher: "news.example.test" })],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a current score with no number",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { score: { ...current, opennessScore: null } }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a current score with no day",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { score: { ...current, scoredOn: null } }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a stale score with a number",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1),
          overviewCompany(2, { score: { ...stale, opennessScore: 20 } }),
        ],
      },
    ],
    [
      "a stale score with no day",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1),
          overviewCompany(2, { score: { ...stale, scoredOn: null } }),
        ],
      },
    ],
    [
      "an unscored company with a day",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1),
          overviewCompany(2, { score: { ...unscored, scoredOn: today } }),
        ],
      },
    ],
    [
      "a score above the bound",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { score: { ...current, opennessScore: 10_001 } }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a negative score",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { score: { ...current, opennessScore: -1 } }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a list flagged cut with a true count that equals its length",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { signalsTruncated: true }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a list with more signals than the true count",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { liveSignalCount: 0 }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a list cut short without saying so",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            liveSignalCount: 51,
            signals: tooMany.slice(0, 50),
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "more than 50 signals of one company",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, { liveSignalCount: 51, signals: tooMany }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "signals that are not strongest first",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            liveSignalCount: 2,
            signals: [
              dataSignal(1, { occurredOn: "2026-11-01" }),
              newsSignal(2),
            ],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "signals of one strength that are not newest first",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            liveSignalCount: 2,
            signals: [
              newsSignal(1, { occurredOn: "2026-11-01" }),
              newsSignal(2, { occurredOn: "2026-11-05" }),
            ],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a function on a kind that is company-wide",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [newsSignal(1, { functionKey: "sales" })],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a team signal with no function",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [teamSignal(1, { functionKey: null })],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a function that is not one of the twelve",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [teamSignal(1, { functionKey: "other" })],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "a signal with no function key at all",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            signals: [
              Object.fromEntries(
                Object.entries(newsSignal(1)).filter(
                  ([key]) => key !== "functionKey",
                ),
              ),
            ],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "the same signal twice",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1, {
            liveSignalCount: 2,
            signals: [newsSignal(1), newsSignal(1)],
          }),
          overviewCompany(2, { score: stale }),
        ],
      },
    ],
    [
      "the same company twice",
      {
        ...overviewRow,
        companiesJson: [overviewCompany(1), overviewCompany(1)],
      },
    ],
    [
      "a current score after a stale one",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(2, { score: stale }),
          overviewCompany(1),
        ],
      },
    ],
    [
      "current scores that rise",
      {
        ...overviewRow,
        companiesJson: [
          overviewCompany(1),
          overviewCompany(2, { score: { ...current, opennessScore: 50 } }),
        ],
      },
    ],
    [
      "a change of another day",
      { ...overviewRow, changesJson: [change(1, { changedOn: "2026-11-22" })] },
    ],
    [
      "a gain for a reason that only loses",
      { ...overviewRow, changesJson: [change(1, { reason: "faded" })] },
    ],
    [
      "a loss for a reason that only gains",
      {
        ...overviewRow,
        changesJson: [change(1, { change: "lost", reason: "recorded" })],
      },
    ],
    [
      "a change with an extra key",
      { ...overviewRow, changesJson: [{ ...change(1), why: "x" }] },
    ],
    [
      "the same change twice",
      { ...overviewRow, changesJson: [change(1), change(1)] },
    ],
    ["no row", []],
    ["two rows", [overviewRow, overviewRow]],
  ])("refuses %s", async (_name, rows) => {
    const { port } = repository(Array.isArray(rows) ? rows : [rows]);

    await expect(port.loadMarketSignalsOverview(actor)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("sends nothing for an identifier that is not a uuid, and normalizes one that is", async () => {
    const bad = repository([overviewRow]);
    await expect(
      bad.port.loadMarketSignalsOverview({
        actorAuthUserId: ids.auth,
        actorMemberId: "nope",
      }),
    ).rejects.toThrow("database unavailable");
    expect(bad.execute).not.toHaveBeenCalled();

    const upper = repository([overviewRow]);
    await upper.port.loadMarketSignalsOverview({
      actorAuthUserId: ids.auth.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
    });
    expect(upper.execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.auth,
    ]);
  });

  it("turns a failing query into the runtime error without echoing it", async () => {
    const execute = vi
      .fn<MarketSignalsReadQueryExecutor>()
      .mockRejectedValue(new Error("secret company name"));

    await expect(
      createMarketSignalsReadRepository(
        execute,
        error,
      ).loadMarketSignalsOverview(actor),
    ).rejects.toThrow("database unavailable");
  });
});

const listing = {
  listedOn: null,
  listedOnOrigin: null,
  listedOnRefreshPending: false,
  listedOnSetAt: null,
  listedOnSetByName: null,
  listedOnSourceUrl: null,
};
const companyJson = (overrides: Record<string, unknown> = {}) => ({
  changesTruncated: false,
  domain: "co1.example.test",
  liveSignalCount: 1,
  lockVersion: 4,
  marketCompanyId: ids.company,
  name: "Company 1",
  score: current,
  signalsTruncated: false,
  trackingStatus: "tracked",
  ...listing,
  ...overrides,
});
const detailRow = (
  company: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) => ({
  changesJson: [change(1)],
  companyJson: companyJson(company),
  outcome: "loaded",
  signalsJson: [newsSignal(1)],
  ...extra,
});

describe("the market company read", () => {
  it("reads the company, its signals, its history and a listing nobody decided", async () => {
    const { execute, port } = repository([detailRow()]);

    expect(await port.loadMarketCompanySignals(actor, ids.company)).toEqual({
      company: {
        changes: [change(1)],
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
        marketCompanyId: ids.company,
        name: "Company 1",
        score: current,
        signals: [newsSignal(1)],
        signalsTruncated: false,
        trackingStatus: "tracked",
      },
      outcome: "loaded",
    });
    expect(sqlOf(execute)).toContain(
      "from private.load_market_company_signals(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.auth,
      ids.company,
    ]);
  });

  it("reads a listing a news source reported, with its page", async () => {
    const { port } = repository([
      detailRow({
        listedOn: "2025-03-01",
        listedOnOrigin: "news",
        listedOnSourceUrl: "https://news.example.test/listing",
      }),
    ]);

    expect(
      await port.loadMarketCompanySignals(actor, ids.company),
    ).toMatchObject({
      company: {
        listing: {
          listedOn: "2025-03-01",
          origin: "news",
          refreshPending: false,
          setAt: null,
          setByName: null,
          sourceUrl: "https://news.example.test/listing",
        },
      },
    });
  });

  it("reads a listing a Member set, and one a Member cleared, with who and when", async () => {
    const set = {
      listedOn: "2025-04-01",
      listedOnOrigin: "member",
      listedOnSetAt: "2026-11-23T22:57:01.123456+00:00",
      listedOnSetByName: "Active Member",
    };
    expect(
      await repository([detailRow(set)]).port.loadMarketCompanySignals(
        actor,
        ids.company,
      ),
    ).toMatchObject({
      company: {
        listing: {
          listedOn: "2025-04-01",
          origin: "member",
          refreshPending: false,
          setAt: new Date("2026-11-23T22:57:01.123Z"),
          setByName: "Active Member",
          sourceUrl: null,
        },
      },
    });
    expect(
      await repository([
        detailRow({ ...set, listedOn: null }),
      ]).port.loadMarketCompanySignals(actor, ids.company),
    ).toMatchObject({
      company: { listing: { listedOn: null, origin: "member" } },
    });
  });

  it("reads a Member's listing with no name, when that Member has no display name", async () => {
    expect(
      await repository([
        detailRow({
          listedOn: "2025-04-01",
          listedOnOrigin: "member",
          listedOnSetAt: "2026-11-23T22:57:01+00:00",
          listedOnSetByName: null,
        }),
      ]).port.loadMarketCompanySignals(actor, ids.company),
    ).toMatchObject({
      company: {
        listing: {
          origin: "member",
          setAt: new Date("2026-11-23T22:57:01.000Z"),
          setByName: null,
        },
      },
    });
  });

  it("reads whether a Member's edit waits for an evaluation", async () => {
    const edit = {
      listedOn: "2025-04-01",
      listedOnOrigin: "member",
      listedOnSetAt: "2026-11-23T22:57:01+00:00",
      listedOnSetByName: "Active Member",
    };
    for (const pending of [true, false]) {
      expect(
        await repository([
          detailRow({ ...edit, listedOnRefreshPending: pending }),
        ]).port.loadMarketCompanySignals(actor, ids.company),
      ).toMatchObject({ company: { listing: { refreshPending: pending } } });
    }
  });

  it("reads a dormant company", async () => {
    const { port } = repository([detailRow({ trackingStatus: "dormant" })]);

    expect(
      await port.loadMarketCompanySignals(actor, ids.company),
    ).toMatchObject({
      company: { trackingStatus: "dormant" },
    });
  });

  it("answers a refusal and a missing company with nothing", async () => {
    for (const outcome of ["actor_forbidden", "not_found"] as const) {
      const { port } = repository([
        { changesJson: null, companyJson: null, outcome, signalsJson: null },
      ]);
      expect(await port.loadMarketCompanySignals(actor, ids.company)).toEqual({
        outcome,
      });
    }
  });

  it.each([
    [
      "a refusal that carries a company",
      {
        changesJson: null,
        companyJson: companyJson(),
        outcome: "not_found",
        signalsJson: null,
      },
    ],
    ["an unknown outcome", detailRow({}, { outcome: "empty" })],
    ["a company with an extra key", detailRow({ extra: 1 })],
    [
      "a company without its lock version",
      detailRow({ lockVersion: undefined }),
    ],
    ["a negative lock version", detailRow({ lockVersion: -1 })],
    ["an unknown tracking status", detailRow({ trackingStatus: "paused" })],
    [
      "a company that is another than the one asked for",
      detailRow({ marketCompanyId: uuid(9) }),
    ],
    ["a listing day without an origin", detailRow({ listedOn: "2025-04-01" })],
    [
      "a page without an origin",
      detailRow({ listedOnSourceUrl: "https://news.example.test/x" }),
    ],
    [
      "a news origin without a day",
      detailRow({
        listedOnOrigin: "news",
        listedOnSourceUrl: "https://news.example.test/x",
      }),
    ],
    [
      "a news origin without a page",
      detailRow({ listedOn: "2025-04-01", listedOnOrigin: "news" }),
    ],
    [
      "a news origin with a page that is not https",
      detailRow({
        listedOn: "2025-04-01",
        listedOnOrigin: "news",
        listedOnSourceUrl: "http://news.example.test/x",
      }),
    ],
    [
      "a news origin with a Member",
      detailRow({
        listedOn: "2025-04-01",
        listedOnOrigin: "news",
        listedOnSetByName: "Active Member",
        listedOnSourceUrl: "https://news.example.test/x",
      }),
    ],
    [
      "a company without the refresh flag",
      detailRow({ listedOnRefreshPending: undefined }),
    ],
    [
      "a refresh flag that is not a boolean",
      detailRow({ listedOnRefreshPending: "true" }),
    ],
    [
      "a refresh flag with no Member decision",
      detailRow({ listedOnRefreshPending: true }),
    ],
    [
      "a refresh flag on a news day",
      detailRow({
        listedOn: "2025-04-01",
        listedOnOrigin: "news",
        listedOnRefreshPending: true,
        listedOnSourceUrl: "https://news.example.test/x",
      }),
    ],
    [
      "a Member origin with a blank name",
      detailRow({
        listedOn: "2025-04-01",
        listedOnOrigin: "member",
        listedOnSetAt: "2026-11-23T22:57:01+00:00",
        listedOnSetByName: "",
      }),
    ],
    [
      "a Member origin without when",
      detailRow({
        listedOn: "2025-04-01",
        listedOnOrigin: "member",
        listedOnSetByName: "Active Member",
      }),
    ],
    [
      "a Member origin with a page",
      detailRow({
        listedOn: "2025-04-01",
        listedOnOrigin: "member",
        listedOnSetAt: "2026-11-23T22:57:01+00:00",
        listedOnSetByName: "Active Member",
        listedOnSourceUrl: "https://news.example.test/x",
      }),
    ],
    [
      "a listing day that is not a real day",
      detailRow({
        listedOn: "2025-02-30",
        listedOnOrigin: "member",
        listedOnSetAt: "2026-11-23T22:57:01+00:00",
        listedOnSetByName: "Active Member",
      }),
    ],
    [
      "an unknown origin",
      detailRow({ listedOn: "2025-04-01", listedOnOrigin: "ai" }),
    ],
    ["more signals than the true count", detailRow({ liveSignalCount: 0 })],
    ["a list cut without saying so", detailRow({ liveSignalCount: 3 })],
    [
      "a change of another company",
      detailRow({}, { changesJson: [change(1, { marketCompanyId: uuid(9) })] }),
    ],
    [
      "a change that names another company",
      detailRow({}, { changesJson: [change(1, { companyName: "Other" })] }),
    ],
    [
      "a history flagged cut that is under its cap",
      detailRow({ changesTruncated: true }),
    ],
    [
      "a history of 101 changes",
      detailRow(
        {},
        {
          changesJson: Array.from({ length: 101 }, (_, index) =>
            change(index + 1),
          ),
        },
      ),
    ],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(
      port.loadMarketCompanySignals(actor, ids.company),
    ).rejects.toThrow("database unavailable");
  });

  it("sends nothing for an id that is not a uuid", async () => {
    const { execute, port } = repository([detailRow()]);

    await expect(port.loadMarketCompanySignals(actor, "nope")).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("normalizes an upper case company id", async () => {
    const { execute, port } = repository([detailRow()]);

    await port.loadMarketCompanySignals(actor, ids.company.toUpperCase());
    expect(execute.mock.calls[0]?.[3]).toBe(ids.company);
  });
});

const target = (n: number) => uuid(2000 + n);
const targetMarket = (overrides: Record<string, unknown> = {}) => ({
  liveSignalCount: 1,
  marketCompanyId: ids.company,
  score: current,
  signals: [newsSignal(1)],
  signalsTruncated: false,
  trackingStatus: "tracked",
  ...overrides,
});
const targetRow = (companies: unknown) => ({
  companiesJson: companies,
  outcome: "loaded",
});

describe("the market read of a Role's targets", () => {
  const ask = (
    port: ReturnType<typeof repository>["port"],
    targets: readonly string[],
  ) => port.loadAutonomousSourcingTargetMarketSignals(actor, ids.role, targets);

  it("reads each target's market in the order asked and keeps a missing one as null", async () => {
    const { execute, port } = repository([
      targetRow([
        { market: targetMarket(), targetCompanyId: target(3) },
        { market: null, targetCompanyId: target(1) },
      ]),
    ]);

    expect(await ask(port, [target(3), target(2), target(1)])).toEqual({
      companies: [
        { market: targetMarket(), targetCompanyId: target(3) },
        { market: null, targetCompanyId: target(1) },
      ],
      outcome: "loaded",
    });
    expect(sqlOf(execute)).toContain(
      "from private.load_autonomous_sourcing_target_market_signals(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.auth,
      ids.role,
      [target(3), target(2), target(1)],
    ]);
  });

  it("asks nothing for an empty list and answers it", async () => {
    const { execute, port } = repository([targetRow([])]);

    expect(await ask(port, [])).toEqual({ companies: [], outcome: "loaded" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends the ids in lower case", async () => {
    const { execute, port } = repository([targetRow([])]);

    await ask(port, [target(1).toUpperCase()]);
    expect(execute.mock.calls[0]?.[4]).toEqual([target(1)]);
  });

  it("sends nothing for 201 ids, a repeated id, an id that is not a uuid or a Role that is not one", async () => {
    const many = Array.from({ length: 201 }, (_, index) => target(index + 1));
    for (const targets of [many, [target(1), target(1)], [target(1), "nope"]]) {
      const { execute, port } = repository([targetRow([])]);
      await expect(ask(port, targets)).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
    const { execute, port } = repository([targetRow([])]);
    await expect(
      port.loadAutonomousSourcingTargetMarketSignals(actor, "nope", [
        target(1),
      ]),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("answers a refusal with nothing", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = repository([{ companiesJson: null, outcome }]);
      expect(await ask(port, [target(1)])).toEqual({ outcome });
    }
  });

  it.each([
    [
      "an invalid_request answer",
      { companiesJson: null, outcome: "invalid_request" },
    ],
    [
      "a refusal with companies",
      { companiesJson: [], outcome: "role_not_found" },
    ],
    ["an unknown outcome", { companiesJson: [], outcome: "empty" }],
    [
      "a target that was not asked for",
      targetRow([{ market: null, targetCompanyId: target(9) }]),
    ],
    [
      "a target twice",
      targetRow([
        { market: null, targetCompanyId: target(1) },
        { market: null, targetCompanyId: target(1) },
      ]),
    ],
    [
      "targets out of the order asked",
      targetRow([
        { market: null, targetCompanyId: target(2) },
        { market: null, targetCompanyId: target(1) },
      ]),
    ],
    [
      "more targets than asked",
      targetRow([
        { market: null, targetCompanyId: target(1) },
        { market: null, targetCompanyId: target(2) },
        { market: null, targetCompanyId: target(3) },
      ]),
    ],
    [
      "a target with an extra key",
      targetRow([{ market: null, targetCompanyId: target(1), extra: 1 }]),
    ],
    [
      "a market with an extra key",
      targetRow([
        { market: targetMarket({ extra: 1 }), targetCompanyId: target(1) },
      ]),
    ],
    [
      "a market with an unknown tracking status",
      targetRow([
        {
          market: targetMarket({ trackingStatus: "paused" }),
          targetCompanyId: target(1),
        },
      ]),
    ],
    [
      "a market whose score is a number while stale",
      targetRow([
        {
          market: targetMarket({ score: { ...stale, opennessScore: 5 } }),
          targetCompanyId: target(1),
        },
      ]),
    ],
    [
      "a market with a cut list that does not say so",
      targetRow([
        {
          market: targetMarket({ liveSignalCount: 5 }),
          targetCompanyId: target(1),
        },
      ]),
    ],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(ask(port, [target(1), target(2)])).rejects.toThrow(
      "database unavailable",
    );
  });
});

const setCommand: SetMarketCompanyListedOnCommand = {
  ...actor,
  correlationId: uuid(12),
  expectedLockVersion: BigInt(4),
  idempotencyKey: uuid(11),
  listedOn: "2026-10-01",
  marketCompanyId: ids.company,
};
const setRow = (overrides: Record<string, unknown> = {}) => ({
  listedOn: "2026-10-01",
  listedOnOrigin: "member",
  lockVersion: 5,
  outcome: "set",
  wasReplayed: false,
  ...overrides,
});
const bare = (outcome: string) => ({
  listedOn: null,
  listedOnOrigin: null,
  lockVersion: null,
  outcome,
  wasReplayed: false,
});

describe("the listing day write", () => {
  it("sends the whole command to the door and reads what it set", async () => {
    const { execute, port } = repository([setRow()]);

    expect(await port.setMarketCompanyListedOn(setCommand)).toEqual({
      listedOn: "2026-10-01",
      listedOnOrigin: "member",
      lockVersion: BigInt(5),
      outcome: "set",
      wasReplayed: false,
    });
    expect(sqlOf(execute)).toContain(
      "from private.set_market_company_listed_on(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.auth,
      ids.company,
      "2026-10-01",
      BigInt(4),
      uuid(11),
      uuid(12),
    ]);
  });

  it("reads a clear, an unchanged request and a replay of each", async () => {
    const clear = { ...setCommand, listedOn: null };
    expect(
      await repository([
        setRow({ listedOn: null, outcome: "cleared" }),
      ]).port.setMarketCompanyListedOn(clear),
    ).toMatchObject({
      listedOn: null,
      lockVersion: BigInt(5),
      outcome: "cleared",
    });
    expect(
      await repository([
        setRow({ lockVersion: 4, outcome: "unchanged" }),
      ]).port.setMarketCompanyListedOn(setCommand),
    ).toMatchObject({ lockVersion: BigInt(4), outcome: "unchanged" });
    expect(
      await repository([
        setRow({ wasReplayed: true }),
      ]).port.setMarketCompanyListedOn(setCommand),
    ).toMatchObject({ outcome: "set", wasReplayed: true });
    expect(
      await repository([
        setRow({ lockVersion: 4, outcome: "unchanged", wasReplayed: true }),
      ]).port.setMarketCompanyListedOn(setCommand),
    ).toMatchObject({ outcome: "unchanged", wasReplayed: true });
  });

  it("reads a conflict with what the company holds now", async () => {
    expect(
      await repository([
        setRow({
          listedOn: "2025-04-01",
          listedOnOrigin: "news",
          lockVersion: 9,
          outcome: "conflict",
        }),
      ]).port.setMarketCompanyListedOn(setCommand),
    ).toEqual({
      listedOn: "2025-04-01",
      listedOnOrigin: "news",
      lockVersion: BigInt(9),
      outcome: "conflict",
      wasReplayed: false,
    });
    expect(
      await repository([
        setRow({
          listedOn: null,
          listedOnOrigin: null,
          lockVersion: 4,
          outcome: "idempotency_conflict",
        }),
      ]).port.setMarketCompanyListedOn(setCommand),
    ).toMatchObject({
      listedOnOrigin: null,
      lockVersion: BigInt(4),
      outcome: "idempotency_conflict",
    });
  });

  it("reads each refusal decided before the company was read", async () => {
    for (const outcome of ["actor_forbidden", "invalid_request", "not_found"]) {
      expect(
        await repository([bare(outcome)]).port.setMarketCompanyListedOn(
          setCommand,
        ),
      ).toEqual({ outcome, wasReplayed: false });
    }
  });

  it.each([
    ["an unknown outcome", setRow({ outcome: "done" })],
    ["a set that is not the Member origin", setRow({ listedOnOrigin: "news" })],
    ["a set with no origin", setRow({ listedOnOrigin: null })],
    ["a set of another day", setRow({ listedOn: "2026-10-02" })],
    ["a set with no day", setRow({ listedOn: null })],
    ["a clear that holds a day", setRow({ outcome: "cleared" })],
    ["a set that did not raise the lock version", setRow({ lockVersion: 4 })],
    ["a set that raised it twice", setRow({ lockVersion: 6 })],
    [
      "an unchanged answer that raised the lock version",
      setRow({ lockVersion: 5, outcome: "unchanged" }),
    ],
    ["a day that is not a real day", setRow({ listedOn: "2026-02-30" })],
    ["a negative lock version", setRow({ lockVersion: -1 })],
    [
      "a conflict that holds the lock version asked for",
      setRow({
        listedOn: null,
        listedOnOrigin: null,
        lockVersion: 4,
        outcome: "conflict",
      }),
    ],
    [
      "a conflict that is a replay",
      setRow({ lockVersion: 9, outcome: "conflict", wasReplayed: true }),
    ],
    [
      "a conflict with a day and no origin",
      setRow({ listedOnOrigin: null, lockVersion: 9, outcome: "conflict" }),
    ],
    [
      "a conflict with a news origin and no day",
      setRow({
        listedOn: null,
        listedOnOrigin: "news",
        lockVersion: 9,
        outcome: "conflict",
      }),
    ],
    [
      "a conflict with an unknown origin",
      setRow({ listedOnOrigin: "ai", lockVersion: 9, outcome: "conflict" }),
    ],
    [
      "a refusal that carries a day",
      { ...bare("not_found"), listedOn: "2026-10-01" },
    ],
    [
      "a refusal that carries a lock version",
      { ...bare("not_found"), lockVersion: 4 },
    ],
    ["a refusal that is a replay", { ...bare("not_found"), wasReplayed: true }],
    ["a row with an extra key", { ...setRow(), extra: 1 }],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.setMarketCompanyListedOn(setCommand)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    ["a day that is not a real day", { listedOn: "2026-02-30" }],
    ["a day in another format", { listedOn: "10/01/2026" }],
    ["a lock version below zero", { expectedLockVersion: BigInt(-1) }],
    [
      "a lock version past 64 bits",
      { expectedLockVersion: BigInt("9223372036854775808") },
    ],
    ["a lock version that is a number", { expectedLockVersion: 4 }],
    ["a company that is not a uuid", { marketCompanyId: "nope" }],
    ["a key that is not a uuid", { idempotencyKey: "nope" }],
    ["a correlation id that is not a uuid", { correlationId: "nope" }],
    ["a member id that is not a uuid", { actorMemberId: "nope" }],
  ])("sends nothing for %s", async (_name, overrides) => {
    const { execute, port } = repository([setRow()]);

    await expect(
      port.setMarketCompanyListedOn({
        ...setCommand,
        ...overrides,
      } as SetMarketCompanyListedOnCommand),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends a null day to clear and identifiers in lower case", async () => {
    const { execute, port } = repository([
      setRow({ listedOn: null, outcome: "cleared" }),
    ]);

    await port.setMarketCompanyListedOn({
      ...setCommand,
      idempotencyKey: uuid(11).toUpperCase(),
      listedOn: null,
    });
    expect(execute.mock.calls[0]?.slice(4, 6)).toEqual([null, BigInt(4)]);
    expect(execute.mock.calls[0]?.[6]).toBe(uuid(11));
  });
});

describe("the market signals runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";

  it("keeps the four doors to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadMarketSignalsOverview(actor),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadMarketCompanySignals(actor, ids.company),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadAutonomousSourcingTargetMarketSignals(actor, ids.role, [
          target(1),
        ]),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.setMarketCompanyListedOn(setCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("is unavailable on a closed handle", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();

    await expect(web.loadMarketSignalsOverview(actor)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(
      web.loadMarketCompanySignals(actor, ids.company),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.loadAutonomousSourcingTargetMarketSignals(actor, ids.role, [
        target(1),
      ]),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.setMarketCompanyListedOn(setCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
