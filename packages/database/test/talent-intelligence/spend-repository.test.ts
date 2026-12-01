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

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createTalentIntelligenceSpendRepository,
  type TalentIntelligenceSpendQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  reservation: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const releaseAfter = new Date("2026-11-29T12:30:00.000Z");
const request = {
  amountMicroUsd: 2_000_000,
  idempotencyKey: "company-enrichment:7f3c",
  purpose: "company_enrichment",
} as const;

const empty = {
  releaseAfter: null,
  remainingMicroUsd: null,
  reservationId: null,
  reservedMicroUsd: null,
  wasReplayed: false,
};
const held = (overrides: Record<string, unknown>) => ({
  outcome: "admitted",
  releaseAfter,
  // Prisma hands a bigint column over as a bigint.
  remainingMicroUsd: 48_000_000n,
  reservationId: ids.reservation,
  reservedMicroUsd: 2_000_000n,
  wasReplayed: false,
  ...overrides,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<TalentIntelligenceSpendQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createTalentIntelligenceSpendRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

function refusedReserve(rows: unknown) {
  return expect(
    repository(rows).port.reserveTalentIntelligenceSpend(request),
  ).rejects.toThrow("database unavailable");
}

describe("talent intelligence reserve", () => {
  it("sends the key, the purpose and the amount with explicit casts", async () => {
    const { execute, port } = repository([held({})]);

    await port.reserveTalentIntelligenceSpend(request);

    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain("private.reserve_talent_intelligence_spend(");
    expect(text).toContain("::pg_catalog.text");
    expect(text).toContain("::pg_catalog.int8");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      request.idempotencyKey,
      request.purpose,
      request.amountMicroUsd,
    ]);
  });

  it("reads an admission, a replay, and the amounts as numbers", async () => {
    expect(
      await repository([held({})]).port.reserveTalentIntelligenceSpend(request),
    ).toEqual({
      outcome: "admitted",
      releaseAfter,
      remainingMicroUsd: 48_000_000,
      reservationId: ids.reservation,
      reservedMicroUsd: 2_000_000,
      wasReplayed: false,
    });
    expect(
      await repository([
        held({ wasReplayed: true }),
      ]).port.reserveTalentIntelligenceSpend(request),
    ).toMatchObject({ outcome: "admitted", wasReplayed: true });
  });

  it("reads a reservation that ended as already_settled or released", async () => {
    for (const outcome of ["already_settled", "released"] as const) {
      expect(
        await repository([
          held({ outcome, remainingMicroUsd: 0, wasReplayed: true }),
        ]).port.reserveTalentIntelligenceSpend(request),
      ).toEqual({
        outcome,
        releaseAfter,
        remainingMicroUsd: 0,
        reservationId: ids.reservation,
        reservedMicroUsd: 2_000_000,
      });
    }
  });

  it("reads a refusal for the cap with what is left, and the two bare refusals", async () => {
    expect(
      await repository([
        { ...empty, outcome: "cap_reached", remainingMicroUsd: 1_000_000n },
      ]).port.reserveTalentIntelligenceSpend(request),
    ).toEqual({ outcome: "cap_reached", remainingMicroUsd: 1_000_000 });
    for (const outcome of [
      "idempotency_conflict",
      "invalid_request",
    ] as const) {
      expect(
        await repository([
          { ...empty, outcome },
        ]).port.reserveTalentIntelligenceSpend(request),
      ).toEqual({ outcome });
    }
  });

  it("refuses a request it cannot send, before any query", async () => {
    const { execute, port } = repository([held({})]);
    for (const bad of [
      { ...request, purpose: "market_news" },
      { ...request, amountMicroUsd: 1.5 },
      { ...request, amountMicroUsd: Number.NaN },
      { ...request, idempotencyKey: 7 },
    ]) {
      await expect(
        port.reserveTalentIntelligenceSpend(bad as unknown as typeof request),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("leaves a key or an amount outside the table's range for the database to refuse", async () => {
    const { execute, port } = repository([
      { ...empty, outcome: "invalid_request" },
    ]);
    expect(
      await port.reserveTalentIntelligenceSpend({
        ...request,
        amountMicroUsd: 0,
        idempotencyKey: "",
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("refuses a result that is not exactly one row of exactly six columns", async () => {
    await refusedReserve([]);
    await refusedReserve([held({}), held({})]);
    await refusedReserve([{ ...held({}), extra: 1 }]);
    await refusedReserve([{ outcome: "admitted" }]);
    await refusedReserve([held({ outcome: "unknown" })]);
    await refusedReserve(null);
  });

  it.each([
    [
      "an admission with another amount than asked",
      { reservedMicroUsd: 3_000_000n },
    ],
    ["an admission without an id", { reservationId: null }],
    ["an admission with a malformed id", { reservationId: "not-a-uuid" }],
    ["an admission without a release time", { releaseAfter: null }],
    [
      "an admission with a release time that is not a date",
      { releaseAfter: "tomorrow" },
    ],
    ["an admission with a negative remainder", { remainingMicroUsd: -1n }],
    ["an admission with a fractional remainder", { remainingMicroUsd: 1.5 }],
    ["an admission without a replay flag", { wasReplayed: null }],
    [
      "a settled key that is not a replay",
      { outcome: "already_settled", wasReplayed: false },
    ],
    [
      "a released key that is not a replay",
      { outcome: "released", wasReplayed: false },
    ],
    [
      "a settled key with another amount than asked",
      { outcome: "already_settled", reservedMicroUsd: 1n, wasReplayed: true },
    ],
  ] as const)("refuses %s", async (_name, overrides) => {
    await refusedReserve([held(overrides)]);
  });

  it.each([
    [
      "a cap refusal that carries a reservation",
      { reservationId: ids.reservation },
    ],
    ["a cap refusal that carries an amount", { reservedMicroUsd: 1n }],
    ["a cap refusal that carries a release time", { releaseAfter }],
    ["a cap refusal that is a replay", { wasReplayed: true }],
    ["a cap refusal without a remainder", { remainingMicroUsd: null }],
  ] as const)("refuses %s", async (_name, overrides) => {
    await refusedReserve([
      { ...empty, outcome: "cap_reached", remainingMicroUsd: 0n, ...overrides },
    ]);
  });

  it.each([
    [
      "a conflict that carries a reservation",
      "idempotency_conflict",
      { reservationId: ids.reservation },
    ],
    [
      "a conflict that carries a remainder",
      "idempotency_conflict",
      { remainingMicroUsd: 5n },
    ],
    [
      "an invalid request that is a replay",
      "invalid_request",
      { wasReplayed: true },
    ],
    [
      "an invalid request that carries a release time",
      "invalid_request",
      { releaseAfter },
    ],
  ] as const)("refuses %s", async (_name, outcome, overrides) => {
    await refusedReserve([{ ...empty, outcome, ...overrides }]);
  });

  it("turns a failed query into the runtime error and leaks nothing", async () => {
    const execute = vi
      .fn<TalentIntelligenceSpendQueryExecutor>()
      .mockRejectedValue(new Error("password=secret"));
    const port = createTalentIntelligenceSpendRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(port.reserveTalentIntelligenceSpend(request)).rejects.toThrow(
      "database unavailable",
    );
    await expect(
      port.settleTalentIntelligenceSpend({
        costMicroUsd: 1,
        costReported: true,
        outcome: "settled",
        reservationId: ids.reservation,
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.releaseStaleTalentIntelligenceReservations(10),
    ).rejects.toThrow("database unavailable");
    await expect(port.loadTalentIntelligenceSpend(actor)).rejects.toThrow(
      "database unavailable",
    );
  });
});

const settlement = {
  costMicroUsd: 2_500_000,
  costReported: true,
  outcome: "settled",
  reservationId: ids.reservation,
} as const;

describe("talent intelligence settle", () => {
  it("sends the reservation, the outcome, the cost and whether it was reported", async () => {
    const { execute, port } = repository([{ outcome: "settled" }]);

    await port.settleTalentIntelligenceSpend({
      ...settlement,
      reservationId: ids.reservation.toUpperCase(),
    });

    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain("private.settle_talent_intelligence_spend(");
    expect(text).toContain("::pg_catalog.bool");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.reservation,
      "settled",
      2_500_000,
      true,
    ]);
  });

  it.each([
    "settled",
    "not_sent",
    "late_settled",
    "unchanged",
    "not_found",
    "invalid_request",
  ] as const)("reads %s", async (outcome) => {
    expect(
      await repository([{ outcome }]).port.settleTalentIntelligenceSpend(
        settlement,
      ),
    ).toEqual({ outcome });
  });

  it("refuses a settlement it cannot send, before any query", async () => {
    const { execute, port } = repository([{ outcome: "settled" }]);
    for (const bad of [
      { ...settlement, reservationId: "not-a-uuid" },
      { ...settlement, outcome: "paid" },
      { ...settlement, costMicroUsd: 1.5 },
      { ...settlement, costReported: "yes" },
    ]) {
      await expect(
        port.settleTalentIntelligenceSpend(bad as unknown as typeof settlement),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an outcome it does not know and a result of the wrong shape", async () => {
    for (const rows of [
      [{ outcome: "paid" }],
      [{ outcome: "settled", extra: 1 }],
      [],
      [{ outcome: "settled" }, { outcome: "settled" }],
      [{ outcome: null }],
      null,
    ]) {
      await expect(
        repository(rows).port.settleTalentIntelligenceSpend(settlement),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("talent intelligence release", () => {
  it("sends the limit and reads the count", async () => {
    const { execute, port } = repository([
      { outcome: "released", releasedCount: 3 },
    ]);

    expect(await port.releaseStaleTalentIntelligenceReservations(10)).toEqual({
      outcome: "released",
      releasedCount: 3,
    });
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.release_stale_talent_intelligence_reservations(",
    );
    expect(execute.mock.calls[0]!.slice(1)).toEqual([10]);
    expect(
      await repository([
        { outcome: "released", releasedCount: 0 },
      ]).port.releaseStaleTalentIntelligenceReservations(10),
    ).toEqual({ outcome: "released", releasedCount: 0 });
  });

  it("reads a refused limit", async () => {
    expect(
      await repository([
        { outcome: "invalid_request", releasedCount: null },
      ]).port.releaseStaleTalentIntelligenceReservations(0),
    ).toEqual({ outcome: "invalid_request" });
  });

  it("refuses a limit it cannot send, before any query", async () => {
    const { execute, port } = repository([
      { outcome: "released", releasedCount: 0 },
    ]);
    for (const bad of [1.5, Number.NaN, 2 ** 31]) {
      await expect(
        port.releaseStaleTalentIntelligenceReservations(bad),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a count above the limit", { outcome: "released", releasedCount: 11 }],
    [
      "a count above the most a call may release",
      { outcome: "released", releasedCount: 1001 },
    ],
    ["a negative count", { outcome: "released", releasedCount: -1 }],
    ["no count", { outcome: "released", releasedCount: null }],
    [
      "a refusal with a count",
      { outcome: "invalid_request", releasedCount: 1 },
    ],
    ["an unknown outcome", { outcome: "done", releasedCount: 1 }],
    ["an extra column", { outcome: "released", releasedCount: 1, extra: 1 }],
  ] as const)("refuses %s", async (_name, row) => {
    await expect(
      repository([row]).port.releaseStaleTalentIntelligenceReservations(10),
    ).rejects.toThrow("database unavailable");
  });
});

const today = "2026-11-29";
const spendJson = {
  capMicroUsd: 50_000_000,
  days: [
    {
      capMicroUsd: 50_000_000,
      date: today,
      purposes: [
        {
          purpose: "company_enrichment",
          settledCount: 2,
          spentMicroUsd: 25_000_000,
        },
        { purpose: "role_study", settledCount: 1, spentMicroUsd: 9_000_000 },
      ],
      spentMicroUsd: 34_000_000,
    },
    {
      capMicroUsd: 50_000_000,
      date: "2026-10-31",
      purposes: [],
      spentMicroUsd: 7,
    },
  ],
  heldMicroUsd: 16_000_000,
  remainingMicroUsd: 0,
  spentMicroUsd: 34_000_000,
  today,
};
const spendRow = (spend: unknown) => ({ outcome: "loaded", spendJson: spend });

function refusedSpend(spend: unknown) {
  return expect(
    repository([spendRow(spend)]).port.loadTalentIntelligenceSpend(actor),
  ).rejects.toThrow("database unavailable");
}

describe("talent intelligence spend read", () => {
  it("reads today's figures and the days by purpose", async () => {
    const { execute, port } = repository([spendRow(spendJson)]);

    expect(await port.loadTalentIntelligenceSpend(actor)).toEqual({
      outcome: "loaded",
      spend: spendJson,
    });
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.load_talent_intelligence_spend(",
    );
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.member, ids.user]);
  });

  it("sends the actor in lowercase and refuses a malformed actor before any query", async () => {
    const { execute, port } = repository([spendRow(spendJson)]);
    await port.loadTalentIntelligenceSpend({
      actorAuthUserId: ids.user.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.member, ids.user]);
    await expect(
      port.loadTalentIntelligenceSpend({ ...actor, actorMemberId: "x" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).toHaveBeenCalledOnce();
  });

  it("answers a refused actor without a document and refuses one that carries it", async () => {
    expect(
      await repository([
        { outcome: "actor_forbidden", spendJson: null },
      ]).port.loadTalentIntelligenceSpend(actor),
    ).toEqual({ outcome: "actor_forbidden" });
    await expect(
      repository([
        { outcome: "actor_forbidden", spendJson },
      ]).port.loadTalentIntelligenceSpend(actor),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a result that is not exactly one row of exactly two columns", async () => {
    for (const rows of [
      [],
      [spendRow(spendJson), spendRow(spendJson)],
      [{ ...spendRow(spendJson), extra: 1 }],
      [{ outcome: "loaded" }],
      [{ ...spendRow(spendJson), outcome: "unknown" }],
      null,
    ]) {
      await expect(
        repository(rows).port.loadTalentIntelligenceSpend(actor),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a document whose keys are not exactly the summary's", async () => {
    const missing = { ...spendJson } as Record<string, unknown>;
    delete missing.heldMicroUsd;
    await refusedSpend(missing);
    await refusedSpend({ ...spendJson, extra: 1 });
  });

  it("refuses figures that disagree: what is left is the cap less spent and held", async () => {
    await refusedSpend({ ...spendJson, remainingMicroUsd: 1 });
    await refusedSpend({ ...spendJson, spentMicroUsd: 30_000_000 });
    // Spend over the cap after a late settle leaves nothing, never a negative figure.
    expect(
      await repository([
        spendRow({
          ...spendJson,
          heldMicroUsd: 0,
          remainingMicroUsd: 0,
          spentMicroUsd: 50_000_250,
        }),
      ]).port.loadTalentIntelligenceSpend(actor),
    ).toMatchObject({
      spend: { remainingMicroUsd: 0, spentMicroUsd: 50_000_250 },
    });
  });

  it.each([
    ["a zero cap", { capMicroUsd: 0 }],
    ["a negative amount", { spentMicroUsd: -1 }],
    ["a fractional amount", { heldMicroUsd: 0.5 }],
    ["a text amount", { capMicroUsd: "50000000" }],
    ["a day that is not a date", { today: "2026-13-40" }],
    ["a day in another format", { today: "29/11/2026" }],
    ["a missing day", { today: null }],
  ] as const)("refuses %s", async (_name, overrides) => {
    await refusedSpend({ ...spendJson, ...overrides });
  });

  it.each([
    [
      "more than 30 days",
      Array.from({ length: 31 }, (_, index) => ({
        capMicroUsd: 1,
        date: new Date(Date.UTC(2026, 10, 29 - index))
          .toISOString()
          .slice(0, 10),
        purposes: [],
        spentMicroUsd: 0,
      })),
    ],
    [
      "a day 30 days back",
      [{ capMicroUsd: 1, date: "2026-10-30", purposes: [], spentMicroUsd: 0 }],
    ],
    [
      "a day after today",
      [{ capMicroUsd: 1, date: "2026-11-30", purposes: [], spentMicroUsd: 0 }],
    ],
    [
      "days that are not newest first",
      [
        { capMicroUsd: 1, date: "2026-11-01", purposes: [], spentMicroUsd: 0 },
        { capMicroUsd: 1, date: "2026-11-02", purposes: [], spentMicroUsd: 0 },
      ],
    ],
    [
      "a day twice",
      [
        { capMicroUsd: 1, date: "2026-11-01", purposes: [], spentMicroUsd: 0 },
        { capMicroUsd: 1, date: "2026-11-01", purposes: [], spentMicroUsd: 0 },
      ],
    ],
    [
      "a day with an extra key",
      [
        {
          capMicroUsd: 1,
          date: today,
          extra: 1,
          purposes: [],
          spentMicroUsd: 0,
        },
      ],
    ],
    ["days that are not a list", { not: "a list" }],
  ] as const)("refuses %s", async (_name, days) => {
    await refusedSpend({ ...spendJson, days });
  });

  it("accepts the day 29 days back and a full window", async () => {
    const days = Array.from({ length: 30 }, (_, index) => ({
      capMicroUsd: 1,
      date: new Date(Date.UTC(2026, 10, 29 - index)).toISOString().slice(0, 10),
      purposes: [],
      spentMicroUsd: 0,
    }));
    expect(days.at(-1)!.date).toBe("2026-10-31");
    expect(
      await repository([
        spendRow({ ...spendJson, days }),
      ]).port.loadTalentIntelligenceSpend(actor),
    ).toMatchObject({ spend: { days } });
  });

  it.each([
    [
      "a purpose off the list",
      [{ purpose: "market_news", settledCount: 1, spentMicroUsd: 1 }],
    ],
    [
      "purposes out of order",
      [
        { purpose: "role_study", settledCount: 1, spentMicroUsd: 1 },
        { purpose: "company_enrichment", settledCount: 1, spentMicroUsd: 1 },
      ],
    ],
    [
      "a purpose twice",
      [
        { purpose: "role_study", settledCount: 1, spentMicroUsd: 1 },
        { purpose: "role_study", settledCount: 1, spentMicroUsd: 1 },
      ],
    ],
    [
      "a purpose with no settled call",
      [{ purpose: "role_study", settledCount: 0, spentMicroUsd: 0 }],
    ],
    [
      "a purpose with an extra key",
      [{ extra: 1, purpose: "role_study", settledCount: 1, spentMicroUsd: 1 }],
    ],
    ["purposes that are not a list", null],
  ] as const)("refuses %s", async (_name, purposes) => {
    await refusedSpend({
      ...spendJson,
      days: [{ capMicroUsd: 1, date: today, purposes, spentMicroUsd: 1 }],
    });
  });
});

describe("talent intelligence spend runtime guard", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the worker doors to the worker runtime only and not a closed database", async () => {
    prisma.query
      .mockResolvedValueOnce([held({})])
      .mockResolvedValueOnce([{ outcome: "settled" }])
      .mockResolvedValueOnce([{ outcome: "released", releasedCount: 0 }]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.reserveTalentIntelligenceSpend(request),
    ).resolves.toMatchObject({ outcome: "admitted" });
    await expect(
      worker.settleTalentIntelligenceSpend(settlement),
    ).resolves.toEqual({ outcome: "settled" });
    await expect(
      worker.releaseStaleTalentIntelligenceReservations(10),
    ).resolves.toMatchObject({ outcome: "released" });
    await worker.close();
    await expect(
      worker.reserveTalentIntelligenceSpend(request),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.settleTalentIntelligenceSpend(settlement),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.releaseStaleTalentIntelligenceReservations(10),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.reserveTalentIntelligenceSpend(request),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.settleTalentIntelligenceSpend(settlement),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.releaseStaleTalentIntelligenceReservations(10),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await web.close();
  });

  it("serves the spend read to the web runtime only and not a closed database", async () => {
    prisma.query.mockResolvedValueOnce([spendRow(spendJson)]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(web.loadTalentIntelligenceSpend(actor)).resolves.toMatchObject(
      {
        outcome: "loaded",
      },
    );
    await web.close();
    await expect(web.loadTalentIntelligenceSpend(actor)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadTalentIntelligenceSpend(actor),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
  });
});
