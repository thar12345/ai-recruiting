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
  EnqueueMarketNewsResearchPortResult,
  LoadActiveMarketRefreshResult,
  MarketNewsEnqueuePort,
  MarketRefreshWorkerPort,
} from "@provena/application";
import { assertNoPersonalData } from "@provena/testkit";

import {
  createEnqueueMarketNewsResearch,
  marketNewsResearchSchedule,
} from "./enqueue-market-news-research";

const correlation = "00000000-0000-4000-8000-000000000e01";

const queued = (
  change: Partial<
    Exclude<EnqueueMarketNewsResearchPortResult, { outcome: "invalid_request" }>
  > = {},
): EnqueueMarketNewsResearchPortResult => ({
  companyTasks: 50,
  industryTasks: 10,
  outcome: "queued",
  runDate: "2026-11-23",
  ...change,
});

type Store = MarketNewsEnqueuePort &
  Pick<MarketRefreshWorkerPort, "loadActiveMarketRefresh">;

const none: LoadActiveMarketRefreshResult = { outcome: "none" };
const active = (
  trigger: "manual" | "scheduled",
): LoadActiveMarketRefreshResult => ({
  deadlineAt: "2026-11-29T05:00:00.000Z",
  outcome: "active",
  requestId: "00000000-0000-4000-8000-000000000e02",
  trigger,
});

function database(
  answer: EnqueueMarketNewsResearchPortResult = queued(),
): Store {
  return {
    enqueueMarketNewsResearch: vi
      .fn<MarketNewsEnqueuePort["enqueueMarketNewsResearch"]>()
      .mockResolvedValue(answer),
    loadActiveMarketRefresh: vi
      .fn<MarketRefreshWorkerPort["loadActiveMarketRefresh"]>()
      .mockResolvedValue(none),
  };
}

function workflow(
  store: Store,
  available = true,
  sleeps: readonly string[] = [],
) {
  const fn = createEnqueueMarketNewsResearch(
    new Inngest({ id: "enqueue-market-news-research-test", isDev: true }),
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

describe("enqueue the daily market news research", () => {
  it("declares one run at a time, three crash retries and a daily cron at 05:13 UTC", () => {
    const fn = createEnqueueMarketNewsResearch(
      new Inngest({ id: "enqueue-market-news-research-test", isDev: true }),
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

    expect(options.id).toBe("enqueue-market-news-research-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual({ limit: 1 });
    expect(options.triggers).toEqual([{ cron: "CRON_TZ=UTC 13 5 * * *" }]);
    expect(marketNewsResearchSchedule).toBe("CRON_TZ=UTC 13 5 * * *");
  });

  it("queues the day in one call and returns counts only", async () => {
    const store = database();
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      companyTasks: 50,
      industryTasks: 10,
      outcome: "queued",
    });
    expect(store.enqueueMarketNewsResearch).toHaveBeenCalledTimes(1);
    expect(store.enqueueMarketNewsResearch).toHaveBeenCalledWith({
      correlationId: correlation,
    });
    expect(Object.keys(result.state)).toHaveLength(3);
    assertNoPersonalData("market news enqueue result", result.result);
    assertNoPersonalData("market news enqueue logs", logged);
    expect(logged).toEqual([
      {
        fields: { attempt: 0, manual_running: false, outcome: "none" },
        message: "market_news_research_checked_refresh",
      },
      {
        fields: { company_tasks: 50, industry_tasks: 10, outcome: "queued" },
        message: "market_news_research_queued",
      },
    ]);
  });

  it.each([
    "already_enqueued",
    "prompt_unavailable",
    "nothing_to_research",
  ] as const)("answers %s with no task", async (outcome) => {
    const store = database({
      companyTasks: 0,
      industryTasks: 0,
      outcome,
      runDate: "2026-11-23",
    });
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.result).toEqual({
      companyTasks: 0,
      industryTasks: 0,
      outcome,
    });
    expect(store.enqueueMarketNewsResearch).toHaveBeenCalledTimes(1);
  });

  it("reports an invalid request instead of hiding it", async () => {
    const result = await workflow(
      database({ outcome: "invalid_request" }),
    ).execute({ events: [cronEvent] });
    expect(result.result).toEqual({
      companyTasks: 0,
      industryTasks: 0,
      outcome: "invalid_request",
    });
  });

  it("calls no door without the gate and the OpenAI key", async () => {
    const store = database();
    const result = await workflow(store, false).execute({
      events: [cronEvent],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      companyTasks: 0,
      industryTasks: 0,
      outcome: "configuration_unavailable",
    });
    expect(store.enqueueMarketNewsResearch).not.toHaveBeenCalled();
    expect(store.loadActiveMarketRefresh).not.toHaveBeenCalled();
    expect(Object.keys(result.state)).toHaveLength(1);
    expect(logged).toEqual([
      {
        fields: { outcome: "configuration_unavailable" },
        message: "market_news_research_unavailable",
      },
    ]);
  });

  it("surfaces a failing door so the run retries", async () => {
    const store = database();
    vi.mocked(store.enqueueMarketNewsResearch).mockRejectedValue(
      new Error("database unavailable"),
    );
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.error).toBeDefined();
    expect(JSON.stringify(result.error)).toContain("database unavailable");
  });
});

describe("waiting for a manual refresh", () => {
  it("waits a minute at a time while a manual refresh is running, then queues the day", async () => {
    const store = database();
    vi.mocked(store.loadActiveMarketRefresh)
      .mockResolvedValueOnce(active("manual"))
      .mockResolvedValueOnce(active("manual"))
      .mockResolvedValueOnce(none);
    const result = await workflow(store, true, [
      "wait-for-manual-market-refresh-0",
      "wait-for-manual-market-refresh-1",
    ]).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(store.loadActiveMarketRefresh).toHaveBeenCalledTimes(3);
    expect(store.enqueueMarketNewsResearch).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(store.loadActiveMarketRefresh).mock.invocationCallOrder[2],
    ).toBeLessThan(
      vi.mocked(store.enqueueMarketNewsResearch).mock.invocationCallOrder[0]!,
    );
    expect(
      logged
        .filter(
          (entry) => entry.message === "market_news_research_checked_refresh",
        )
        .map((entry) => entry.fields),
    ).toEqual([
      { attempt: 0, manual_running: true, outcome: "active" },
      { attempt: 1, manual_running: true, outcome: "active" },
      { attempt: 2, manual_running: false, outcome: "none" },
    ]);
  });

  it("does not wait for the scheduled run", async () => {
    const store = database();
    vi.mocked(store.loadActiveMarketRefresh).mockResolvedValue(
      active("scheduled"),
    );
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(result.error).toBeUndefined();
    expect(store.loadActiveMarketRefresh).toHaveBeenCalledTimes(1);
    expect(store.enqueueMarketNewsResearch).toHaveBeenCalledTimes(1);
  });

  it("surfaces a failing read so the run retries, before it queues anything", async () => {
    const store = database();
    vi.mocked(store.loadActiveMarketRefresh).mockRejectedValue(
      new Error("database unavailable"),
    );
    const result = await workflow(store).execute({ events: [cronEvent] });

    expect(JSON.stringify(result.error)).toContain("database unavailable");
    expect(store.enqueueMarketNewsResearch).not.toHaveBeenCalled();
  });
});
