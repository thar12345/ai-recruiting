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

import type { ApplyMarketCompanySignalsCommand } from "@provena/application";
import { defaultMarketSignalRules } from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import {
  createMarketSignalRepository,
  type MarketSignalQueryExecutor,
} from "../src/market-signal-repository.ts";

const ids = {
  after: "44444444-4444-4444-8444-444444444444",
  company: "55555555-5555-4555-8555-555555555555",
  other: "66666666-6666-4666-8666-666666666666",
  policy: "a5000000-0000-4000-8000-000000000001",
  signal: "77777777-7777-4777-8777-777777777777",
};
const fingerprint = "0123456789abcdef0123456789abcdef";
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi.fn<MarketSignalQueryExecutor>().mockResolvedValue(rows);
  return { execute, port: createMarketSignalRepository(execute, error) };
}

const sql = (execute: ReturnType<typeof vi.fn<MarketSignalQueryExecutor>>) => {
  const [strings, ...values] = execute.mock.calls[0]!;
  return { text: strings.join("?"), values };
};

const rulesJson = JSON.parse(JSON.stringify(defaultMarketSignalRules));

function readRow(change: Record<string, unknown> = {}) {
  return {
    asOf: "2026-11-23",
    fundingJson: {
      fundingTotalUsd: 9_000_000,
      lastRoundOn: "2024-01-15",
      lastRoundToken: "series_b",
      snapshotOn: "2026-11-22",
    },
    hasMore: false,
    inputFingerprint: fingerprint,
    listedOn: null,
    marketCompanyId: ids.company,
    outcome: "read",
    pointsJson: [
      { headcount: 120, observedOn: "2026-11-22", provider: "exa" },
      { headcount: 100, observedOn: "2026-05-20", provider: "crust" },
    ],
    policyVersionId: ids.policy,
    remainingCount: 1,
    rulesJson,
    signalsJson: [
      {
        dedupeKey: "headcount_shrinking:2026-11-01",
        endedOn: null,
        id: ids.signal,
        isLive: true,
        kind: "headcount_shrinking",
        lastConfirmedOn: "2026-11-22",
        occurredOn: "2026-11-01",
        origin: "data_rule",
        strength: "medium",
      },
      {
        dedupeKey: "news:1",
        endedOn: null,
        id: ids.other,
        isLive: false,
        kind: "layoffs",
        lastConfirmedOn: null,
        occurredOn: "2026-02-20",
        origin: "news_research",
        strength: "low",
      },
    ],
    trackingStatus: "tracked",
    ...change,
  };
}

const bareRow = (outcome: string, change: Record<string, unknown> = {}) => ({
  asOf: outcome === "invalid_request" ? null : "2026-11-23",
  fundingJson: null,
  hasMore: false,
  inputFingerprint: null,
  listedOn: null,
  marketCompanyId: null,
  outcome,
  pointsJson: null,
  policyVersionId: outcome === "invalid_request" ? null : ids.policy,
  remainingCount: 0,
  rulesJson: outcome === "invalid_request" ? null : rulesJson,
  signalsJson: null,
  trackingStatus: null,
  ...change,
});

describe("reading the inputs", () => {
  const page = { afterId: null, limit: 25, marketCompanyId: null };

  it("reads a page of companies with the day, the rules and every document", async () => {
    const { execute, port } = repository([
      readRow({ hasMore: true, remainingCount: 9 }),
      readRow({
        hasMore: true,
        inputFingerprint: "fedcba9876543210fedcba9876543210",
        marketCompanyId: ids.other,
        remainingCount: 9,
      }),
    ]);
    const result = await port.readMarketSignalInputs({
      afterId: ids.after.toUpperCase(),
      limit: 25,
      marketCompanyId: null,
    });
    expect(result).toMatchObject({
      asOf: "2026-11-23",
      hasMore: true,
      outcome: "read",
      policyVersionId: ids.policy,
      remainingCount: 9,
      rules: defaultMarketSignalRules,
    });
    if (result.outcome !== "read") throw new Error("not read");
    expect(result.companies).toHaveLength(2);
    expect(result.companies[0]).toEqual({
      funding: {
        fundingTotalUsd: 9_000_000,
        lastRoundOn: "2024-01-15",
        lastRoundToken: "series_b",
        snapshotOn: "2026-11-22",
      },
      inputFingerprint: fingerprint,
      listedOn: null,
      marketCompanyId: ids.company,
      points: [
        { headcount: 120, observedOn: "2026-11-22", provider: "exa" },
        { headcount: 100, observedOn: "2026-05-20", provider: "crust" },
      ],
      signals: readRow().signalsJson,
      trackingStatus: "tracked",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.read_market_signal_inputs(");
    expect(text).toContain('read.as_of::pg_catalog.text as "asOf"');
    expect(text).toContain('read.listed_on::pg_catalog.text as "listedOn"');
    expect(values).toEqual([null, ids.after, 25]);
  });

  it("reads one company, any status", async () => {
    const { execute, port } = repository([
      readRow({ listedOn: "2025-06-01", trackingStatus: "dormant" }),
    ]);
    const result = await port.readMarketSignalInputs({
      afterId: null,
      limit: null,
      marketCompanyId: ids.company.toUpperCase(),
    });
    expect(result).toMatchObject({
      companies: [{ listedOn: "2025-06-01", trackingStatus: "dormant" }],
      outcome: "read",
    });
    expect(sql(execute).values).toEqual([ids.company, null, null]);
  });

  it("reads a company with no funding", async () => {
    const result = await repository([
      readRow({ fundingJson: null, pointsJson: [], signalsJson: [] }),
    ]).port.readMarketSignalInputs(page);
    expect(result).toMatchObject({
      companies: [{ funding: null, points: [], signals: [] }],
    });
  });

  it("reads an empty page as a page with nothing in it", async () => {
    expect(
      await repository([
        bareRow("empty", { remainingCount: 4 }),
      ]).port.readMarketSignalInputs(page),
    ).toEqual({
      asOf: "2026-11-23",
      companies: [],
      hasMore: false,
      outcome: "read",
      policyVersionId: ids.policy,
      remainingCount: 4,
      rules: defaultMarketSignalRules,
    });
  });

  it("reads not found for one company and invalid request", async () => {
    expect(
      await repository([bareRow("not_found")]).port.readMarketSignalInputs({
        afterId: null,
        limit: null,
        marketCompanyId: ids.company,
      }),
    ).toEqual({ outcome: "not_found" });
    expect(
      await repository([
        bareRow("invalid_request"),
      ]).port.readMarketSignalInputs(page),
    ).toEqual({ outcome: "invalid_request" });
  });

  it("refuses a result it was not written for", async () => {
    const badRules = JSON.parse(JSON.stringify(rulesJson));
    badRules.weights.low = 0;
    for (const rows of [
      [],
      [readRow({ outcome: "elsewhere" })],
      [{ ...readRow(), extra: 1 }],
      [readRow({ asOf: "23 November 2026" })],
      [readRow({ asOf: new Date(0) })],
      [readRow({ policyVersionId: "nope" })],
      [readRow({ rulesJson: badRules })],
      [readRow({ rulesJson: null })],
      [readRow({ marketCompanyId: "nope" })],
      [readRow({ trackingStatus: "paused" })],
      [readRow({ inputFingerprint: "ABC" })],
      [readRow({ inputFingerprint: null })],
      [readRow({ listedOn: "soon" })],
      [readRow({ hasMore: "no" })],
      [readRow({ remainingCount: -1 })],
      [readRow({ remainingCount: 1.5 })],
      [readRow({ pointsJson: null })],
      [readRow({ pointsJson: [{ headcount: 1, observedOn: "2026-11-22" }] })],
      [
        readRow({
          pointsJson: [
            { headcount: 1, observedOn: "2026-11-22", provider: "other" },
          ],
        }),
      ],
      [
        readRow({
          pointsJson: [
            { headcount: -1, observedOn: "2026-11-22", provider: "exa" },
          ],
        }),
      ],
      [
        readRow({
          pointsJson: [
            { headcount: 1, observedOn: "yesterday", provider: "exa" },
          ],
        }),
      ],
      [readRow({ fundingJson: { snapshotOn: "2026-11-22" } })],
      [
        readRow({
          fundingJson: {
            fundingTotalUsd: -1,
            lastRoundOn: null,
            lastRoundToken: null,
            snapshotOn: "2026-11-22",
          },
        }),
      ],
      [
        readRow({
          fundingJson: {
            fundingTotalUsd: null,
            lastRoundOn: null,
            lastRoundToken: "Series B",
            snapshotOn: "2026-11-22",
          },
        }),
      ],
      [readRow({ signalsJson: null })],
      [readRow({ signalsJson: [{ id: ids.signal }] })],
      [
        readRow({
          signalsJson: [{ ...readRow().signalsJson[0], kind: "layoffs" }],
        }),
      ],
      [
        readRow({
          signalsJson: [{ ...readRow().signalsJson[0], kind: "mystery" }],
        }),
      ],
      [
        readRow({
          signalsJson: [{ ...readRow().signalsJson[0], lastConfirmedOn: null }],
        }),
      ],
      [
        readRow({
          signalsJson: [{ ...readRow().signalsJson[1], endedOn: "2026-11-01" }],
        }),
      ],
      [
        readRow({
          signalsJson: [{ ...readRow().signalsJson[0], dedupeKey: "" }],
        }),
      ],
      [
        readRow({
          signalsJson: [{ ...readRow().signalsJson[0], strength: "extreme" }],
        }),
      ],
      [readRow(), readRow({ asOf: "2026-11-24", marketCompanyId: ids.other })],
      [readRow(), readRow({ hasMore: true, marketCompanyId: ids.other })],
      [readRow(), readRow({ remainingCount: 2, marketCompanyId: ids.other })],
      [readRow(), readRow()],
      [readRow(), bareRow("empty")],
      [bareRow("empty", { marketCompanyId: ids.company })],
      [bareRow("empty", { hasMore: true })],
      [bareRow("empty"), bareRow("empty")],
      [bareRow("not_found", { remainingCount: 1 })],
      [bareRow("invalid_request", { asOf: "2026-11-23" })],
    ]) {
      await expect(
        repository(rows).port.readMarketSignalInputs(page),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      repository([bareRow("not_found")]).port.readMarketSignalInputs(page),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        readRow(),
        readRow({ marketCompanyId: ids.other }),
      ]).port.readMarketSignalInputs({
        afterId: null,
        limit: null,
        marketCompanyId: ids.company,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("sends nothing for operands the door would refuse", async () => {
    const refused = repository([readRow()]);
    for (const query of [
      { afterId: null, limit: null, marketCompanyId: null },
      { afterId: null, limit: 0, marketCompanyId: null },
      { afterId: null, limit: 51, marketCompanyId: null },
      { afterId: null, limit: 1.5, marketCompanyId: null },
      { afterId: "nope", limit: 5, marketCompanyId: null },
      { afterId: null, limit: 5, marketCompanyId: ids.company },
      { afterId: ids.after, limit: null, marketCompanyId: ids.company },
      { afterId: null, limit: null, marketCompanyId: "nope" },
    ]) {
      await expect(refused.port.readMarketSignalInputs(query)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("applying an evaluation", () => {
  const derivation = {
    liveSignalIds: [ids.signal.toUpperCase()],
    rules: [
      {
        dedupeKey: null,
        evidence: null,
        kind: "stalled_funding",
        live: false,
        occurredOn: null,
        state: "unknown",
        strength: null,
      },
    ],
    schemaVersion: 1,
    score: 20,
  } as const;
  const command: ApplyMarketCompanySignalsCommand = {
    asOf: "2026-11-23",
    derivation,
    inputFingerprint: fingerprint,
    marketCompanyId: ids.company.toUpperCase(),
    policyVersionId: ids.policy,
    ruleVersion: "market-signal-rules-v1",
    rules: defaultMarketSignalRules,
  };
  const row = (outcome: string, change: Record<string, unknown> = {}) => ({
    gainedCount: 0,
    lostCount: 0,
    opennessScore: null,
    outcome,
    ...change,
  });

  it("sends the evaluation and reads what it did", async () => {
    const { execute, port } = repository([
      row("applied", { gainedCount: 1, lostCount: 2, opennessScore: 20 }),
    ]);
    expect(await port.applyMarketCompanySignals(command)).toEqual({
      gainedCount: 1,
      lostCount: 2,
      opennessScore: 20,
      outcome: "applied",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.apply_market_company_signals(");
    expect(values.slice(0, 4)).toEqual([
      ids.company,
      fingerprint,
      "2026-11-23",
      ids.policy,
    ]);
    expect(JSON.parse(values[4] as string)).toEqual(rulesJson);
    expect(values[5]).toBe("market-signal-rules-v1");
    expect(JSON.parse(values[6] as string)).toEqual({
      liveSignalIds: [ids.signal],
      rules: derivation.rules,
      schemaVersion: 1,
      score: 20,
    });
  });

  it("reads every refusal with nothing counted", async () => {
    for (const outcome of [
      "stale",
      "policy_changed",
      "expired",
      "not_found",
      "invalid_request",
    ] as const) {
      expect(
        await repository([row(outcome)]).port.applyMarketCompanySignals(
          command,
        ),
      ).toEqual({
        outcome,
      });
    }
  });

  it("refuses a result it was not written for", async () => {
    for (const rows of [
      [],
      [row("elsewhere")],
      [{ ...row("applied", { opennessScore: 1 }), extra: 1 }],
      [row("applied", { opennessScore: null })],
      [row("applied", { opennessScore: 10_001 })],
      [row("applied", { gainedCount: -1, opennessScore: 1 })],
      [row("applied", { lostCount: 1.5, opennessScore: 1 })],
      [row("stale", { gainedCount: 1 })],
      [row("stale", { lostCount: 1 })],
      [row("stale", { opennessScore: 0 })],
      [row("expired"), row("expired")],
    ]) {
      await expect(
        repository(rows).port.applyMarketCompanySignals(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for operands the door would refuse", async () => {
    const refused = repository([row("applied", { opennessScore: 1 })]);
    for (const change of [
      { inputFingerprint: "ABC" },
      { inputFingerprint: fingerprint.toUpperCase() },
      { asOf: "23 November 2026" },
      { ruleVersion: "v1" },
      { marketCompanyId: "nope" },
      { policyVersionId: "nope" },
      { derivation: { ...derivation, score: -1 } },
      { derivation: { ...derivation, score: 10_001 } },
      { derivation: { ...derivation, score: 1.5 } },
      { derivation: { ...derivation, liveSignalIds: ["nope"] } },
      { derivation: { ...derivation, schemaVersion: 2 as unknown as 1 } },
      {
        derivation: {
          ...derivation,
          rules: [
            ...derivation.rules,
            ...derivation.rules,
            ...derivation.rules,
            ...derivation.rules,
          ],
        },
      },
    ]) {
      await expect(
        refused.port.applyMarketCompanySignals({ ...command, ...change }),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });

  it("fails as the runtime does when the database does", async () => {
    const execute = vi
      .fn<MarketSignalQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createMarketSignalRepository(execute, error);
    await expect(port.applyMarketCompanySignals(command)).rejects.toThrow(
      "database unavailable",
    );
    await expect(
      port.readMarketSignalInputs({
        afterId: null,
        limit: 5,
        marketCompanyId: null,
      }),
    ).rejects.toThrow("database unavailable");
  });
});

describe("runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const command: ApplyMarketCompanySignalsCommand = {
    asOf: "2026-11-23",
    derivation: { liveSignalIds: [], rules: [], schemaVersion: 1, score: 0 },
    inputFingerprint: fingerprint,
    marketCompanyId: ids.company,
    policyVersionId: ids.policy,
    ruleVersion: "market-signal-rules-v1",
    rules: defaultMarketSignalRules,
  };

  async function callBothDoors(database: ReturnType<typeof createDatabase>) {
    await expect(
      database.readMarketSignalInputs({
        afterId: null,
        limit: 5,
        marketCompanyId: null,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      database.applyMarketCompanySignals(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  }

  it("keeps the two doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await callBothDoors(database);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses the two doors on a closed handle", async () => {
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await callBothDoors(worker);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
