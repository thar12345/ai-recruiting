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

import type {
  CompleteMarketCompanyRefreshCommand,
  MarketCompanySnapshotRecord,
} from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import {
  createMarketCompanyRefreshWorkerRepository,
  createMarketDataRefreshRepository,
  type MarketCompanyRefreshQueryExecutor,
} from "../src/market-company-refresh-repository.ts";

const ids = {
  claimToken: "22222222-2222-4222-8222-222222222222",
  company: "55555555-5555-4555-8555-555555555555",
  correlation: "33333333-3333-4333-8333-333333333333",
  job: "11111111-1111-4111-8111-111111111111",
  snapshot: "77777777-7777-4777-8777-777777777777",
};
const error = () => new Error("database unavailable");

function workerRepository(rows: unknown) {
  const execute = vi
    .fn<MarketCompanyRefreshQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createMarketCompanyRefreshWorkerRepository(execute, error),
  };
}
function dailyRepository(rows: unknown) {
  const execute = vi
    .fn<MarketCompanyRefreshQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createMarketDataRefreshRepository(execute, error),
  };
}

const sql = (
  execute: ReturnType<typeof vi.fn<MarketCompanyRefreshQueryExecutor>>,
) => {
  const [strings, ...values] = execute.mock.calls[0]!;
  return { text: strings.join("?"), values };
};

describe("the daily door", () => {
  const command = { batchSize: 250, correlationId: ids.correlation };
  const queuedRow = (change: Record<string, unknown> = {}) => ({
    capDeferredCount: 2,
    dormantedCount: 1,
    hasMore: true,
    outcome: "queued",
    queuedCount: 250,
    revivedCount: 3,
    runDate: "2026-11-23",
    trackingOutcome: "settled",
    ...change,
  });
  const otherRow = (outcome: string, change: Record<string, unknown> = {}) => ({
    capDeferredCount: 0,
    dormantedCount: 0,
    hasMore: false,
    outcome,
    queuedCount: 0,
    revivedCount: 0,
    runDate: outcome === "already_enqueued" ? "2026-11-23" : null,
    trackingOutcome: null,
    ...change,
  });

  it("queues a batch and reads what it did", async () => {
    const { execute, port } = dailyRepository([queuedRow()]);
    expect(
      await port.enqueueMarketDataRefresh({
        batchSize: 250,
        correlationId: ids.correlation.toUpperCase(),
      }),
    ).toEqual({
      capDeferredCount: 2,
      dormantedCount: 1,
      hasMore: true,
      outcome: "queued",
      queuedCount: 250,
      revivedCount: 3,
      runDate: "2026-11-23",
      trackingOutcome: "settled",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.enqueue_market_data_refresh(");
    expect(text).toContain('queued.run_date::pg_catalog.text as "runDate"');
    expect(values).toEqual([250, ids.correlation]);
  });

  it("reads a pass that was already settled and the final batch", async () => {
    expect(
      await dailyRepository([
        queuedRow({
          capDeferredCount: 0,
          dormantedCount: 0,
          hasMore: false,
          queuedCount: 0,
          revivedCount: 0,
          trackingOutcome: "already_settled",
        }),
      ]).port.enqueueMarketDataRefresh(command),
    ).toMatchObject({
      hasMore: false,
      outcome: "queued",
      trackingOutcome: "already_settled",
    });
  });

  it("reads already enqueued and invalid request", async () => {
    expect(
      await dailyRepository([
        otherRow("already_enqueued"),
      ]).port.enqueueMarketDataRefresh(command),
    ).toEqual({ outcome: "already_enqueued", runDate: "2026-11-23" });
    expect(
      await dailyRepository([
        otherRow("invalid_request"),
      ]).port.enqueueMarketDataRefresh(command),
    ).toEqual({ outcome: "invalid_request" });
  });

  it("refuses a result it was not written for", async () => {
    for (const row of [
      queuedRow({ outcome: "elsewhere" }),
      queuedRow({ runDate: null }),
      queuedRow({ runDate: "23 November 2026" }),
      queuedRow({ runDate: new Date(0) }),
      queuedRow({ trackingOutcome: null }),
      queuedRow({ trackingOutcome: "later" }),
      queuedRow({ queuedCount: 251 }),
      queuedRow({ queuedCount: -1 }),
      queuedRow({ hasMore: "yes" }),
      queuedRow({ revivedCount: 1.5 }),
      { ...queuedRow(), extra: 1 },
      otherRow("already_enqueued", { queuedCount: 1 }),
      otherRow("already_enqueued", { hasMore: true }),
      otherRow("already_enqueued", { trackingOutcome: "settled" }),
      otherRow("already_enqueued", { runDate: null }),
      otherRow("invalid_request", { runDate: "2026-11-23" }),
      otherRow("invalid_request", { dormantedCount: 1 }),
    ]) {
      await expect(
        dailyRepository([row]).port.enqueueMarketDataRefresh(command),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      dailyRepository([]).port.enqueueMarketDataRefresh(command),
    ).rejects.toThrow("database unavailable");
    await expect(
      dailyRepository([queuedRow(), queuedRow()]).port.enqueueMarketDataRefresh(
        command,
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("sends nothing for a batch or an identifier the door would refuse", async () => {
    const refused = dailyRepository([queuedRow()]);
    for (const refusal of [
      { batchSize: 0, correlationId: ids.correlation },
      { batchSize: 251, correlationId: ids.correlation },
      { batchSize: 1.5, correlationId: ids.correlation },
      { batchSize: 10, correlationId: "nope" },
      { batchSize: 10, correlationId: "" },
    ]) {
      await expect(
        refused.port.enqueueMarketDataRefresh(refusal),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("claim", () => {
  const claimRow = (change: Record<string, unknown> = {}) => ({
    claimToken: ids.claimToken,
    exaCompanyId: "exa-synthetic",
    leaseExpiresAt: new Date("2026-11-23T12:11:00.123Z"),
    marketCompanyId: ids.company,
    outcome: "claimed",
    queryText: "Synthetic Co synthetic.example",
    refreshBucket: "2026-11-23",
    ...change,
  });
  const emptyClaim = (
    outcome: string,
    change: Record<string, unknown> = {},
  ) => ({
    claimToken: null,
    exaCompanyId: null,
    leaseExpiresAt: null,
    marketCompanyId: null,
    outcome,
    queryText: null,
    refreshBucket: null,
    ...change,
  });

  it("claims the job and reads the company, the text and the day", async () => {
    const { execute, port } = workerRepository([claimRow()]);
    expect(await port.claimMarketCompanyRefresh(ids.job.toUpperCase())).toEqual(
      {
        claimToken: ids.claimToken,
        exaCompanyId: "exa-synthetic",
        leaseExpiresAt: "2026-11-23T12:11:00.123Z",
        marketCompanyId: ids.company,
        outcome: "claimed",
        queryText: "Synthetic Co synthetic.example",
        refreshBucket: "2026-11-23",
      },
    );
    const { text, values } = sql(execute);
    expect(text).toContain("from private.claim_market_company_refresh(");
    expect(text).toContain(
      'claimed.refresh_bucket::pg_catalog.text as "refreshBucket"',
    );
    expect(values).toEqual([ids.job]);
  });

  it("reads busy with the lease end, stale, not found and interrupted", async () => {
    expect(
      await workerRepository([
        emptyClaim("busy", {
          leaseExpiresAt: new Date("2026-11-23T12:11:00.000Z"),
        }),
      ]).port.claimMarketCompanyRefresh(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found", "interrupted"] as const) {
      expect(
        await workerRepository([
          emptyClaim(outcome),
        ]).port.claimMarketCompanyRefresh(ids.job),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome, a bad key, a bad company text and a half-filled refusal", async () => {
    for (const row of [
      claimRow({ outcome: "elsewhere" }),
      claimRow({ claimToken: "not-a-uuid" }),
      claimRow({ leaseExpiresAt: "2026-11-23T12:11:00.000Z" }),
      claimRow({ exaCompanyId: "" }),
      claimRow({ exaCompanyId: "x".repeat(65) }),
      claimRow({ queryText: "" }),
      claimRow({ queryText: "x".repeat(201) }),
      claimRow({ refreshBucket: "tomorrow" }),
      claimRow({ refreshBucket: null }),
      claimRow({ marketCompanyId: null }),
      { ...claimRow(), extra: 1 },
      emptyClaim("stale", { claimToken: ids.claimToken }),
      emptyClaim("stale", { exaCompanyId: "exa-synthetic" }),
      emptyClaim("stale", { queryText: "text" }),
      emptyClaim("interrupted", { refreshBucket: "2026-11-23" }),
      emptyClaim("not_found", { leaseExpiresAt: new Date(0) }),
      emptyClaim("busy"),
    ]) {
      await expect(
        workerRepository([row]).port.claimMarketCompanyRefresh(ids.job),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      workerRepository([]).port.claimMarketCompanyRefresh(ids.job),
    ).rejects.toThrow("database unavailable");
  });

  it("sends nothing for an identifier that is not one", async () => {
    const refused = workerRepository([claimRow()]);
    await expect(
      refused.port.claimMarketCompanyRefresh("nope"),
    ).rejects.toThrow("database unavailable");
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("begin", () => {
  const command = { claimToken: ids.claimToken, jobRunId: ids.job };

  it("reads the snapshot an admitted lookup wrote", async () => {
    const { execute, port } = workerRepository([
      { outcome: "admitted", snapshotId: ids.snapshot },
    ]);
    expect(
      await port.beginMarketCompanyRefresh({
        claimToken: ids.claimToken.toUpperCase(),
        jobRunId: ids.job.toUpperCase(),
      }),
    ).toEqual({ outcome: "admitted", snapshotId: ids.snapshot });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.begin_market_company_refresh(");
    expect(values).toEqual([ids.job, ids.claimToken]);
  });

  it("reads every refusal with no snapshot", async () => {
    for (const outcome of [
      "already_dispatched",
      "cap_reached",
      "expired",
      "provider_refused_today",
      "stale",
      "invalid_request",
    ] as const) {
      expect(
        await workerRepository([
          { outcome, snapshotId: null },
        ]).port.beginMarketCompanyRefresh(command),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome, a snapshot with a refusal and an admission without one", async () => {
    for (const row of [
      { outcome: "elsewhere", snapshotId: null },
      { outcome: "admitted", snapshotId: null },
      { outcome: "admitted", snapshotId: "not-a-uuid" },
      { outcome: "cap_reached", snapshotId: ids.snapshot },
      { outcome: "admitted", snapshotId: ids.snapshot, extra: 1 },
    ]) {
      await expect(
        workerRepository([row]).port.beginMarketCompanyRefresh(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends nothing for an identifier that is not one", async () => {
    const refused = workerRepository([
      { outcome: "admitted", snapshotId: ids.snapshot },
    ]);
    for (const refusal of [
      { ...command, jobRunId: "nope" },
      { ...command, claimToken: "nope" },
    ]) {
      await expect(
        refused.port.beginMarketCompanyRefresh(refusal),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("complete", () => {
  const record = (
    change: Partial<MarketCompanySnapshotRecord> = {},
  ): MarketCompanySnapshotRecord => ({
    costMicroUsd: 6_500,
    costReported: true,
    errorCode: null,
    fundingTotalUsd: 5_000_000,
    headcount: 120,
    lastRoundOn: "2026-06-01",
    lastRoundToken: "series_b",
    matched: true,
    status: "observed",
    ...change,
  });
  const command = (
    change: Partial<MarketCompanySnapshotRecord> = {},
    release = false,
  ): CompleteMarketCompanyRefreshCommand => ({
    claimToken: ids.claimToken,
    jobRunId: ids.job,
    record: record(change),
    release,
    snapshotId: ids.snapshot,
  });

  it("sends every operand of an observed answer in the door's order", async () => {
    const { execute, port } = workerRepository([{ outcome: "recorded" }]);
    expect(
      await port.completeMarketCompanyRefresh({
        ...command(),
        claimToken: ids.claimToken.toUpperCase(),
        jobRunId: ids.job.toUpperCase(),
        snapshotId: ids.snapshot.toUpperCase(),
      }),
    ).toEqual({ outcome: "recorded" });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.complete_market_company_refresh(");
    expect(values).toEqual([
      ids.job,
      ids.claimToken,
      ids.snapshot,
      "observed",
      true,
      120,
      5_000_000,
      "series_b",
      "2026-06-01",
      6_500,
      true,
      null,
      false,
    ]);
  });

  it("sends a miss, an unknown answer, an error and a release", async () => {
    const miss = workerRepository([{ outcome: "recorded" }]);
    await miss.port.completeMarketCompanyRefresh(
      command({
        fundingTotalUsd: null,
        headcount: null,
        lastRoundOn: null,
        lastRoundToken: null,
        matched: false,
      }),
    );
    expect(sql(miss.execute).values.slice(3, 9)).toEqual([
      "observed",
      false,
      null,
      null,
      null,
      null,
    ]);
    const unknown = workerRepository([{ outcome: "recorded" }]);
    await unknown.port.completeMarketCompanyRefresh(
      command({
        costMicroUsd: 7_000,
        costReported: false,
        errorCode: "provider_timeout",
        fundingTotalUsd: null,
        headcount: null,
        lastRoundOn: null,
        lastRoundToken: null,
        matched: null,
        status: "uncertain",
      }),
    );
    expect(sql(unknown.execute).values.slice(3)).toEqual([
      "uncertain",
      null,
      null,
      null,
      null,
      null,
      7_000,
      false,
      "provider_timeout",
      false,
    ]);
    const released = workerRepository([{ outcome: "released" }]);
    expect(
      await released.port.completeMarketCompanyRefresh(
        command(
          {
            costMicroUsd: 0,
            costReported: false,
            errorCode: "provider_rate_limited",
            fundingTotalUsd: null,
            headcount: null,
            lastRoundOn: null,
            lastRoundToken: null,
            matched: null,
            status: "not_sent",
          },
          true,
        ),
      ),
    ).toEqual({ outcome: "released" });
    expect(sql(released.execute).values.at(-1)).toBe(true);
  });

  it("reads every outcome and refuses one it does not know", async () => {
    for (const outcome of [
      "recorded",
      "released",
      "unchanged",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await workerRepository([{ outcome }]).port.completeMarketCompanyRefresh(
          command(),
        ),
      ).toEqual({ outcome });
    }
    for (const row of [
      { outcome: "elsewhere" },
      { outcome: "recorded", extra: 1 },
      { outcome: null },
    ]) {
      await expect(
        workerRepository([row]).port.completeMarketCompanyRefresh(command()),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      workerRepository([]).port.completeMarketCompanyRefresh(command()),
    ).rejects.toThrow("database unavailable");
  });

  it("sends nothing for an operand the door would refuse", async () => {
    const refused = workerRepository([{ outcome: "recorded" }]);
    for (const refusal of [
      command({ status: "dispatching" as never }),
      command({ status: "bogus" as never }),
      command({ matched: "yes" as never }),
      command({ headcount: 0 }),
      command({ headcount: -1 }),
      command({ headcount: 10_000_001 }),
      command({ headcount: 1.5 }),
      command({ fundingTotalUsd: -1 }),
      command({ lastRoundToken: "Series A" }),
      command({ lastRoundOn: "June 2026" }),
      command({ costMicroUsd: -1 }),
      command({ costMicroUsd: 1_000_000_001 }),
      command({ costReported: null as never }),
      command({ errorCode: "lookup_interrupted" as never }),
      command({ errorCode: "elsewhere" as never }),
      { ...command(), claimToken: "nope" },
      { ...command(), jobRunId: "nope" },
      { ...command(), snapshotId: "nope" },
      { ...command(), release: null as never },
    ]) {
      await expect(
        refused.port.completeMarketCompanyRefresh(refusal),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("fail", () => {
  it("ends a job with a code the worker owns", async () => {
    const { execute, port } = workerRepository([{ outcome: "ended" }]);
    expect(
      await port.failMarketCompanyRefresh({
        claimToken: ids.claimToken.toUpperCase(),
        jobRunId: ids.job.toUpperCase(),
        release: false,
        resultCode: "configuration_unavailable",
      }),
    ).toEqual({ outcome: "ended" });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.fail_market_company_refresh(");
    expect(values).toEqual([
      ids.job,
      ids.claimToken,
      "configuration_unavailable",
      false,
    ]);
  });

  it("releases a job with no code and reads every outcome", async () => {
    const released = workerRepository([{ outcome: "released" }]);
    expect(
      await released.port.failMarketCompanyRefresh({
        claimToken: ids.claimToken,
        jobRunId: ids.job,
        release: true,
        resultCode: null,
      }),
    ).toEqual({ outcome: "released" });
    expect(sql(released.execute).values).toEqual([
      ids.job,
      ids.claimToken,
      null,
      true,
    ]);
    for (const outcome of [
      "ended",
      "released",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await workerRepository([{ outcome }]).port.failMarketCompanyRefresh({
          claimToken: ids.claimToken,
          jobRunId: ids.job,
          release: false,
          resultCode: "gate_unavailable",
        }),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome and sends nothing for a code or pair the door would refuse", async () => {
    await expect(
      workerRepository([
        { outcome: "elsewhere" },
      ]).port.failMarketCompanyRefresh({
        claimToken: ids.claimToken,
        jobRunId: ids.job,
        release: false,
        resultCode: "query_refused",
      }),
    ).rejects.toThrow("database unavailable");
    const refused = workerRepository([{ outcome: "ended" }]);
    for (const refusal of [
      {
        claimToken: ids.claimToken,
        jobRunId: ids.job,
        release: false,
        resultCode: "cap_reached" as never,
      },
      {
        claimToken: ids.claimToken,
        jobRunId: ids.job,
        release: false,
        resultCode: null,
      },
      {
        claimToken: ids.claimToken,
        jobRunId: ids.job,
        release: true,
        resultCode: "gate_unavailable" as const,
      },
      {
        claimToken: "nope",
        jobRunId: ids.job,
        release: false,
        resultCode: "gate_unavailable" as const,
      },
      {
        claimToken: ids.claimToken,
        jobRunId: "nope",
        release: false,
        resultCode: "gate_unavailable" as const,
      },
      {
        claimToken: ids.claimToken,
        jobRunId: ids.job,
        release: "no" as never,
        resultCode: "gate_unavailable" as const,
      },
    ]) {
      await expect(
        refused.port.failMarketCompanyRefresh(refusal),
      ).rejects.toThrow("database unavailable");
    }
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("dead letter", () => {
  it("reads every outcome, and the lease end of a busy one", async () => {
    const { execute, port } = workerRepository([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    expect(
      await port.deadLetterMarketCompanyRefresh(ids.job.toUpperCase()),
    ).toEqual({
      outcome: "dead_lettered",
    });
    const { text, values } = sql(execute);
    expect(text).toContain("from private.dead_letter_market_company_refresh(");
    expect(values).toEqual([ids.job]);
    for (const outcome of ["replayed", "not_found"] as const) {
      expect(
        await workerRepository([
          { outcome, retryAt: null },
        ]).port.deadLetterMarketCompanyRefresh(ids.job),
      ).toEqual({ outcome });
    }
    expect(
      await workerRepository([
        { outcome: "busy", retryAt: new Date("2026-11-23T12:11:00.000Z") },
      ]).port.deadLetterMarketCompanyRefresh(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" });
  });

  it("refuses an unknown outcome, a lease end that does not belong and a busy answer without one", async () => {
    for (const row of [
      { outcome: "elsewhere", retryAt: null },
      { outcome: "busy", retryAt: null },
      { outcome: "busy", retryAt: "2026-11-23T12:11:00.000Z" },
      { outcome: "dead_lettered", retryAt: new Date(0) },
      { outcome: "dead_lettered", retryAt: null, extra: 1 },
    ]) {
      await expect(
        workerRepository([row]).port.deadLetterMarketCompanyRefresh(ids.job),
      ).rejects.toThrow("database unavailable");
    }
    const refused = workerRepository([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    await expect(
      refused.port.deadLetterMarketCompanyRefresh("nope"),
    ).rejects.toThrow("database unavailable");
    expect(refused.execute).not.toHaveBeenCalled();
  });
});

describe("runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const command = { claimToken: ids.claimToken, jobRunId: ids.job };

  async function callEveryDoor(
    database: ReturnType<typeof createDatabase>,
  ): Promise<void> {
    for (const call of [
      () =>
        database.enqueueMarketDataRefresh({
          batchSize: 10,
          correlationId: ids.correlation,
        }),
      () => database.claimMarketCompanyRefresh(ids.job),
      () => database.beginMarketCompanyRefresh(command),
      () =>
        database.completeMarketCompanyRefresh({
          ...command,
          record: {
            costMicroUsd: 7_000,
            costReported: true,
            errorCode: null,
            fundingTotalUsd: null,
            headcount: null,
            lastRoundOn: null,
            lastRoundToken: null,
            matched: false,
            status: "observed",
          },
          release: false,
          snapshotId: ids.snapshot,
        }),
      () =>
        database.failMarketCompanyRefresh({
          ...command,
          release: false,
          resultCode: "gate_unavailable",
        }),
      () => database.deadLetterMarketCompanyRefresh(ids.job),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
  }

  it("keeps the six doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await callEveryDoor(database);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses the six doors on a closed handle", async () => {
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await callEveryDoor(worker);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
