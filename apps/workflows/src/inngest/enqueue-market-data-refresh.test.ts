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
  MarketRefreshWorkerPort,
  MarketSignalPort,
} from "@provena/application";
import { defaultMarketSignalRules } from "@provena/domain";
import { assertNoPersonalData, FakeMarketSignalStore } from "@provena/testkit";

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

type Store = MarketDataRefreshPort &
  Pick<MarketRefreshWorkerPort, "openScheduledMarketRefresh"> &
  MarketSignalPort & { signals: FakeMarketSignalStore };

const requestId = "00000000-0000-4000-8000-000000000c02";

const day = "2026-11-23";
const companyId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function database(
  ...answers: readonly EnqueueMarketDataRefreshPortResult[]
): Store {
  const enqueue = vi.fn<MarketDataRefreshPort["enqueueMarketDataRefresh"]>();
  for (const answer of answers) enqueue.mockResolvedValueOnce(answer);
  enqueue.mockResolvedValue(queued());
  const signals = new FakeMarketSignalStore(day, defaultMarketSignalRules);
  return {
    applyMarketCompanySignals: signals.applyMarketCompanySignals,
    enqueueMarketDataRefresh: enqueue,
    openScheduledMarketRefresh: vi
      .fn<MarketRefreshWorkerPort["openScheduledMarketRefresh"]>()
      .mockResolvedValue({ outcome: "opened", requestId }),
    readMarketSignalInputs: signals.readMarketSignalInputs,
    signals,
  };
}

/** What a run that evaluated nothing adds to the queue's counts. */
const noSignals = {
  expired: 0,
  gained: 0,
  lost: 0,
  refused: 0,
  scored: 0,
  stale: 0,
  unscoredRemaining: 0,
  vestingNoDepth: 0,
};

function workflow(
  store: Store,
  available = true,
  sleeps: readonly string[] = [],
) {
  const fn = createEnqueueMarketDataRefresh(
    new Inngest({ id: "enqueue-market-data-refresh-test", isDev: true }),
    store,
    available,
    { correlationId: () => correlation },
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches is mocked as a step
  // that completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((id) => ({ handler: () => undefined, id })),
  });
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
      ...noSignals,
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
    expect(Object.keys(result.state)).toHaveLength(5);
    assertNoPersonalData("market data refresh result", result.result);
    assertNoPersonalData("market data refresh logs", logged);
    expect(logged).toEqual([
      {
        fields: { attempt: 0, outcome: "opened" },
        message: "market_refresh_opened",
      },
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
      {
        fields: {
          expired: 0,
          gained: 0,
          has_more: false,
          lost: 0,
          page: 0,
          refused: 0,
          remaining_count: 0,
          scored: 0,
          stale: 0,
          vesting_no_depth: 0,
        },
        message: "market_signals_recomputed",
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
      ...noSignals,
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
    expect(Object.keys(result.state)).toHaveLength(7);
  });

  it("answers already enqueued without queueing anything again", async () => {
    const store = database({
      outcome: "already_enqueued",
      runDate: "2026-11-23",
    });
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.result).toEqual({
      ...noSignals,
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

  it("answers configuration unavailable for the queue, calls no queue door, and still evaluates the signals", async () => {
    const store = database();
    store.signals.addCompany({ id: companyId(1) });
    store.signals.addCompany({ id: companyId(2) });
    store.signals.addCompany({
      id: companyId(3),
      score: 30,
      scoredOn: "2026-11-22",
      trackingStatus: "dormant",
    });
    const result = await workflow(store, false).execute({
      events: [cronEvent],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      capDeferredCount: 0,
      dormantedCount: 0,
      expired: 0,
      gained: 0,
      hasMore: false,
      lost: 0,
      outcome: "configuration_unavailable",
      queuedCount: 0,
      refused: 0,
      revivedCount: 0,
      scored: 3,
      stale: 0,
      trackingOutcome: null,
      unscoredRemaining: 0,
      vestingNoDepth: 2,
    });
    expect(store.enqueueMarketDataRefresh).not.toHaveBeenCalled();
    expect(Object.keys(result.state)).toHaveLength(3);
    expect(store.signals.scoreOf(companyId(1))).toEqual({
      score: 0,
      scoredOn: day,
    });
    expect(store.signals.scoreOf(companyId(3))).toEqual({
      score: 0,
      scoredOn: day,
    });
    expect(logged.map((entry) => entry.message)).toEqual([
      "market_data_refresh_unavailable",
      "market_signals_recomputed",
    ]);
    expect(logged[0]!.fields).toEqual({ outcome: "configuration_unavailable" });
  });

  it("evaluates the companies in pages of 25 after the queue, with a market company id as the cursor", async () => {
    const store = database();
    for (let n = 1; n <= 60; n += 1)
      store.signals.addCompany({ id: companyId(n) });
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(Object.keys(result.state)).toHaveLength(7);
    expect(result.result).toMatchObject({
      outcome: "queued",
      scored: 60,
      unscoredRemaining: 0,
    });
    expect(
      store.signals.reads.map((read) => [read.afterId, read.limit]),
    ).toEqual([
      [null, 25],
      [companyId(25), 25],
      [companyId(50), 25],
      [null, 1],
    ]);
    expect(store.signals.applies).toHaveLength(60);
  });

  it("stops after 200 pages and reports how many companies are left", async () => {
    const store = database();
    const read = vi.fn<MarketSignalPort["readMarketSignalInputs"]>(
      async (query) => ({
        asOf: day,
        companies: [],
        hasMore: query.limit === 25,
        outcome: "read",
        policyVersionId: "a5000000-0000-4000-8000-000000000001",
        remainingCount: 6_000,
        rules: defaultMarketSignalRules,
      }),
    );
    const result = await workflow(
      { ...store, readMarketSignalInputs: read },
      false,
    ).execute({ events: [cronEvent] });

    expect(read).toHaveBeenCalledTimes(201);
    expect(result.result).toMatchObject({
      outcome: "configuration_unavailable",
      scored: 0,
      unscoredRemaining: 6_000,
    });
  });

  it("counts a company refused twice as stale and leaves it for the next pass", async () => {
    const store = database();
    store.signals.addCompany({ id: companyId(1) });
    store.signals.addCompany({ id: companyId(2) });
    store.signals.beforeApply = (id) => {
      if (id === companyId(1)) store.signals.touch(id);
    };
    const result = await workflow(store, false).execute({
      events: [cronEvent],
    });

    expect(result.result).toMatchObject({
      scored: 1,
      stale: 1,
      unscoredRemaining: 1,
    });
    expect(store.signals.scoreOf(companyId(1))).toEqual({
      score: null,
      scoredOn: null,
    });
    expect(store.signals.scoreOf(companyId(2))).toEqual({
      score: 0,
      scoredOn: day,
    });
  });

  it("carries no company figure, name or domain in an output, a log or a step", async () => {
    const store = database();
    store.signals.addCompany({
      id: companyId(1),
      points: [
        { headcount: 4_321, observedOn: "2026-05-20", provider: "crust" },
        { headcount: 3_210, observedOn: "2026-11-22", provider: "crust" },
      ],
    });
    const result = await workflow(store, false).execute({
      events: [cronEvent],
    });

    expect(result.result).toMatchObject({ gained: 1, scored: 1 });
    assertNoPersonalData("market signals result", result.result);
    assertNoPersonalData("market signals logs", logged);
    assertNoPersonalData("market signals steps", Object.values(result.state));
    const text = JSON.stringify([result.result, logged, result.state]);
    expect(text).not.toContain("4321");
    expect(text).not.toContain("3210");
  });

  it("throws, so the run is retried, when the page cannot be read", async () => {
    const store = database();
    const result = await workflow(
      {
        ...store,
        readMarketSignalInputs: vi
          .fn<MarketSignalPort["readMarketSignalInputs"]>()
          .mockResolvedValue({ outcome: "invalid_request" }),
      },
      false,
    ).execute({ events: [cronEvent] });
    expect(
      (result.error as { message?: string } | undefined)?.message,
    ).toContain("market_signal_recompute_read_refused");
  });
});

describe("opening the day's scheduled run", () => {
  it("opens the run before it queues anything, with the cron's correlation id", async () => {
    const store = database();
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(store.openScheduledMarketRefresh).toHaveBeenCalledTimes(1);
    expect(store.openScheduledMarketRefresh).toHaveBeenCalledWith(correlation);
    expect(
      vi.mocked(store.openScheduledMarketRefresh).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(store.enqueueMarketDataRefresh).mock.invocationCallOrder[0]!,
    );
    assertNoPersonalData("market refresh logs", logged);
  });

  it("goes on when the day's run is already open", async () => {
    const store = database();
    vi.mocked(store.openScheduledMarketRefresh).mockResolvedValue({
      outcome: "already_open",
      requestId,
    });
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(store.enqueueMarketDataRefresh).toHaveBeenCalledTimes(1);
    expect(result.result).toMatchObject({ outcome: "queued", queuedCount: 12 });
  });

  it("waits a minute at a time while a manual refresh runs, then opens the run and queues the day", async () => {
    const store = database();
    vi.mocked(store.openScheduledMarketRefresh)
      .mockResolvedValueOnce({
        outcome: "manual_running",
        requestId,
        waitUntil: "2026-11-29T05:00:00.000Z",
      })
      .mockResolvedValueOnce({
        outcome: "manual_running",
        requestId,
        waitUntil: "2026-11-29T05:00:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "opened", requestId });
    const result = await workflow(store, true, [
      "wait-for-manual-market-refresh-0",
      "wait-for-manual-market-refresh-1",
    ]).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(store.openScheduledMarketRefresh).toHaveBeenCalledTimes(3);
    expect(store.enqueueMarketDataRefresh).toHaveBeenCalledTimes(1);
    expect(
      logged
        .filter((entry) => entry.message === "market_refresh_opened")
        .map((entry) => entry.fields),
    ).toEqual([
      { attempt: 0, outcome: "manual_running" },
      { attempt: 1, outcome: "manual_running" },
      { attempt: 2, outcome: "opened" },
    ]);
  });

  it("stops waiting after 160 minutes, leaves the run unopened, and still queues the day and evaluates the signals", async () => {
    const store = database();
    vi.mocked(store.openScheduledMarketRefresh).mockResolvedValue({
      outcome: "manual_running",
      requestId,
      waitUntil: "2026-11-29T05:00:00.000Z",
    });
    const result = await workflow(
      store,
      true,
      Array.from(
        { length: 159 },
        (_, n) => `wait-for-manual-market-refresh-${n}`,
      ),
    ).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(store.openScheduledMarketRefresh).toHaveBeenCalledTimes(160);
    expect(store.enqueueMarketDataRefresh).toHaveBeenCalledTimes(1);
    expect(result.result).toMatchObject({ outcome: "queued", queuedCount: 12 });
    expect(result.result).toHaveProperty("scored");
    expect(
      logged.filter((entry) => entry.message === "market_refresh_opened"),
    ).toHaveLength(160);
  }, 120_000);

  it("throws, so the run is retried, when the door refuses the call", async () => {
    const store = database();
    vi.mocked(store.openScheduledMarketRefresh).mockResolvedValue({
      outcome: "invalid_request",
    });
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(
      (result.error as { message?: string } | undefined)?.message,
    ).toContain("market_refresh_open_invalid");
    expect(store.enqueueMarketDataRefresh).not.toHaveBeenCalled();
  });

  it("does not open a run when the refresh is not available, and still evaluates the signals", async () => {
    const store = database();
    const result = await workflow(store, false).execute({
      events: [cronEvent],
    });

    expect(result.error).toBeUndefined();
    expect(store.openScheduledMarketRefresh).not.toHaveBeenCalled();
    expect(result.result).toMatchObject({
      outcome: "configuration_unavailable",
    });
  });
});
