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
  createMarketRefreshRepository,
  type MarketRefreshQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  company: "22222222-2222-4222-8222-222222222222",
  correlation: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  job: "66666666-6666-4666-8666-666666666666",
  key: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  other: "33333333-3333-4333-8333-333333333333",
  request: "11111111-1111-4111-8111-111111111111",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };

function repository(rows: unknown) {
  const execute = vi.fn<MarketRefreshQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createMarketRefreshRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

/** The door a call names, from the template the executor received. */
function door(execute: ReturnType<typeof repository>["execute"]): string {
  const text = execute.mock.calls[0]![0].join("?");
  return /from (private\.[a-z_]+)\(/u.exec(text)![1]!;
}

function withoutKey(
  document: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(document).filter(([name]) => name !== key),
  );
}

const estimateJson = (overrides: Record<string, unknown> = {}) => ({
  activeRun: null,
  capMicroUsd: 50_000_000,
  companyCount: 3,
  decision: "admissible",
  estimatedMicroUsd: 21_000,
  heldMicroUsd: 0,
  manualDailyLimit: 3,
  manualRunsToday: 0,
  newsTaskCount: 0,
  remainingMicroUsd: 50_000_000,
  scheduledRunPending: false,
  spentMicroUsd: 0,
  today: "2026-11-29",
  ...overrides,
});

const countsJson = {
  companiesAdded: 1,
  companiesChecked: 5,
  newsTasksRun: 0,
  signalsGained: 1,
  signalsLost: 1,
  spendMicroUsd: 35_000,
};

const runJson = (overrides: Record<string, unknown> = {}) => ({
  counts: countsJson,
  deadlineAt: "2026-11-29T02:50:00+00:00",
  endedAt: "2026-11-29T02:00:00+00:00",
  estimate: {
    companyCount: 5,
    estimatedMicroUsd: 35_000,
    newsTaskCount: 0,
    remainingMicroUsd: 50_000_000,
  },
  newsOutcome: "already_enqueued",
  requestId: ids.request,
  requestedAt: "2026-11-29T00:50:00+00:00",
  requestedByMemberId: ids.member,
  resultCode: null,
  startedAt: "2026-11-29T01:00:00+00:00",
  status: "completed",
  trigger: "manual",
  ...overrides,
});

const figures = (headcount: number | null, day: string) => ({
  fundingTotalUsd: 1_000_000,
  headcount,
  lastRoundOn: "2026-03-01",
  lastRoundToken: "seed",
  snapshotOn: day,
});
const pairJson = {
  after: figures(130, "2026-10-01"),
  before: figures(100, "2026-09-20"),
  companyName: "Acme Labs",
  marketCompanyId: ids.company,
  occurredAt: "2026-10-01T12:00:00+00:00",
};

const changesJson = (overrides: Record<string, unknown> = {}) => ({
  companiesAdded: [
    {
      companyName: "Acme Labs",
      entryReason: "peer",
      marketCompanyId: ids.company,
      occurredAt: "2026-11-29T01:30:00+00:00",
    },
  ],
  companiesDormant: [
    {
      companyName: "Beta Corp",
      marketCompanyId: ids.other,
      occurredAt: "2026-11-29T01:50:00+00:00",
    },
  ],
  fundingPairs: [pairJson],
  headcountPairs: [pairJson],
  openness: [
    {
      after: 60,
      before: null,
      companyName: "Acme Labs",
      marketCompanyId: ids.company,
      occurredAt: "2026-11-29T01:15:00+00:00",
    },
  ],
  run: runJson(),
  signals: [
    {
      change: "gained",
      companyName: "Acme Labs",
      marketCompanyId: ids.company,
      occurredAt: "2026-11-29T01:10:00+00:00",
      reason: "recorded",
      signalKind: "layoffs",
    },
  ],
  thresholds: {
    headcountMinPercent: 10,
    headcountMinPeople: 5,
    opennessMinPoints: 10,
  },
  totals: {
    companiesAdded: 1,
    companiesDormant: 1,
    fundingPairs: 1,
    headcountPairs: 1,
    openness: 1,
    signals: 1,
  },
  truncated: {
    companiesAdded: false,
    companiesDormant: false,
    fundingPairs: false,
    headcountPairs: false,
    openness: false,
    signals: false,
  },
  window: {
    from: "2026-11-29T01:00:00+00:00",
    to: "2026-11-29T02:00:00+00:00",
  },
  ...overrides,
});

describe("the estimate", () => {
  it("calls the door with the actor and reads the document", async () => {
    const { execute, port } = repository([
      { estimateJson: estimateJson(), outcome: "loaded" },
    ]);
    expect(await port.estimateMarketRefresh(actor)).toEqual({
      estimate: {
        activeRun: null,
        capMicroUsd: 50_000_000,
        companyCount: 3,
        decision: "admissible",
        estimatedMicroUsd: 21_000,
        heldMicroUsd: 0,
        manualDailyLimit: 3,
        manualRunsToday: 0,
        newsTaskCount: 0,
        remainingMicroUsd: 50_000_000,
        scheduledRunPending: false,
        spentMicroUsd: 0,
        today: "2026-11-29",
      },
      outcome: "loaded",
    });
    expect(door(execute)).toBe("private.estimate_market_refresh");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.member, ids.user]);
  });

  it("reads the active run with its deadline as a date", async () => {
    const { port } = repository([
      {
        estimateJson: estimateJson({
          activeRun: {
            deadlineAt: "2026-11-29T02:00:00+00:00",
            requestId: ids.request,
            trigger: "scheduled",
          },
          decision: "already_running",
        }),
        outcome: "loaded",
      },
    ]);
    expect(await port.estimateMarketRefresh(actor)).toMatchObject({
      estimate: {
        activeRun: {
          deadlineAt: new Date("2026-11-29T02:00:00.000Z"),
          requestId: ids.request,
          trigger: "scheduled",
        },
        decision: "already_running",
      },
    });
  });

  it("reads that the scheduled run is due and not yet opened", async () => {
    const { port } = repository([
      {
        estimateJson: estimateJson({
          decision: "scheduled_run_pending",
          scheduledRunPending: true,
        }),
        outcome: "loaded",
      },
    ]);
    expect(await port.estimateMarketRefresh(actor)).toMatchObject({
      estimate: {
        decision: "scheduled_run_pending",
        scheduledRunPending: true,
      },
    });
  });

  it("answers a refused actor with no document", async () => {
    const { port } = repository([
      { estimateJson: null, outcome: "actor_forbidden" },
    ]);
    expect(await port.estimateMarketRefresh(actor)).toEqual({
      outcome: "actor_forbidden",
    });
  });

  it.each([
    [
      "an unknown outcome",
      { estimateJson: estimateJson(), outcome: "made_up" },
    ],
    [
      "a forbidden actor with a document",
      { estimateJson: estimateJson(), outcome: "actor_forbidden" },
    ],
    [
      "an extra key",
      { estimateJson: estimateJson({ extra: 1 }), outcome: "loaded" },
    ],
    [
      "a pending flag that is not a boolean",
      {
        estimateJson: estimateJson({ scheduledRunPending: "yes" }),
        outcome: "loaded",
      },
    ],
    [
      "a missing key",
      {
        estimateJson: withoutKey(estimateJson(), "today"),
        outcome: "loaded",
      },
    ],
    [
      "an unknown decision",
      { estimateJson: estimateJson({ decision: "later" }), outcome: "loaded" },
    ],
    [
      "a negative count",
      { estimateJson: estimateJson({ companyCount: -1 }), outcome: "loaded" },
    ],
    [
      "a fractional count",
      { estimateJson: estimateJson({ newsTaskCount: 1.5 }), outcome: "loaded" },
    ],
    [
      "money over the cap's bound",
      {
        estimateJson: estimateJson({ capMicroUsd: 1_000_000_001 }),
        outcome: "loaded",
      },
    ],
    [
      "a day that does not exist",
      {
        estimateJson: estimateJson({ today: "2026-02-30" }),
        outcome: "loaded",
      },
    ],
    [
      "a day with a time",
      {
        estimateJson: estimateJson({ today: "2026-11-29T00:00:00Z" }),
        outcome: "loaded",
      },
    ],
    [
      "an active run that is no object",
      { estimateJson: estimateJson({ activeRun: "x" }), outcome: "loaded" },
    ],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([row]);
    await expect(port.estimateMarketRefresh(actor)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("refuses no row, two rows and a malformed actor", async () => {
    await expect(
      repository([]).port.estimateMarketRefresh(actor),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        { estimateJson: null, outcome: "actor_forbidden" },
        { estimateJson: null, outcome: "actor_forbidden" },
      ]).port.estimateMarketRefresh(actor),
    ).rejects.toThrow("database unavailable");
    const { execute, port } = repository([]);
    await expect(
      port.estimateMarketRefresh({ ...actor, actorMemberId: "x" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failed query into the injected error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("boom with secret"));
    const port = createMarketRefreshRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(port.estimateMarketRefresh(actor)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("requesting a refresh", () => {
  const command = { correlationId: ids.correlation, idempotencyKey: ids.key };
  const asked = (overrides: Record<string, unknown> = {}) => ({
    estimateJson: estimateJson(),
    outcome: "queued",
    requestId: ids.request,
    wasReplayed: false,
    ...overrides,
  });

  it("calls the door with the actor and the keys", async () => {
    const { execute, port } = repository([asked()]);
    const result = await port.requestMarketRefresh(actor, command);
    expect(result).toMatchObject({
      outcome: "queued",
      requestId: ids.request,
      wasReplayed: false,
    });
    expect(door(execute)).toBe("private.request_market_refresh");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads a replay, which carries no estimate", async () => {
    const { port } = repository([
      asked({ estimateJson: null, wasReplayed: true }),
    ]);
    expect(await port.requestMarketRefresh(actor, command)).toEqual({
      estimate: null,
      outcome: "queued",
      requestId: ids.request,
      wasReplayed: true,
    });
  });

  it.each([
    "already_running",
    "scheduled_run_pending",
    "rate_limited",
    "nothing_to_refresh",
    "cap_too_low",
  ])(
    "reads the refusal %s with the estimate that named it",
    async (outcome) => {
      const { port } = repository([
        asked({
          estimateJson: estimateJson({ decision: outcome }),
          outcome,
          requestId: null,
        }),
      ]);
      expect(await port.requestMarketRefresh(actor, command)).toMatchObject({
        estimate: { decision: outcome },
        outcome,
      });
    },
  );

  it.each(["invalid_request", "actor_forbidden"])(
    "reads %s with nothing else",
    async (outcome) => {
      const { port } = repository([
        asked({ estimateJson: null, outcome, requestId: null }),
      ]);
      expect(await port.requestMarketRefresh(actor, command)).toEqual({
        outcome,
      });
    },
  );

  it.each([
    [
      "a refusal that names a different decision",
      asked({
        estimateJson: estimateJson({ decision: "rate_limited" }),
        outcome: "cap_too_low",
        requestId: null,
      }),
    ],
    [
      "a refusal with a request id",
      asked({
        estimateJson: estimateJson({ decision: "cap_too_low" }),
        outcome: "cap_too_low",
      }),
    ],
    [
      "a refusal that is a replay",
      asked({
        estimateJson: estimateJson({ decision: "cap_too_low" }),
        outcome: "cap_too_low",
        requestId: null,
        wasReplayed: true,
      }),
    ],
    [
      "a refusal with no estimate",
      asked({ estimateJson: null, outcome: "cap_too_low", requestId: null }),
    ],
    [
      "an admission whose estimate says refused",
      asked({ estimateJson: estimateJson({ decision: "cap_too_low" }) }),
    ],
    ["a replay that carries an estimate", asked({ wasReplayed: true })],
    ["a fresh admission without an estimate", asked({ estimateJson: null })],
    ["a queued run with no id", asked({ requestId: null })],
    [
      "an invalid request with an id",
      asked({ estimateJson: null, outcome: "invalid_request" }),
    ],
    [
      "a forbidden actor that is a replay",
      asked({
        estimateJson: null,
        outcome: "actor_forbidden",
        requestId: null,
        wasReplayed: true,
      }),
    ],
    ["an unknown outcome", asked({ outcome: "made_up" })],
    ["a bad id", asked({ requestId: "x" })],
  ])("refuses %s", async (_name, row) => {
    const { port } = repository([row]);
    await expect(port.requestMarketRefresh(actor, command)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("refuses a malformed key or correlation before any query", async () => {
    const { execute, port } = repository([asked()]);
    await expect(
      port.requestMarketRefresh(actor, { ...command, idempotencyKey: "x" }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.requestMarketRefresh(actor, { ...command, correlationId: "x" }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the run list", () => {
  const loaded = (runs: unknown[], hasMore = false) => ({
    hasMore,
    outcome: "loaded",
    runsJson: runs,
  });

  it("calls the door with the cursor and the page and reads each run", async () => {
    const { execute, port } = repository([
      loaded(
        [
          runJson(),
          runJson({
            endedAt: null,
            estimate: null,
            newsOutcome: null,
            requestId: ids.other,
            requestedByMemberId: null,
            startedAt: "2026-11-29T03:00:00+00:00",
            status: "running",
            trigger: "scheduled",
          }),
        ],
        true,
      ),
    ]);
    const result = await port.loadMarketRefreshRuns(actor, {
      before: ids.other,
      limit: 2,
    });
    expect(door(execute)).toBe("private.load_market_refresh_runs");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.other,
      2,
    ]);
    expect(result).toMatchObject({ hasMore: true, outcome: "loaded" });
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(result.runs[0]).toEqual({
      counts: countsJson,
      deadlineAt: new Date("2026-11-29T02:50:00.000Z"),
      endedAt: new Date("2026-11-29T02:00:00.000Z"),
      estimate: {
        companyCount: 5,
        estimatedMicroUsd: 35_000,
        newsTaskCount: 0,
        remainingMicroUsd: 50_000_000,
      },
      newsOutcome: "already_enqueued",
      requestId: ids.request,
      requestedAt: new Date("2026-11-29T00:50:00.000Z"),
      requestedByMemberId: ids.member,
      resultCode: null,
      startedAt: new Date("2026-11-29T01:00:00.000Z"),
      status: "completed",
      trigger: "manual",
    });
    expect(result.runs[1]).toMatchObject({ status: "running", endedAt: null });
  });

  it("sends no cursor for the newest page", async () => {
    const { execute, port } = repository([loaded([])]);
    await port.loadMarketRefreshRuns(actor, { before: null, limit: 50 });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      null,
      50,
    ]);
  });

  it.each(["invalid_request", "actor_forbidden"])(
    "reads %s",
    async (outcome) => {
      const { port } = repository([
        { hasMore: false, outcome, runsJson: null },
      ]);
      expect(
        await port.loadMarketRefreshRuns(actor, { before: null, limit: 5 }),
      ).toEqual({ outcome });
    },
  );

  it.each([
    ["a manual run with no Member", runJson({ requestedByMemberId: null })],
    ["a scheduled run with a Member", runJson({ trigger: "scheduled" })],
    ["a manual run with no estimate", runJson({ estimate: null })],
    ["a failed run with no code", runJson({ status: "failed" })],
    ["a completed run with a code", runJson({ resultCode: "deadline_passed" })],
    ["a made up code", runJson({ resultCode: "made_up", status: "failed" })],
    ["a queued run that started", runJson({ endedAt: null, status: "queued" })],
    ["a running run that ended", runJson({ status: "running" })],
    [
      "a run that ended before it started",
      runJson({ endedAt: "2026-11-29T00:30:00+00:00" }),
    ],
    [
      "a scheduled run that is queued",
      runJson({
        endedAt: null,
        estimate: null,
        requestedByMemberId: null,
        startedAt: null,
        status: "queued",
        trigger: "scheduled",
      }),
    ],
    ["a correlation id", { ...runJson(), correlationId: ids.correlation }],
    ["a job id", { ...runJson(), jobRunId: ids.job }],
    [
      "a negative count",
      runJson({ counts: { ...countsJson, signalsLost: -1 } }),
    ],
    [
      "spend over the bound",
      runJson({ counts: { ...countsJson, spendMicroUsd: 1_000_000_001 } }),
    ],
    ["an unknown news outcome", runJson({ newsOutcome: "made_up" })],
    ["a bad instant", runJson({ requestedAt: "yesterday" })],
  ])("refuses %s", async (_name, run) => {
    const { port } = repository([loaded([run])]);
    await expect(
      port.loadMarketRefreshRuns(actor, { before: null, limit: 5 }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a page over fifty, a failed page with a document and a bad page size", async () => {
    await expect(
      repository([
        loaded(Array.from({ length: 51 }, () => runJson())),
      ]).port.loadMarketRefreshRuns(actor, { before: null, limit: 5 }),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([
        { hasMore: false, outcome: "invalid_request", runsJson: [] },
      ]).port.loadMarketRefreshRuns(actor, { before: null, limit: 5 }),
    ).rejects.toThrow("database unavailable");
    const { execute, port } = repository([loaded([])]);
    for (const limit of [0, 51, 1.5]) {
      await expect(
        port.loadMarketRefreshRuns(actor, { before: null, limit }),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      port.loadMarketRefreshRuns(actor, { before: "x", limit: 5 }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("what a run changed", () => {
  const loaded = (document: unknown) => ({
    changesJson: document,
    outcome: "loaded",
  });

  it("calls the door and reads every list as facts", async () => {
    const { execute, port } = repository([loaded(changesJson())]);
    const result = await port.loadMarketRefreshChanges(actor, ids.request);
    expect(door(execute)).toBe("private.load_market_refresh_changes");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.request,
    ]);
    expect(result).toMatchObject({
      outcome: "loaded",
      thresholds: {
        headcountMinPercent: 10,
        headcountMinPeople: 5,
        opennessMinPoints: 10,
      },
      totals: { signals: 1 },
      truncated: { signals: false },
      window: {
        from: new Date("2026-11-29T01:00:00.000Z"),
        to: new Date("2026-11-29T02:00:00.000Z"),
      },
    });
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(result.facts.signals).toEqual([
      {
        change: "gained",
        companyName: "Acme Labs",
        marketCompanyId: ids.company,
        occurredAt: "2026-11-29T01:10:00.000Z",
        reason: "recorded",
        signalKind: "layoffs",
      },
    ]);
    expect(result.facts.headcountPairs[0]).toEqual({
      after: figures(130, "2026-10-01"),
      before: figures(100, "2026-09-20"),
      companyName: "Acme Labs",
      marketCompanyId: ids.company,
      occurredAt: "2026-10-01T12:00:00.000Z",
    });
    expect(result.facts.openness[0]).toMatchObject({ after: 60, before: null });
    expect(result.run.requestId).toBe(ids.request);
  });

  it("reads a run that has not started with no window and no rows", async () => {
    const empty = changesJson({
      companiesAdded: [],
      companiesDormant: [],
      fundingPairs: [],
      headcountPairs: [],
      openness: [],
      run: runJson({
        counts: { ...countsJson, companiesChecked: 0 },
        endedAt: null,
        newsOutcome: null,
        startedAt: null,
        status: "queued",
      }),
      signals: [],
      totals: {
        companiesAdded: 0,
        companiesDormant: 0,
        fundingPairs: 0,
        headcountPairs: 0,
        openness: 0,
        signals: 0,
      },
      window: { from: null, to: null },
    });
    const { port } = repository([loaded(empty)]);
    expect(
      await port.loadMarketRefreshChanges(actor, ids.request),
    ).toMatchObject({ outcome: "loaded", window: { from: null, to: null } });
  });

  it.each(["not_found", "actor_forbidden"])("reads %s", async (outcome) => {
    const { port } = repository([{ changesJson: null, outcome }]);
    expect(await port.loadMarketRefreshChanges(actor, ids.request)).toEqual({
      outcome,
    });
  });

  const long = (length: number) =>
    Array.from({ length }, () => ({ ...pairJson }));

  it("accepts a list cut at its limit and refuses one that lies about it", async () => {
    const cut = changesJson({
      fundingPairs: long(500),
      totals: {
        companiesAdded: 1,
        companiesDormant: 1,
        fundingPairs: 700,
        headcountPairs: 1,
        openness: 1,
        signals: 1,
      },
      truncated: {
        companiesAdded: false,
        companiesDormant: false,
        fundingPairs: true,
        headcountPairs: false,
        openness: false,
        signals: false,
      },
    });
    expect(
      await repository([loaded(cut)]).port.loadMarketRefreshChanges(
        actor,
        ids.request,
      ),
    ).toMatchObject({
      outcome: "loaded",
      totals: { fundingPairs: 700 },
      truncated: { fundingPairs: true },
    });
    for (const lie of [
      {
        ...cut,
        truncated: { ...(cut.truncated as object), fundingPairs: false },
      },
      { ...cut, totals: { ...(cut.totals as object), fundingPairs: 400 } },
      { ...cut, fundingPairs: long(501) },
    ]) {
      await expect(
        repository([loaded(lie)]).port.loadMarketRefreshChanges(
          actor,
          ids.request,
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it.each([
    ["an extra key", { ...changesJson(), extra: [] }],
    ["a missing list", withoutKey(changesJson(), "openness")],
    [
      "a window that is not the run's",
      changesJson({
        window: {
          from: "2026-11-29T01:00:00+00:00",
          to: "2026-11-29T03:00:00+00:00",
        },
      }),
    ],
    [
      "a total below its list",
      changesJson({
        totals: {
          companiesAdded: 1,
          companiesDormant: 1,
          fundingPairs: 0,
          headcountPairs: 1,
          openness: 1,
          signals: 1,
        },
      }),
    ],
    [
      "a total that is not the list when nothing was cut",
      changesJson({
        totals: {
          companiesAdded: 1,
          companiesDormant: 1,
          fundingPairs: 1,
          headcountPairs: 1,
          openness: 1,
          signals: 2,
        },
      }),
    ],
    [
      "a queued run with rows",
      changesJson({
        run: runJson({
          endedAt: null,
          newsOutcome: null,
          startedAt: null,
          status: "queued",
        }),
        window: { from: null, to: null },
      }),
    ],
    [
      "a threshold of zero",
      changesJson({
        thresholds: {
          headcountMinPercent: 0,
          headcountMinPeople: 5,
          opennessMinPoints: 10,
        },
      }),
    ],
    [
      "an unknown change",
      changesJson({
        signals: [
          {
            change: "flipped",
            companyName: "A",
            marketCompanyId: ids.company,
            occurredAt: "2026-11-29T01:10:00+00:00",
            reason: "recorded",
            signalKind: "layoffs",
          },
        ],
      }),
    ],
    [
      "a signal that names a person",
      changesJson({
        signals: [
          {
            change: "gained",
            companyName: "A",
            marketCompanyId: ids.company,
            occurredAt: "2026-11-29T01:10:00+00:00",
            reason: "recorded",
            signalKind: "layoffs",
            person: "Sam",
          },
        ],
      }),
    ],
    [
      "an unknown entry reason",
      changesJson({
        companiesAdded: [
          {
            companyName: "A",
            entryReason: "bought",
            marketCompanyId: ids.company,
            occurredAt: "2026-11-29T01:30:00+00:00",
          },
        ],
      }),
    ],
    [
      "a company with no name",
      changesJson({
        companiesDormant: [
          {
            companyName: "",
            marketCompanyId: ids.other,
            occurredAt: "2026-11-29T01:50:00+00:00",
          },
        ],
      }),
    ],
    [
      "a pair with no earlier figures",
      changesJson({ fundingPairs: [{ ...pairJson, before: null }] }),
    ],
    [
      "a pair figure of the wrong shape",
      changesJson({
        headcountPairs: [
          {
            ...pairJson,
            after: { ...figures(130, "2026-10-01"), headcount: 0 },
          },
        ],
      }),
    ],
    [
      "a round token that is no token",
      changesJson({
        headcountPairs: [
          {
            ...pairJson,
            after: {
              ...figures(130, "2026-10-01"),
              lastRoundToken: "Series A",
            },
          },
        ],
      }),
    ],
    [
      "an openness score below zero",
      changesJson({
        openness: [
          {
            after: -1,
            before: null,
            companyName: "A",
            marketCompanyId: ids.company,
            occurredAt: "2026-11-29T01:15:00+00:00",
          },
        ],
      }),
    ],
    [
      "a day that does not exist",
      changesJson({
        headcountPairs: [{ ...pairJson, before: figures(100, "2026-13-01") }],
      }),
    ],
  ])("refuses %s", async (_name, document) => {
    await expect(
      repository([loaded(document)]).port.loadMarketRefreshChanges(
        actor,
        ids.request,
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a failed answer with a document and a malformed id", async () => {
    await expect(
      repository([
        { changesJson: changesJson(), outcome: "not_found" },
      ]).port.loadMarketRefreshChanges(actor, ids.request),
    ).rejects.toThrow("database unavailable");
    const { execute, port } = repository([loaded(changesJson())]);
    await expect(port.loadMarketRefreshChanges(actor, "x")).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("opening the scheduled run and reading the active one", () => {
  it("calls the open door and reads each outcome", async () => {
    for (const outcome of ["opened", "already_open"]) {
      const { execute, port } = repository([
        { outcome, requestId: ids.request, waitUntil: null },
      ]);
      expect(await port.openScheduledMarketRefresh(ids.correlation)).toEqual({
        outcome,
        requestId: ids.request,
      });
      expect(door(execute)).toBe("private.open_scheduled_market_refresh");
      expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.correlation]);
    }
    expect(
      await repository([
        {
          outcome: "manual_running",
          requestId: ids.request,
          waitUntil: "2026-11-29T02:00:00+00:00",
        },
      ]).port.openScheduledMarketRefresh(ids.correlation),
    ).toEqual({
      outcome: "manual_running",
      requestId: ids.request,
      waitUntil: "2026-11-29T02:00:00.000Z",
    });
    expect(
      await repository([
        { outcome: "invalid_request", requestId: null, waitUntil: null },
      ]).port.openScheduledMarketRefresh(ids.correlation),
    ).toEqual({ outcome: "invalid_request" });
  });

  it.each([
    [
      "an opened run that waits",
      {
        outcome: "opened",
        requestId: ids.request,
        waitUntil: "2026-11-29T02:00:00+00:00",
      },
    ],
    [
      "a manual run with no wait",
      { outcome: "manual_running", requestId: ids.request, waitUntil: null },
    ],
    [
      "an invalid request with an id",
      { outcome: "invalid_request", requestId: ids.request, waitUntil: null },
    ],
    [
      "an unknown outcome",
      { outcome: "made_up", requestId: ids.request, waitUntil: null },
    ],
  ])("refuses %s", async (_name, row) => {
    await expect(
      repository([row]).port.openScheduledMarketRefresh(ids.correlation),
    ).rejects.toThrow("database unavailable");
  });

  it("reads the active run and its absence", async () => {
    const { execute, port } = repository([
      {
        deadlineAt: "2026-11-29T02:00:00+00:00",
        outcome: "active",
        requestId: ids.request,
        trigger: "manual",
      },
    ]);
    expect(await port.loadActiveMarketRefresh()).toEqual({
      deadlineAt: "2026-11-29T02:00:00.000Z",
      outcome: "active",
      requestId: ids.request,
      trigger: "manual",
    });
    expect(door(execute)).toBe("private.load_active_market_refresh");
    expect(
      await repository([
        { deadlineAt: null, outcome: "none", requestId: null, trigger: null },
      ]).port.loadActiveMarketRefresh(),
    ).toEqual({ outcome: "none" });
    for (const row of [
      {
        deadlineAt: null,
        outcome: "active",
        requestId: ids.request,
        trigger: "manual",
      },
      {
        deadlineAt: "2026-11-29T02:00:00+00:00",
        outcome: "none",
        requestId: null,
        trigger: null,
      },
      {
        deadlineAt: "2026-11-29T02:00:00+00:00",
        outcome: "active",
        requestId: ids.request,
        trigger: "other",
      },
    ]) {
      await expect(
        repository([row]).port.loadActiveMarketRefresh(),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("claiming, queuing, progress, settling and dead-lettering", () => {
  it("claims a run and reads each outcome", async () => {
    const { execute, port } = repository([
      {
        deadlineAt: "2026-11-29T02:00:00+00:00",
        outcome: "claimed",
        requestId: ids.request,
        trigger: "scheduled",
        wasReplayed: true,
      },
    ]);
    expect(await port.claimMarketRefreshRequest(ids.job)).toEqual({
      deadlineAt: "2026-11-29T02:00:00.000Z",
      outcome: "claimed",
      requestId: ids.request,
      trigger: "scheduled",
      wasReplayed: true,
    });
    expect(door(execute)).toBe("private.claim_market_refresh_request");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.job]);
    for (const outcome of ["stale", "not_found"]) {
      expect(
        await repository([
          {
            deadlineAt: null,
            outcome,
            requestId: null,
            trigger: null,
            wasReplayed: false,
          },
        ]).port.claimMarketRefreshRequest(ids.job),
      ).toEqual({ outcome });
    }
    await expect(
      repository([
        {
          deadlineAt: null,
          outcome: "stale",
          requestId: ids.request,
          trigger: null,
          wasReplayed: false,
        },
      ]).port.claimMarketRefreshRequest(ids.job),
    ).rejects.toThrow("database unavailable");
    await expect(
      repository([]).port.claimMarketRefreshRequest("x"),
    ).rejects.toThrow("database unavailable");
  });

  it("queues snapshots and reads each outcome", async () => {
    const { execute, port } = repository([
      {
        capDeferredCount: 1,
        hasMore: false,
        outcome: "queued",
        queuedCount: 2,
      },
    ]);
    expect(await port.queueMarketRefreshSnapshots(ids.job, 250)).toEqual({
      capDeferredCount: 1,
      hasMore: false,
      outcome: "queued",
      queuedCount: 2,
    });
    expect(door(execute)).toBe("private.queue_market_refresh_snapshots");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.job, 250]);
    for (const outcome of ["already_queued", "stale", "invalid_request"]) {
      expect(
        await repository([
          { capDeferredCount: 0, hasMore: false, outcome, queuedCount: 0 },
        ]).port.queueMarketRefreshSnapshots(ids.job, 1),
      ).toEqual({ outcome });
    }
    for (const row of [
      { capDeferredCount: 1, hasMore: true, outcome: "queued", queuedCount: 1 },
      {
        capDeferredCount: 0,
        hasMore: false,
        outcome: "queued",
        queuedCount: 251,
      },
      { capDeferredCount: 0, hasMore: false, outcome: "stale", queuedCount: 1 },
      {
        capDeferredCount: 0,
        hasMore: true,
        outcome: "already_queued",
        queuedCount: 0,
      },
    ]) {
      await expect(
        repository([row]).port.queueMarketRefreshSnapshots(ids.job, 1),
      ).rejects.toThrow("database unavailable");
    }
    for (const batch of [0, 251, 1.5]) {
      await expect(
        repository([]).port.queueMarketRefreshSnapshots(ids.job, batch),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("queues the news and reads each outcome", async () => {
    const { execute, port } = repository([
      { companyTasks: 5, industryTasks: 2, outcome: "queued" },
    ]);
    expect(
      await port.queueMarketRefreshNews(ids.job, ids.correlation, true),
    ).toEqual({ companyTasks: 5, industryTasks: 2, outcome: "queued" });
    expect(door(execute)).toBe("private.queue_market_refresh_news");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.job,
      ids.correlation,
      true,
    ]);
    for (const outcome of [
      "already_enqueued",
      "prompt_unavailable",
      "nothing_to_research",
      "configuration_unavailable",
    ]) {
      expect(
        await repository([
          { companyTasks: 0, industryTasks: 0, outcome },
        ]).port.queueMarketRefreshNews(ids.job, ids.correlation, false),
      ).toEqual({ companyTasks: 0, industryTasks: 0, outcome });
    }
    expect(
      await repository([
        { companyTasks: 0, industryTasks: 0, outcome: "stale" },
      ]).port.queueMarketRefreshNews(ids.job, ids.correlation, true),
    ).toEqual({ outcome: "stale" });
    for (const row of [
      { companyTasks: 0, industryTasks: 0, outcome: "queued" },
      { companyTasks: 1, industryTasks: 0, outcome: "already_enqueued" },
      { companyTasks: 601, industryTasks: 0, outcome: "queued" },
      { companyTasks: 0, industryTasks: 0, outcome: "made_up" },
    ]) {
      await expect(
        repository([row]).port.queueMarketRefreshNews(
          ids.job,
          ids.correlation,
          true,
        ),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      repository([]).port.queueMarketRefreshNews(
        ids.job,
        ids.correlation,
        "yes" as unknown as boolean,
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("reads progress", async () => {
    const { execute, port } = repository([
      {
        deadlinePassed: false,
        newsQueueDone: true,
        outcome: "read",
        pendingNewsTasks: 7,
        pendingSnapshotJobs: 2,
        snapshotQueueDone: true,
        status: "running",
        trigger: "manual",
      },
    ]);
    expect(await port.readMarketRefreshRequestProgress(ids.job)).toEqual({
      deadlinePassed: false,
      newsQueueDone: true,
      outcome: "read",
      pendingNewsTasks: 7,
      pendingSnapshotJobs: 2,
      snapshotQueueDone: true,
      status: "running",
      trigger: "manual",
    });
    expect(door(execute)).toBe("private.read_market_refresh_request_progress");
    const none = {
      deadlinePassed: false,
      newsQueueDone: false,
      outcome: "not_found",
      pendingNewsTasks: 0,
      pendingSnapshotJobs: 0,
      snapshotQueueDone: false,
      status: null,
      trigger: null,
    };
    expect(
      await repository([none]).port.readMarketRefreshRequestProgress(ids.job),
    ).toEqual({ outcome: "not_found" });
    for (const row of [
      { ...none, pendingNewsTasks: 1 },
      { ...none, status: "running" },
      { ...none, outcome: "read", status: "made_up", trigger: "manual" },
      { ...none, outcome: "read", status: "running", trigger: null },
    ]) {
      await expect(
        repository([row]).port.readMarketRefreshRequestProgress(ids.job),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("settles a run and reads each outcome", async () => {
    const { execute, port } = repository([
      { outcome: "settled", status: "stopped_at_cap" },
    ]);
    expect(await port.settleMarketRefreshRequest(ids.job, null)).toEqual({
      outcome: "settled",
      status: "stopped_at_cap",
    });
    expect(door(execute)).toBe("private.settle_market_refresh_request");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.job, null]);
    await repository([{ outcome: "unchanged", status: "queued" }])
      .port.settleMarketRefreshRequest(ids.job, "deadline_passed")
      .then((result) =>
        expect(result).toEqual({ outcome: "unchanged", status: "queued" }),
      );
    for (const outcome of ["not_found", "invalid_request"]) {
      expect(
        await repository([
          { outcome, status: null },
        ]).port.settleMarketRefreshRequest(ids.job, null),
      ).toEqual({ outcome });
    }
    for (const row of [
      { outcome: "settled", status: "running" },
      { outcome: "settled", status: null },
      { outcome: "not_found", status: "running" },
      { outcome: "made_up", status: null },
    ]) {
      await expect(
        repository([row]).port.settleMarketRefreshRequest(ids.job, null),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      repository([]).port.settleMarketRefreshRequest(
        ids.job,
        "retries_exhausted" as unknown as "deadline_passed",
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("dead-letters a run and reads each outcome", async () => {
    for (const outcome of ["dead_lettered", "replayed", "not_found"]) {
      const { execute, port } = repository([{ outcome }]);
      expect(await port.deadLetterMarketRefreshRequest(ids.job)).toEqual({
        outcome,
      });
      expect(door(execute)).toBe("private.dead_letter_market_refresh_request");
    }
    await expect(
      repository([{ outcome: "busy" }]).port.deadLetterMarketRefreshRequest(
        ids.job,
      ),
    ).rejects.toThrow("database unavailable");
  });
});

describe("the market refresh runtime guards", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the four Member doors to the web runtime only", async () => {
    prisma.query.mockResolvedValueOnce([
      { estimateJson: null, outcome: "actor_forbidden" },
    ]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(web.estimateMarketRefresh(actor)).resolves.toEqual({
      outcome: "actor_forbidden",
    });
    await expect(
      web.openScheduledMarketRefresh(ids.correlation),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(web.loadActiveMarketRefresh()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(web.claimMarketRefreshRequest(ids.job)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await web.close();
    for (const call of [
      () => web.estimateMarketRefresh(actor),
      () =>
        web.requestMarketRefresh(actor, {
          correlationId: ids.correlation,
          idempotencyKey: ids.key,
        }),
      () => web.loadMarketRefreshRuns(actor, { before: null, limit: 5 }),
      () => web.loadMarketRefreshChanges(actor, ids.request),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).toHaveBeenCalledOnce();
  });

  it("serves the eight job doors to the worker runtime only", async () => {
    prisma.query.mockResolvedValueOnce([{ outcome: "replayed" }]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.deadLetterMarketRefreshRequest(ids.job),
    ).resolves.toEqual({ outcome: "replayed" });
    await expect(worker.estimateMarketRefresh(actor)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(
      worker.loadMarketRefreshRuns(actor, { before: null, limit: 5 }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    for (const call of [
      () => worker.openScheduledMarketRefresh(ids.correlation),
      () => worker.loadActiveMarketRefresh(),
      () => worker.claimMarketRefreshRequest(ids.job),
      () => worker.queueMarketRefreshSnapshots(ids.job, 1),
      () => worker.queueMarketRefreshNews(ids.job, ids.correlation, true),
      () => worker.readMarketRefreshRequestProgress(ids.job),
      () => worker.settleMarketRefreshRequest(ids.job, null),
      () => worker.deadLetterMarketRefreshRequest(ids.job),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).toHaveBeenCalledOnce();
  });
});
