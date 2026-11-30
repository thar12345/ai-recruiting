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

import { defaultMarketSignalRules } from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createMarketOpennessRepository,
  type MarketOpennessQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  a: "11111111-1111-4111-8111-111111111111",
  b: "22222222-2222-4222-8222-222222222222",
  c: "33333333-3333-4333-8333-333333333333",
  d: "44444444-4444-4444-8444-444444444444",
  person: "55555555-5555-4555-8555-555555555555",
  person2: "66666666-6666-4666-8666-666666666666",
  person3: "77777777-7777-4777-8777-777777777777",
  person4: "88888888-8888-4888-8888-888888888888",
  policy: "a5000000-0000-4000-8000-000000000001",
  signal1: "99999999-9999-4999-8999-999999999991",
  signal2: "99999999-9999-4999-8999-999999999992",
  signal3: "99999999-9999-4999-8999-999999999993",
};
const actor = {
  actorAuthUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const rules = JSON.parse(JSON.stringify(defaultMarketSignalRules)) as unknown;

function repository(rows: unknown) {
  const execute = vi.fn<MarketOpennessQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createMarketOpennessRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

const dataSignal = {
  detail: null,
  evidence: {
    anchorMonth: "2026-05-01",
    companyBase: 400,
    companyDeclineBp: 100,
    companyNow: 396,
    declineBp: 1786,
    periodMonth: "2026-11-01",
    teamBase: 84,
    teamNow: 69,
  },
  functionKey: "sales",
  kind: "function_shrinking",
  occurredOn: "2026-11-27",
  origin: "data_rule",
  publisher: null,
  signalId: ids.signal1,
  sourceUrl: null,
  strength: "high",
};
const newsSignal = {
  detail: "scale_major",
  evidence: null,
  functionKey: null,
  kind: "layoffs",
  occurredOn: "2026-11-20",
  origin: "news_research",
  publisher: "example.com",
  signalId: ids.signal2,
  sourceUrl: "https://example.com/story",
  strength: "high",
};
const arrival = {
  ...newsSignal,
  detail: "arrival_function_head",
  functionKey: "sales",
  kind: "leadership_arrival",
  signalId: ids.signal3,
};

const current = (
  marketCompanyId: string,
  signals: readonly unknown[] = [newsSignal, dataSignal],
  overrides: Record<string, unknown> = {},
) => ({
  companyScore: 30,
  marketCompanyId,
  policyVersionId: ids.policy,
  scoredOn: "2026-11-30",
  signals,
  state: "current",
  ...overrides,
});
const stale = (marketCompanyId: string) => ({
  marketCompanyId,
  scoredOn: "2026-11-27",
  state: "stale",
});
const state = (marketCompanyId: string, name: string) => ({
  marketCompanyId,
  state: name,
});

const row = (
  companiesJson: unknown,
  overrides: Record<string, unknown> = {},
) => [
  {
    asOf: "2026-11-30",
    companiesJson,
    outcome: "loaded",
    rulesJson: { [ids.policy]: rules },
    ...overrides,
  },
];

const batch = [
  state(ids.d, "untracked"),
  state(ids.c, "unscored"),
  stale(ids.b),
  current(ids.a),
];
const askedBatch = [ids.d, ids.c, ids.b, ids.a];

describe("reading openness for a team", () => {
  it("reads every state with the rules of the version the score used", async () => {
    const { execute, port } = repository(row(batch));
    const result = await port.readMarketOpennessForFunction(
      askedBatch,
      "sales",
    );
    expect(result).toMatchObject({ asOf: "2026-11-30", outcome: "loaded" });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.companies.map((company) => company.state)).toEqual([
      "untracked",
      "unscored",
      "stale",
      "current",
    ]);
    expect(result.companies[3]).toMatchObject({
      companyScore: 30,
      policyVersionId: ids.policy,
      signals: [{ kind: "layoffs" }, { kind: "function_shrinking" }],
    });
    expect([...result.rulesByPolicyVersion.keys()]).toEqual([ids.policy]);
    expect(execute).toHaveBeenCalledTimes(1);
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toEqual([askedBatch, "sales"]);
  });

  it("sends ids in lower case and a missing team as null", async () => {
    const { execute, port } = repository(
      row([state(ids.a, "untracked")], { rulesJson: {} }),
    );
    await port.readMarketOpennessForFunction([ids.a.toUpperCase()], null);
    expect(execute.mock.calls[0]!.slice(1)).toEqual([[ids.a], null]);
  });

  it("returns a refusal with nothing else", async () => {
    const { port } = repository([
      {
        asOf: null,
        companiesJson: null,
        outcome: "invalid_request",
        rulesJson: null,
      },
    ]);
    await expect(
      port.readMarketOpennessForFunction([ids.a], "sales"),
    ).resolves.toEqual({ outcome: "invalid_request" });
  });

  it("takes a data signal whose evidence has a value no rule writes as unread figures", async () => {
    const { port } = repository(
      row([
        current(ids.a, [
          { ...dataSignal, evidence: { nested: { a: 1 }, teamNow: 3 } },
          { ...dataSignal, evidence: {}, signalId: ids.signal2 },
        ]),
      ]),
    );
    const result = await port.readMarketOpennessForFunction([ids.a], "sales");
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    const company = result.companies[0]!;
    if (company.state !== "current") throw new Error("expected current");
    expect(company.signals.map((signal) => signal.evidence)).toEqual([{}, {}]);
  });

  it("accepts a news signal with no detail or publisher, which the domain reads as no sentence", async () => {
    const { port } = repository(
      row([current(ids.a, [{ ...newsSignal, detail: null, publisher: null }])]),
    );
    await expect(
      port.readMarketOpennessForFunction([ids.a], null),
    ).resolves.toMatchObject({ outcome: "loaded" });
  });

  it("accepts a team signal for the team asked and no other", async () => {
    const good = repository(row([current(ids.a, [newsSignal, arrival])]));
    await expect(
      good.port.readMarketOpennessForFunction([ids.a], "sales"),
    ).resolves.toMatchObject({ outcome: "loaded" });
    const other = repository(row([current(ids.a, [arrival])]));
    await expect(
      other.port.readMarketOpennessForFunction([ids.a], "engineering"),
    ).rejects.toThrow("database unavailable");
    const none = repository(row([current(ids.a, [arrival])]));
    await expect(
      none.port.readMarketOpennessForFunction([ids.a], "other"),
    ).rejects.toThrow("database unavailable");
  });

  const rejected: readonly (readonly [string, unknown])[] = [
    ["no row", []],
    ["two rows", [...row(batch), ...row(batch)]],
    ["an unknown outcome", row(batch, { outcome: "done" })],
    ["an extra column", row(batch, { extra: 1 })],
    ["a company out of order", row([batch[1], batch[0], batch[2], batch[3]])],
    ["too few companies", row(batch.slice(0, 3))],
    [
      "an unknown state",
      row([...batch.slice(0, 3), { ...batch[3], state: "open" }]),
    ],
    [
      "an untracked company with a day",
      row([{ ...batch[0], scoredOn: "2026-11-30" }, ...batch.slice(1)]),
    ],
    [
      "a stale company with signals",
      row([batch[0], batch[1], { ...stale(ids.b), signals: [] }, batch[3]]),
    ],
    [
      "a current company without signals",
      row([
        ...batch.slice(0, 3),
        {
          companyScore: 30,
          marketCompanyId: ids.a,
          policyVersionId: ids.policy,
          scoredOn: "2026-11-30",
          state: "current",
        },
      ]),
    ],
    [
      "an impossible day",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [], { scoredOn: "2026-02-30" }),
      ]),
    ],
    [
      "a negative score",
      row([...batch.slice(0, 3), current(ids.a, [], { companyScore: -1 })]),
    ],
    [
      "a fractional score",
      row([...batch.slice(0, 3), current(ids.a, [], { companyScore: 1.5 })]),
    ],
    ["a policy version without rules", row(batch, { rulesJson: {} })],
    [
      "rules for a version no company used",
      row(batch, {
        rulesJson: {
          [ids.policy]: rules,
          [ids.b]: rules,
        },
      }),
    ],
    [
      "rules that are not the rules in force",
      row(batch, { rulesJson: { [ids.policy]: { schemaVersion: 1 } } }),
    ],
    [
      "rules for a version that is not an id",
      row(batch, { rulesJson: { x: rules } }),
    ],
    ["no day", row(batch, { asOf: null })],
    [
      "a refusal with a document",
      [
        {
          asOf: "2026-11-30",
          companiesJson: null,
          outcome: "invalid_request",
          rulesJson: null,
        },
      ],
    ],
    [
      "a signal with an unknown kind",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, kind: "other" }]),
      ]),
    ],
    [
      "a function on a company-wide kind",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, functionKey: "sales" }]),
      ]),
    ],
    [
      "a function that is not a signal function",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...arrival, functionKey: "other" }]),
      ]),
    ],
    [
      "a team shrinking without a function",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...dataSignal, functionKey: null }]),
      ]),
    ],
    [
      "an origin that disagrees with the kind",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, origin: "data_rule", evidence: {} }]),
      ]),
    ],
    [
      "a news signal with evidence",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, evidence: {} }]),
      ]),
    ],
    [
      "a news signal without https",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, sourceUrl: "http://example.com" }]),
      ]),
    ],
    [
      "a news signal without a page",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, sourceUrl: null }]),
      ]),
    ],
    [
      "a data signal with a page",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...dataSignal, sourceUrl: "https://example.com" }]),
      ]),
    ],
    [
      "a data signal with a publisher",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...dataSignal, publisher: "example.com" }]),
      ]),
    ],
    [
      "a data signal without evidence",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...dataSignal, evidence: null }]),
      ]),
    ],
    [
      "a signal with an extra key",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, taskId: "t" }]),
      ]),
    ],
    [
      "a signal with an impossible day",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, occurredOn: "2026-13-01" }]),
      ]),
    ],
    [
      "a signal with an unknown strength",
      row([
        ...batch.slice(0, 3),
        current(ids.a, [{ ...newsSignal, strength: "max" }]),
      ]),
    ],
  ];

  it.each(rejected)("refuses %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(
      port.readMarketOpennessForFunction(askedBatch, "sales"),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses an id that is not an id or a team that is not a function before a query", async () => {
    const { execute, port } = repository(row(batch));
    await expect(
      port.readMarketOpennessForFunction(["nope"], "sales"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.readMarketOpennessForFunction(
        [ids.a],
        "astronaut" as unknown as "sales",
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("hides a database failure behind the caller's error", async () => {
    const execute = vi
      .fn<MarketOpennessQueryExecutor>()
      .mockRejectedValue(new Error("secret detail"));
    const port = createMarketOpennessRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(
      port.readMarketOpennessForFunction([ids.a], "sales"),
    ).rejects.toThrow("database unavailable");
  });
});

describe("reading openness for a team as a Member", () => {
  it("passes the actor and the batch and reads the same document", async () => {
    const { execute, port } = repository(row(batch));
    const result = await port.readMarketOpennessForFunctionForMember(
      actor,
      askedBatch,
      "sales",
    );
    expect(result.outcome).toBe("loaded");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      askedBatch,
      "sales",
    ]);
  });

  it("returns a forbidden actor with nothing else, and refuses one that carries a document", async () => {
    const forbidden = {
      asOf: null,
      companiesJson: null,
      outcome: "actor_forbidden",
      rulesJson: null,
    };
    await expect(
      repository([forbidden]).port.readMarketOpennessForFunctionForMember(
        actor,
        askedBatch,
        "sales",
      ),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    await expect(
      repository([
        { ...forbidden, companiesJson: [] },
      ]).port.readMarketOpennessForFunctionForMember(
        actor,
        askedBatch,
        "sales",
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses an actor that is not ids before a query", async () => {
    const { execute, port } = repository(row(batch));
    await expect(
      port.readMarketOpennessForFunctionForMember(
        { actorAuthUserId: "x", actorMemberId: actor.actorMemberId },
        askedBatch,
        null,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("reading openness for people", () => {
  const personRow = (
    peopleJson: unknown,
    overrides: Record<string, unknown> = {},
  ) => [
    {
      asOf: "2026-11-30",
      outcome: "loaded",
      peopleJson,
      rulesJson: { [ids.policy]: rules },
      ...overrides,
    },
  ];
  const tracked = (
    personId: string,
    functionKey: string,
    company: unknown,
    overrides: Record<string, unknown> = {},
  ) => ({
    company,
    employment: "tracked",
    functionKey,
    marketCompanyId: (company as { marketCompanyId: string }).marketCompanyId,
    personId,
    ...overrides,
  });
  const people = [
    { employment: "no_facts", personId: ids.person },
    { employment: "no_current_employer", personId: ids.person2 },
    tracked(ids.person3, "sales", current(ids.a, [newsSignal, dataSignal])),
    { employment: "untracked", personId: ids.person4 },
  ];
  const asked = [ids.person, ids.person2, ids.person3, ids.person4];

  it("reads every employment", async () => {
    const { execute, port } = repository(personRow(people));
    const result = await port.readMarketOpennessForPeople(asked);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.people.map((person) => person.employment)).toEqual([
      "no_facts",
      "no_current_employer",
      "tracked",
      "untracked",
    ]);
    expect([...result.rulesByPolicyVersion.keys()]).toEqual([ids.policy]);
    expect(execute.mock.calls[0]!.slice(1)).toEqual([asked]);
  });

  it("accepts a job whose function is other with company-wide signals only", async () => {
    const { port } = repository(
      personRow([tracked(ids.person, "other", current(ids.a, [newsSignal]))]),
    );
    await expect(
      port.readMarketOpennessForPeople([ids.person]),
    ).resolves.toMatchObject({ outcome: "loaded" });
  });

  it("returns a refusal with nothing else", async () => {
    const { port } = repository([
      {
        asOf: null,
        outcome: "invalid_request",
        peopleJson: null,
        rulesJson: null,
      },
    ]);
    await expect(
      port.readMarketOpennessForPeople([ids.person]),
    ).resolves.toEqual({ outcome: "invalid_request" });
  });

  const rejected: readonly (readonly [string, unknown])[] = [
    [
      "a person out of order",
      personRow([people[1], people[0], people[2], people[3]]),
    ],
    ["too few people", personRow(people.slice(0, 3))],
    [
      "an unknown employment",
      personRow([{ ...people[0], employment: "retired" }, ...people.slice(1)]),
    ],
    [
      "a person without an employer that carries a company",
      personRow([{ ...people[0], company: null }, ...people.slice(1)]),
    ],
    [
      "a name on a person",
      personRow([{ ...people[0], fullName: "Private" }, ...people.slice(1)]),
    ],
    [
      "a tracked person without a company",
      personRow([
        ...people.slice(0, 2),
        { ...people[2], company: undefined },
        people[3],
      ]),
    ],
    [
      "a function that is not a function",
      personRow([
        ...people.slice(0, 2),
        { ...people[2], functionKey: "wizard" },
        people[3],
      ]),
    ],
    [
      "a company that is not the one named",
      personRow([
        ...people.slice(0, 2),
        { ...people[2], marketCompanyId: ids.b },
        people[3],
      ]),
    ],
    [
      "a team signal for another function",
      personRow([
        ...people.slice(0, 2),
        tracked(
          ids.person3,
          "engineering",
          current(ids.a, [newsSignal, dataSignal]),
        ),
        people[3],
      ]),
    ],
    [
      "rules no person needed",
      personRow(
        [
          ...people.slice(0, 2),
          { employment: "untracked", personId: ids.person3 },
          people[3],
        ],
        { rulesJson: { [ids.policy]: rules } },
      ),
    ],
  ];

  it.each(rejected)("refuses %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(port.readMarketOpennessForPeople(asked)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("the doors' runtimes", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the two worker doors to the worker runtime only and the Member door to the web runtime only", async () => {
    prisma.query
      .mockResolvedValueOnce(
        row([state(ids.a, "untracked")], { rulesJson: {} }),
      )
      .mockResolvedValueOnce([
        {
          asOf: "2026-11-30",
          outcome: "loaded",
          peopleJson: [{ employment: "no_facts", personId: ids.person }],
          rulesJson: {},
        },
      ])
      .mockResolvedValueOnce(
        row([state(ids.a, "untracked")], { rulesJson: {} }),
      );
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.readMarketOpennessForFunction([ids.a], "sales"),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await expect(
      worker.readMarketOpennessForPeople([ids.person]),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await expect(
      worker.readMarketOpennessForFunctionForMember(actor, [ids.a], "sales"),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    await expect(
      worker.readMarketOpennessForFunction([ids.a], "sales"),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.readMarketOpennessForFunctionForMember(actor, [ids.a], "sales"),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await expect(
      (web as unknown as typeof worker).readMarketOpennessForFunction(
        [ids.a],
        "sales",
      ),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      (web as unknown as typeof worker).readMarketOpennessForPeople([
        ids.person,
      ]),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await web.close();
    expect(prisma.query).toHaveBeenCalledTimes(3);
  });
});
