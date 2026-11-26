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
  MarketNewsEnqueuePort,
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

function database(
  answer: EnqueueMarketNewsResearchPortResult = queued(),
): MarketNewsEnqueuePort {
  return {
    enqueueMarketNewsResearch: vi
      .fn<MarketNewsEnqueuePort["enqueueMarketNewsResearch"]>()
      .mockResolvedValue(answer),
  };
}

function workflow(store: MarketNewsEnqueuePort, available = true) {
  const fn = createEnqueueMarketNewsResearch(
    new Inngest({ id: "enqueue-market-news-research-test", isDev: true }),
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
    expect(Object.keys(result.state)).toHaveLength(2);
    assertNoPersonalData("market news enqueue result", result.result);
    assertNoPersonalData("market news enqueue logs", logged);
    expect(logged).toEqual([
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
