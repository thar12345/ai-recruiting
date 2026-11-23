// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(
  () => [] as { fields: Record<string, unknown>; message: string }[],
);
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import type {
  EnqueueMarketDataRefreshPortResult,
  MarketDataRefreshPort,
} from "@provena/application";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createEnqueueMarketDataRefresh,
  marketDataRefreshSchedule,
} from "./enqueue-market-data-refresh";

const correlation = "00000000-0000-4000-8000-000000000c01";

const queued = (
  change: Partial<
    Extract<EnqueueMarketDataRefreshPortResult, { outcome: "queued" }>
  > = {},
): EnqueueMarketDataRefreshPortResult => ({
  capDeferredCount: 0,
  dormantedCount: 0,
  hasMore: false,
  outcome: "queued",
  queuedCount: 12,
  revivedCount: 0,
  runDate: "2026-11-23",
  trackingOutcome: "already_settled",
  ...change,
});

function database(
  ...answers: readonly EnqueueMarketDataRefreshPortResult[]
): MarketDataRefreshPort {
  const enqueue = vi.fn<MarketDataRefreshPort["enqueueMarketDataRefresh"]>();
  for (const answer of answers) enqueue.mockResolvedValueOnce(answer);
  enqueue.mockResolvedValue(queued());
  return { enqueueMarketDataRefresh: enqueue };
}

function workflow(store: MarketDataRefreshPort, available = true) {
  const fn = createEnqueueMarketDataRefresh(
    new Inngest({ id: "enqueue-market-data-refresh-test", isDev: true }),
    store,
    available,
    { correlationId: () => correlation },
  );
  return new InngestTestEngine({ function: fn });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };

beforeEach(() => {
  logged.length = 0;
});

describe("enqueue the daily market company lookups", () => {
  it("declares one run at a time, three crash retries and a daily cron at 03:37 UTC", () => {
    const fn = createEnqueueMarketDataRefresh(
      new Inngest({ id: "enqueue-market-data-refresh-test", isDev: true }),
      database(),
      true,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { cron?: string; event?: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("enqueue-market-data-refresh-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual({ limit: 1 });
    expect(options.triggers).toEqual([{ cron: "CRON_TZ=UTC 37 3 * * *" }]);
    expect(marketDataRefreshSchedule).toBe("CRON_TZ=UTC 37 3 * * *");
  });

  it("queues the day in one call and returns counts only", async () => {
    const store = database(
      queued({
        capDeferredCount: 2,
        dormantedCount: 1,
        queuedCount: 40,
        revivedCount: 3,
        trackingOutcome: "settled",
      }),
    );
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      capDeferredCount: 2,
      dormantedCount: 1,
      hasMore: false,
      outcome: "queued",
      queuedCount: 40,
      revivedCount: 3,
      trackingOutcome: "settled",
    });
    expect(store.enqueueMarketDataRefresh).toHaveBeenCalledTimes(1);
    expect(store.enqueueMarketDataRefresh).toHaveBeenCalledWith({
      batchSize: 250,
      correlationId: correlation,
    });
    expect(Object.keys(result.state)).toHaveLength(2);
    assertNoPersonalData("market data refresh result", result.result);
    assertNoPersonalData("market data refresh logs", logged);
    expect(logged).toEqual([
      {
        fields: {
          call: 0,
          cap_deferred_count: 2,
          dormanted_count: 1,
          has_more: false,
          outcome: "queued",
          queued_count: 40,
          revived_count: 3,
          tracking_outcome: "settled",
        },
        message: "market_data_refresh_queued",
      },
    ]);
  });

  it("calls again while the door has more, with the same correlation id, and adds the counts up", async () => {
    const store = database(
      queued({
        capDeferredCount: 0,
        dormantedCount: 2,
        hasMore: true,
        queuedCount: 250,
        revivedCount: 1,
        trackingOutcome: "settled",
      }),
      queued({
        hasMore: true,
        queuedCount: 250,
        trackingOutcome: "already_settled",
      }),
      queued({
        capDeferredCount: 4,
        queuedCount: 30,
        trackingOutcome: "already_settled",
      }),
    );
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      capDeferredCount: 4,
      dormantedCount: 2,
      hasMore: false,
      outcome: "queued",
      queuedCount: 530,
      revivedCount: 1,
      trackingOutcome: "settled",
    });
    expect(
      vi
        .mocked(store.enqueueMarketDataRefresh)
        .mock.calls.map(([command]) => command),
    ).toEqual([
      { batchSize: 250, correlationId: correlation },
      { batchSize: 250, correlationId: correlation },
      { batchSize: 250, correlationId: correlation },
    ]);
    expect(Object.keys(result.state)).toHaveLength(4);
  });

  it("answers already enqueued without queueing anything again", async () => {
    const store = database({
      outcome: "already_enqueued",
      runDate: "2026-11-23",
    });
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.result).toEqual({
      capDeferredCount: 0,
      dormantedCount: 0,
      hasMore: false,
      outcome: "already_enqueued",
      queuedCount: 0,
      revivedCount: 0,
      trackingOutcome: null,
    });
    expect(store.enqueueMarketDataRefresh).toHaveBeenCalledTimes(1);
  });

  it("reports an invalid request instead of hiding it", async () => {
    const store = database({ outcome: "invalid_request" });
    const result = await workflow(store).execute({ events: [cronEvent] });
    expect(result.result).toMatchObject({
      outcome: "invalid_request",
      queuedCount: 0,
    });
  });

  it("stops after thirty calls and says there is more", async () => {
    const store = database();
    vi.mocked(store.enqueueMarketDataRefresh).mockResolvedValue(
      queued({ hasMore: true, queuedCount: 250 }),
    );
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(store.enqueueMarketDataRefresh).toHaveBeenCalledTimes(30);
    expect(result.result).toMatchObject({
      hasMore: true,
      outcome: "queued",
      queuedCount: 7_500,
    });
  });

  it("returns configuration unavailable, and calls no door, without the gate and the key", async () => {
    const store = database();
    const result = await workflow(store, false).execute({
      events: [cronEvent],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "configuration_unavailable" });
    expect(store.enqueueMarketDataRefresh).not.toHaveBeenCalled();
    expect(Object.keys(result.state)).toHaveLength(0);
    expect(logged).toEqual([
      {
        fields: { outcome: "configuration_unavailable" },
        message: "market_data_refresh_unavailable",
      },
    ]);
  });
});
