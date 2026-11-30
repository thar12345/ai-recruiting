import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import { companyAsOfPairMaximum } from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createMarketCompanyAsOfRepository,
  type MarketCompanyAsOfQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  a: "11111111-1111-4111-8111-111111111111",
  b: "22222222-2222-4222-8222-222222222222",
  c: "33333333-3333-4333-8333-333333333333",
};

function repository(rows: unknown) {
  const execute = vi
    .fn<MarketCompanyAsOfQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createMarketCompanyAsOfRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

const command = {
  pairs: [
    { marketCompanyId: ids.a, on: "2024-01-11", functionKey: null },
    { marketCompanyId: ids.a, on: "2024-02-01", functionKey: "sales" },
    { marketCompanyId: ids.b, on: "2024-01-11", functionKey: null },
  ],
} as const;

const settingsJson = {
  policyVersion: 3,
  headcountToleranceMonths: 3,
  earlyJoinerHeadcountUnder: 50,
  earlyJoinerBeforeStageRank: 5,
};

const company = (
  marketCompanyId: string,
  overrides: Record<string, unknown> = {},
) => ({
  marketCompanyId,
  trackingStatus: "tracked",
  listedOn: null,
  fundingStoredOn: null,
  rounds: [],
  headcountPoints: [],
  functionMonths: [],
  ...overrides,
});

const row = (
  companiesJson: unknown,
  overrides: Record<string, unknown> = {},
) => [
  {
    outcome: "loaded",
    settingsJson,
    companiesJson,
    ...overrides,
  },
];

const full = [
  company(ids.a, {
    listedOn: "2021-06-15",
    fundingStoredOn: "2024-03-05",
    rounds: [
      { announcedOn: "2023-05-01", roundType: "seed", amountUsd: 200 },
      { announcedOn: "2023-09-01", roundType: "grant", amountUsd: null },
    ],
    headcountPoints: [
      { provider: "crust", observedOn: "2024-01-08", headcount: 110 },
      { provider: "crust", observedOn: "2024-01-15", headcount: 120 },
      { provider: "exa", observedOn: "2024-01-12", headcount: 202 },
    ],
    functionMonths: [
      {
        functionKey: "sales",
        periodMonth: "2024-01-01",
        observedOn: "2024-01-25",
        headcount: 8,
        labelCount: 2,
      },
    ],
  }),
  company(ids.b, { trackingStatus: "dormant" }),
];

describe("loading the stored history of companies as of days", () => {
  it("calls the door with the ids, days and teams read by position, every operand cast", async () => {
    const { execute, port } = repository(row(full));
    await port.loadMarketCompanyAsOfHistories(command);
    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain("from private.load_market_company_as_of(");
    expect(text).toContain("?::pg_catalog.uuid[]");
    expect(text).toContain("?::pg_catalog.date[]");
    expect(text).toContain("?::pg_catalog.text[]");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      [ids.a, ids.a, ids.b],
      ["2024-01-11", "2024-02-01", "2024-01-11"],
      [null, "sales", null],
    ]);
  });

  it("sends ids in lowercase", async () => {
    const { execute, port } = repository(row(full));
    await port.loadMarketCompanyAsOfHistories({
      pairs: command.pairs.map((pair) => ({
        ...pair,
        marketCompanyId: pair.marketCompanyId.toUpperCase(),
      })),
    });
    expect(execute.mock.calls[0]![1]).toEqual([ids.a, ids.a, ids.b]);
  });

  it("reads the settings and every company with its figures", async () => {
    const { port } = repository(row(full));
    const result = await port.loadMarketCompanyAsOfHistories(command);
    expect(result).toEqual({
      outcome: "loaded",
      policyVersion: 3,
      settings: {
        headcountToleranceMonths: 3,
        earlyJoinerHeadcountUnder: 50,
        earlyJoinerBeforeStageRank: 5,
      },
      histories: [
        {
          marketCompanyId: ids.a,
          trackingStatus: "tracked",
          listedOn: "2021-06-15",
          fundingStoredOn: "2024-03-05",
          rounds: [
            { announcedOn: "2023-05-01", roundType: "seed", amountUsd: 200 },
            { announcedOn: "2023-09-01", roundType: "grant", amountUsd: null },
          ],
          headcountPoints: [
            { provider: "crust", observedOn: "2024-01-08", headcount: 110 },
            { provider: "crust", observedOn: "2024-01-15", headcount: 120 },
            { provider: "exa", observedOn: "2024-01-12", headcount: 202 },
          ],
          functionMonths: [
            {
              functionKey: "sales",
              periodMonth: "2024-01-01",
              observedOn: "2024-01-25",
              headcount: 8,
              labelCount: 2,
            },
          ],
        },
        {
          marketCompanyId: ids.b,
          trackingStatus: "dormant",
          listedOn: null,
          fundingStoredOn: null,
          rounds: [],
          headcountPoints: [],
          functionMonths: [],
        },
      ],
    });
  });

  it("reads an untracked company with nothing", async () => {
    const { port } = repository(
      row([
        company(ids.a, { trackingStatus: "untracked" }),
        company(ids.b, { trackingStatus: "untracked" }),
      ]),
    );
    const result = await port.loadMarketCompanyAsOfHistories(command);
    expect(result.outcome === "loaded" && result.histories).toHaveLength(2);
  });

  it("reads rounds a table can hold on a fetch that stored no funding, with no funding day", async () => {
    const { port } = repository(
      row([
        company(ids.a, {
          rounds: [
            { announcedOn: "2023-05-01", roundType: "seed", amountUsd: 1 },
          ],
        }),
        full[1],
      ]),
    );
    const result = await port.loadMarketCompanyAsOfHistories(command);
    expect(result.outcome === "loaded" && result.histories[0]).toMatchObject({
      fundingStoredOn: null,
      rounds: [{ announcedOn: "2023-05-01", roundType: "seed", amountUsd: 1 }],
    });
  });

  it("reads an invalid_request, which carries no settings and no companies", async () => {
    const { port } = repository([
      { outcome: "invalid_request", settingsJson: null, companiesJson: null },
    ]);
    await expect(port.loadMarketCompanyAsOfHistories(command)).resolves.toEqual(
      { outcome: "invalid_request" },
    );
  });

  describe("refuses a result the door could not have produced", () => {
    const refusals: readonly [string, unknown][] = [
      ["no row", []],
      ["two rows", [...row(full), ...row(full)]],
      ["an extra key on the row", row(full, { extra: 1 })],
      ["an unknown outcome", row(full, { outcome: "maybe" })],
      [
        "an invalid_request that carries companies",
        [{ outcome: "invalid_request", settingsJson: null, companiesJson: [] }],
      ],
      [
        "an invalid_request that carries settings",
        [{ outcome: "invalid_request", settingsJson, companiesJson: null }],
      ],
      [
        "an extra key in the settings",
        row(full, { settingsJson: { ...settingsJson, extra: 1 } }),
      ],
      [
        "a settings value outside its limits",
        row(full, {
          settingsJson: { ...settingsJson, headcountToleranceMonths: 13 },
        }),
      ],
      [
        "a policy version of zero",
        row(full, { settingsJson: { ...settingsJson, policyVersion: 0 } }),
      ],
      ["a missing company", row([full[0]])],
      ["a company that was not asked about", row([...full, company(ids.c)])],
      ["a company twice", row([full[0], full[0]])],
      ["an extra key on a company", row([{ ...full[0], extra: 1 }, full[1]])],
      [
        "an unknown tracking status",
        row([company(ids.a, { trackingStatus: "paused" }), full[1]]),
      ],
      [
        "an untracked company with points",
        row([
          company(ids.a, {
            trackingStatus: "untracked",
            headcountPoints: [
              { provider: "crust", observedOn: "2024-01-08", headcount: 1 },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "an untracked company with a listing",
        row([
          company(ids.a, {
            trackingStatus: "untracked",
            listedOn: "2020-01-01",
          }),
          full[1],
        ]),
      ],
      [
        "a round with a bad type",
        row([
          company(ids.a, {
            fundingStoredOn: "2024-03-05",
            rounds: [
              {
                announcedOn: "2023-05-01",
                roundType: "Series A",
                amountUsd: 1,
              },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "a round with a negative amount",
        row([
          company(ids.a, {
            fundingStoredOn: "2024-03-05",
            rounds: [
              { announcedOn: "2023-05-01", roundType: "seed", amountUsd: -1 },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "a round with an extra key",
        row([
          company(ids.a, {
            fundingStoredOn: "2024-03-05",
            rounds: [
              {
                announcedOn: "2023-05-01",
                roundType: "seed",
                amountUsd: 1,
                leadInvestors: [],
              },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "the same round twice",
        row([
          company(ids.a, {
            fundingStoredOn: "2024-03-05",
            rounds: [
              { announcedOn: "2023-05-01", roundType: "seed", amountUsd: 1 },
              { announcedOn: "2023-05-01", roundType: "seed", amountUsd: 2 },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "a bad provider",
        row([
          company(ids.a, {
            headcountPoints: [
              { provider: "linkedin", observedOn: "2024-01-08", headcount: 1 },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "a bad day",
        row([
          company(ids.a, {
            headcountPoints: [
              { provider: "crust", observedOn: "2024-02-30", headcount: 1 },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "a headcount above what a table holds",
        row([
          company(ids.a, {
            headcountPoints: [
              {
                provider: "crust",
                observedOn: "2024-01-08",
                headcount: 10_000_001,
              },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "the same point twice",
        row([
          company(ids.a, {
            headcountPoints: [
              { provider: "crust", observedOn: "2024-01-08", headcount: 1 },
              { provider: "crust", observedOn: "2024-01-08", headcount: 2 },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "more points than the days asked about can have",
        row([
          full[0],
          company(ids.b, {
            headcountPoints: [
              "2024-01-01",
              "2024-01-02",
              "2024-01-03",
              "2024-01-04",
              "2024-01-05",
            ].map((observedOn) => ({
              provider: "crust",
              observedOn,
              headcount: 1,
            })),
          }),
        ]),
      ],
      [
        "a team that was not asked for",
        row([
          company(ids.a, {
            functionMonths: [
              {
                functionKey: "legal",
                periodMonth: "2024-01-01",
                observedOn: "2024-01-25",
                headcount: 8,
                labelCount: 1,
              },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "a team month for a company that asked for no team",
        row([
          full[0],
          company(ids.b, {
            functionMonths: [
              {
                functionKey: "sales",
                periodMonth: "2024-01-01",
                observedOn: "2024-01-25",
                headcount: 8,
                labelCount: 1,
              },
            ],
          }),
        ]),
      ],
      [
        "the team other",
        row([
          company(ids.a, {
            functionMonths: [
              {
                functionKey: "other",
                periodMonth: "2024-01-01",
                observedOn: "2024-01-25",
                headcount: 8,
                labelCount: 1,
              },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "a team month with no label",
        row([
          company(ids.a, {
            functionMonths: [
              {
                functionKey: "sales",
                periodMonth: "2024-01-01",
                observedOn: "2024-01-25",
                headcount: 8,
                labelCount: 0,
              },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "a team month that does not start on the first",
        row([
          company(ids.a, {
            functionMonths: [
              {
                functionKey: "sales",
                periodMonth: "2024-01-02",
                observedOn: "2024-01-25",
                headcount: 8,
                labelCount: 1,
              },
            ],
          }),
          full[1],
        ]),
      ],
      [
        "the same team month twice",
        row([
          company(ids.a, {
            functionMonths: [1, 2].map((headcount) => ({
              functionKey: "sales",
              periodMonth: "2024-01-01",
              observedOn: "2024-01-25",
              headcount,
              labelCount: 1,
            })),
          }),
          full[1],
        ]),
      ],
    ];
    it.each(refusals)("%s", async (_name, rows) => {
      const { port } = repository(rows);
      await expect(
        port.loadMarketCompanyAsOfHistories(command),
      ).rejects.toThrow("database unavailable");
    });
  });

  describe("refuses operands before any query", () => {
    const pair = command.pairs[0]!;
    const operandRefusals: readonly [string, unknown][] = [
      ["no pair", { pairs: [] }],
      [
        "more pairs than the door answers",
        {
          pairs: Array.from({ length: companyAsOfPairMaximum + 1 }, () => pair),
        },
      ],
      ["a bad uuid", { pairs: [{ ...pair, marketCompanyId: "nope" }] }],
      ["a day that is not a day", { pairs: [{ ...pair, on: "2024-02-30" }] }],
      ["a day in the wrong shape", { pairs: [{ ...pair, on: "2024-1-1" }] }],
      ["the team other", { pairs: [{ ...pair, functionKey: "other" }] }],
      ["an unknown team", { pairs: [{ ...pair, functionKey: "wizardry" }] }],
      ["a pair that is not an object", { pairs: [null] }],
    ];
    it.each(operandRefusals)("%s", async (_name, bad) => {
      const { execute, port } = repository(row(full));
      await expect(
        port.loadMarketCompanyAsOfHistories(bad as typeof command),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    });

    it("accepts exactly the most pairs", async () => {
      const { execute, port } = repository(row([company(ids.a)]));
      await port.loadMarketCompanyAsOfHistories({
        pairs: Array.from({ length: companyAsOfPairMaximum }, () => ({
          ...pair,
          functionKey: null,
          marketCompanyId: ids.a,
        })),
      });
      expect(execute).toHaveBeenCalledTimes(1);
    });
  });

  it("turns a failing query into the runtime error", async () => {
    const execute = vi
      .fn<MarketCompanyAsOfQueryExecutor>()
      .mockRejectedValue(new Error("connection says PRIVATE"));
    const port = createMarketCompanyAsOfRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(port.loadMarketCompanyAsOfHistories(command)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("the door's runtime", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("is served to the worker runtime only", async () => {
    prisma.query.mockResolvedValueOnce(row(full));
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadMarketCompanyAsOfHistories(command),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await worker.close();
    await expect(
      worker.loadMarketCompanyAsOfHistories(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      (web as unknown as typeof worker).loadMarketCompanyAsOfHistories(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await web.close();
    expect(prisma.query).toHaveBeenCalledTimes(1);
  });
});
