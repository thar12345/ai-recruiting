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
  MarketRefreshWorkerPort,
  MarketSignalPort,
  ReadMarketRefreshRequestProgressResult,
} from "@provena/application";
import { defaultMarketSignalRules } from "@provena/domain";
import { assertNoPersonalData, FakeMarketSignalStore } from "@provena/testkit";

import { createRunMarketRefreshRequest } from "./run-market-refresh-request";

const ids = {
  correlation: "00000000-0000-4000-8000-000000000f01",
  job: "00000000-0000-4000-8000-000000000f02",
  outbox: "00000000-0000-4000-8000-000000000f03",
  request: "00000000-0000-4000-8000-000000000f04",
};
const day = "2026-11-29";

type Store = MarketRefreshWorkerPort &
  MarketSignalPort & { signals: FakeMarketSignalStore };

const progress = (
  overrides: Partial<
    Extract<ReadMarketRefreshRequestProgressResult, { outcome: "read" }>
  > = {},
): ReadMarketRefreshRequestProgressResult => ({
  deadlinePassed: false,
  newsQueueDone: true,
  outcome: "read",
  pendingNewsTasks: 0,
  pendingSnapshotJobs: 0,
  snapshotQueueDone: true,
  status: "running",
  trigger: "manual",
  ...overrides,
});

function database(overrides: Partial<Store> = {}): Store {
  const signals = new FakeMarketSignalStore(day, defaultMarketSignalRules);
  return {
    applyMarketCompanySignals: signals.applyMarketCompanySignals,
    claimMarketRefreshRequest: vi
      .fn<Store["claimMarketRefreshRequest"]>()
      .mockResolvedValue({
        deadlineAt: "2026-11-29T02:00:00.000Z",
        outcome: "claimed",
        requestId: ids.request,
        trigger: "manual",
        wasReplayed: false,
      }),
    deadLetterMarketRefreshRequest: vi
      .fn<Store["deadLetterMarketRefreshRequest"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    loadActiveMarketRefresh: vi.fn(),
    openScheduledMarketRefresh: vi.fn(),
    queueMarketRefreshNews: vi
      .fn<Store["queueMarketRefreshNews"]>()
      .mockResolvedValue({
        companyTasks: 5,
        industryTasks: 2,
        outcome: "queued",
      }),
    queueMarketRefreshSnapshots: vi
      .fn<Store["queueMarketRefreshSnapshots"]>()
      .mockResolvedValue({
        capDeferredCount: 0,
        hasMore: false,
        outcome: "queued",
        queuedCount: 3,
      }),
    readMarketRefreshRequestProgress: vi
      .fn<Store["readMarketRefreshRequestProgress"]>()
      .mockResolvedValue(progress()),
    readMarketSignalInputs: signals.readMarketSignalInputs,
    settleMarketRefreshRequest: vi
      .fn<Store["settleMarketRefreshRequest"]>()
      .mockResolvedValue({ outcome: "settled", status: "completed" }),
    signals,
    ...overrides,
  };
}

function requestedEvent() {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: null,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.job,
      roleId: null,
      schemaVersion: 1,
    },
    name: "provena/market-refresh.requested.v1",
  };
}

function workflow(
  store: Store,
  options: { refreshAvailable?: boolean; newsAvailable?: boolean } = {},
  sleeps: readonly string[] = [],
) {
  const fn = createRunMarketRefreshRequest(
    new Inngest({ id: "run-market-refresh-request-test", isDev: true }),
    store,
    {
      newsAvailable: options.newsAvailable ?? true,
      refreshAvailable: options.refreshAvailable ?? true,
    },
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches is mocked as a step
  // that completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((id) => ({ handler: () => undefined, id })),
  });
}

const callOrder = (...mocks: readonly ReturnType<typeof vi.fn>[]) =>
  mocks.map((mock) => mock.mock.invocationCallOrder[0]!);

beforeEach(() => {
  logged.length = 0;
});

describe("run market refresh request", () => {
  it("declares one run at a time, three crash retries and the refresh event", () => {
    const fn = createRunMarketRefreshRequest(
      new Inngest({ id: "run-market-refresh-request-test", isDev: true }),
      database(),
      { newsAvailable: true, refreshAvailable: true },
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          name: string;
          onFailure: unknown;
          retries: number;
          triggers: { event?: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("run-market-refresh-request-v1");
    expect(options.name).toBe(
      "Run a market refresh and record what it changed",
    );
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(typeof options.onFailure).toBe("function");
    expect(options.triggers).toHaveLength(1);
  });

  describe("a manual run", () => {
    it("queues the snapshots, waits, asks for the news, waits, scores and settles", async () => {
      const store = database();
      vi.mocked(store.readMarketRefreshRequestProgress)
        .mockResolvedValueOnce(
          progress({ pendingSnapshotJobs: 3, newsQueueDone: false }),
        )
        .mockResolvedValueOnce(progress({ newsQueueDone: false }))
        .mockResolvedValueOnce(progress({ pendingNewsTasks: 7 }))
        .mockResolvedValueOnce(progress());
      store.signals.addCompany({ id: "00000000-0000-4000-8000-000000000001" });
      const result = await workflow(store, {}, [
        "wait-for-market-refresh-snapshots-0",
        "wait-for-market-refresh-news-0",
      ]).execute({ events: [requestedEvent()] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome: "settled",
        status: "completed",
        trigger: "manual",
      });
      expect(store.claimMarketRefreshRequest).toHaveBeenCalledWith(ids.job);
      expect(store.queueMarketRefreshSnapshots).toHaveBeenCalledTimes(1);
      expect(store.queueMarketRefreshSnapshots).toHaveBeenCalledWith(
        ids.job,
        250,
      );
      expect(store.queueMarketRefreshNews).toHaveBeenCalledWith(
        ids.job,
        ids.correlation,
        true,
      );
      expect(store.readMarketRefreshRequestProgress).toHaveBeenCalledTimes(4);
      expect(store.settleMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
        null,
      );
      expect(store.signals.applies).toHaveLength(1);
      const order = callOrder(
        vi.mocked(store.claimMarketRefreshRequest),
        vi.mocked(store.queueMarketRefreshSnapshots),
        vi.mocked(store.queueMarketRefreshNews),
        vi.mocked(store.settleMarketRefreshRequest),
      );
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(logged.map((entry) => entry.message)).toEqual([
        "market_refresh_claimed",
        "market_refresh_snapshots_queued",
        "market_refresh_progress",
        "market_refresh_progress",
        "market_refresh_news_queued",
        "market_refresh_progress",
        "market_refresh_progress",
        "market_signals_recomputed",
        "market_refresh_settled",
      ]);
      assertNoPersonalData("market refresh result", result.result);
      assertNoPersonalData("market refresh logs", logged);
      assertNoPersonalData("market refresh steps", Object.values(result.state));
    });

    it("queues in batches of 250 while the door says there is more", async () => {
      const store = database();
      vi.mocked(store.queueMarketRefreshSnapshots)
        .mockResolvedValueOnce({
          capDeferredCount: 0,
          hasMore: true,
          outcome: "queued",
          queuedCount: 250,
        })
        .mockResolvedValueOnce({
          capDeferredCount: 0,
          hasMore: true,
          outcome: "queued",
          queuedCount: 250,
        })
        .mockResolvedValueOnce({
          capDeferredCount: 5,
          hasMore: false,
          outcome: "queued",
          queuedCount: 40,
        });
      const result = await workflow(store).execute({
        events: [requestedEvent()],
      });

      expect(result.error).toBeUndefined();
      expect(store.queueMarketRefreshSnapshots).toHaveBeenCalledTimes(3);
      expect(
        logged
          .filter(
            (entry) => entry.message === "market_refresh_snapshots_queued",
          )
          .map((entry) => [entry.fields.call, entry.fields.queued_count]),
      ).toEqual([
        [0, 250],
        [1, 250],
        [2, 40],
      ]);
    });

    it("keeps queueing past eight calls, because a retried step can use a call without a batch of its own", async () => {
      const store = database();
      const more = {
        capDeferredCount: 0,
        hasMore: true,
        outcome: "queued" as const,
        queuedCount: 250,
      };
      const queue = vi.mocked(store.queueMarketRefreshSnapshots);
      for (let call = 0; call < 10; call += 1)
        queue.mockResolvedValueOnce(more);
      queue.mockResolvedValue({ ...more, hasMore: false, queuedCount: 40 });
      const result = await workflow(store).execute({
        events: [requestedEvent()],
      });

      expect(result.error).toBeUndefined();
      expect(queue).toHaveBeenCalledTimes(11);
      expect(store.settleMarketRefreshRequest).toHaveBeenCalledTimes(1);
    });

    it("fails the run now, instead of waiting for its deadline, when the queue never finishes in 24 calls", async () => {
      const store = database();
      vi.mocked(store.queueMarketRefreshSnapshots).mockResolvedValue({
        capDeferredCount: 0,
        hasMore: true,
        outcome: "queued",
        queuedCount: 250,
      });
      const result = await workflow(store).execute({
        events: [requestedEvent()],
      });

      expect(store.queueMarketRefreshSnapshots).toHaveBeenCalledTimes(24);
      expect(JSON.stringify(result.error)).toContain(
        "market_refresh_snapshot_queue_unfinished",
      );
      expect(store.readMarketRefreshRequestProgress).not.toHaveBeenCalled();
      expect(store.settleMarketRefreshRequest).not.toHaveBeenCalled();
    });

    it("goes on when the queue was already finished by an earlier attempt", async () => {
      const store = database();
      vi.mocked(store.queueMarketRefreshSnapshots).mockResolvedValue({
        outcome: "already_queued",
      });
      const result = await workflow(store).execute({
        events: [requestedEvent()],
      });

      expect(result.error).toBeUndefined();
      expect(store.queueMarketRefreshSnapshots).toHaveBeenCalledTimes(1);
      expect(store.queueMarketRefreshNews).toHaveBeenCalledTimes(1);
      expect(result.result).toMatchObject({ outcome: "settled" });
    });

    it.each(["stale", "invalid_request"] as const)(
      "returns without waiting or settling when the queue answers %s",
      async (outcome) => {
        const store = database();
        vi.mocked(store.queueMarketRefreshSnapshots).mockResolvedValue({
          outcome,
        });
        const result = await workflow(store).execute({
          events: [requestedEvent()],
        });

        expect(result.result).toEqual({
          jobRunId: ids.job,
          outcome,
          status: null,
          trigger: "manual",
        });
        expect(store.readMarketRefreshRequestProgress).not.toHaveBeenCalled();
        expect(store.settleMarketRefreshRequest).not.toHaveBeenCalled();
      },
    );

    it("settles configuration unavailable, and queues and spends nothing, without the refresh gate", async () => {
      const store = database({
        settleMarketRefreshRequest: vi
          .fn<Store["settleMarketRefreshRequest"]>()
          .mockResolvedValue({ outcome: "settled", status: "failed" }),
      });
      const result = await workflow(store, { refreshAvailable: false }).execute(
        { events: [requestedEvent()] },
      );

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome: "settled",
        status: "failed",
        trigger: "manual",
      });
      expect(store.settleMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
        "configuration_unavailable",
      );
      expect(store.queueMarketRefreshSnapshots).not.toHaveBeenCalled();
      expect(store.queueMarketRefreshNews).not.toHaveBeenCalled();
      expect(store.readMarketRefreshRequestProgress).not.toHaveBeenCalled();
      expect(store.signals.reads).toHaveLength(0);
    });

    it("records the news as unavailable without the news gate and runs the rest", async () => {
      const store = database();
      vi.mocked(store.queueMarketRefreshNews).mockResolvedValue({
        companyTasks: 0,
        industryTasks: 0,
        outcome: "configuration_unavailable",
      });
      const result = await workflow(store, { newsAvailable: false }).execute({
        events: [requestedEvent()],
      });

      expect(result.error).toBeUndefined();
      expect(store.queueMarketRefreshNews).toHaveBeenCalledWith(
        ids.job,
        ids.correlation,
        false,
      );
      expect(store.settleMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
        null,
      );
    });

    it("settles deadline passed, and asks for no news and scores nothing, when the deadline passes while it waits", async () => {
      const store = database();
      vi.mocked(store.readMarketRefreshRequestProgress).mockResolvedValue(
        progress({ deadlinePassed: true, pendingSnapshotJobs: 2 }),
      );
      vi.mocked(store.settleMarketRefreshRequest).mockResolvedValue({
        outcome: "settled",
        status: "failed",
      });
      const result = await workflow(store).execute({
        events: [requestedEvent()],
      });

      expect(result.error).toBeUndefined();
      expect(store.settleMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
        "deadline_passed",
      );
      expect(store.queueMarketRefreshNews).not.toHaveBeenCalled();
      expect(store.signals.reads).toHaveLength(0);
      expect(result.result).toMatchObject({ status: "failed" });
    });

    it("settles deadline passed when the news tasks outlive the deadline", async () => {
      const store = database();
      vi.mocked(store.readMarketRefreshRequestProgress)
        .mockResolvedValueOnce(progress())
        .mockResolvedValueOnce(
          progress({ deadlinePassed: true, pendingNewsTasks: 3 }),
        );
      await workflow(store).execute({ events: [requestedEvent()] });

      expect(store.queueMarketRefreshNews).toHaveBeenCalledTimes(1);
      expect(store.settleMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
        "deadline_passed",
      );
      expect(store.signals.reads).toHaveLength(0);
    });

    it("settles, which changes nothing, when a door has already closed the run", async () => {
      const store = database();
      vi.mocked(store.readMarketRefreshRequestProgress).mockResolvedValue(
        progress({ status: "failed" }),
      );
      vi.mocked(store.settleMarketRefreshRequest).mockResolvedValue({
        outcome: "unchanged",
        status: "failed",
      });
      const result = await workflow(store).execute({
        events: [requestedEvent()],
      });

      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome: "unchanged",
        status: "failed",
        trigger: "manual",
      });
      expect(store.queueMarketRefreshNews).not.toHaveBeenCalled();
      expect(store.signals.reads).toHaveLength(0);
    });

    it("surfaces a failing door so the run retries", async () => {
      const store = database();
      vi.mocked(store.queueMarketRefreshSnapshots).mockRejectedValue(
        new Error("database unavailable"),
      );
      const result = await workflow(store).execute({
        events: [requestedEvent()],
      });

      expect(JSON.stringify(result.error)).toContain("database unavailable");
      expect(store.settleMarketRefreshRequest).not.toHaveBeenCalled();
    });
  });

  describe("the scheduled run", () => {
    const scheduled = {
      deadlineAt: "2026-11-30T00:30:00.000Z",
      outcome: "claimed" as const,
      requestId: ids.request,
      trigger: "scheduled" as const,
      wasReplayed: true,
    };

    it("only watches the day's work every ten minutes, then settles", async () => {
      const store = database();
      vi.mocked(store.claimMarketRefreshRequest).mockResolvedValue(scheduled);
      vi.mocked(store.readMarketRefreshRequestProgress)
        .mockResolvedValueOnce(
          progress({ pendingSnapshotJobs: 40, trigger: "scheduled" }),
        )
        .mockResolvedValueOnce(
          progress({ pendingNewsTasks: 3, trigger: "scheduled" }),
        )
        .mockResolvedValueOnce(progress({ trigger: "scheduled" }));
      const result = await workflow(store, {}, [
        "wait-for-scheduled-market-refresh-0",
        "wait-for-scheduled-market-refresh-1",
      ]).execute({ events: [requestedEvent()] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome: "settled",
        status: "completed",
        trigger: "scheduled",
      });
      expect(store.readMarketRefreshRequestProgress).toHaveBeenCalledTimes(3);
      expect(store.settleMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
        null,
      );
      expect(store.queueMarketRefreshSnapshots).not.toHaveBeenCalled();
      expect(store.queueMarketRefreshNews).not.toHaveBeenCalled();
      expect(store.signals.reads).toHaveLength(0);
    });

    it("does not wait for news the day cannot run", async () => {
      const store = database();
      vi.mocked(store.claimMarketRefreshRequest).mockResolvedValue(scheduled);
      vi.mocked(store.readMarketRefreshRequestProgress).mockResolvedValue(
        progress({ newsQueueDone: false, trigger: "scheduled" }),
      );
      await workflow(store, { newsAvailable: false }).execute({
        events: [requestedEvent()],
      });

      expect(store.readMarketRefreshRequestProgress).toHaveBeenCalledTimes(1);
      expect(store.settleMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
        null,
      );
    });

    it("waits for news the day can run", async () => {
      const store = database();
      vi.mocked(store.claimMarketRefreshRequest).mockResolvedValue(scheduled);
      vi.mocked(store.readMarketRefreshRequestProgress)
        .mockResolvedValueOnce(
          progress({ newsQueueDone: false, trigger: "scheduled" }),
        )
        .mockResolvedValueOnce(progress({ trigger: "scheduled" }));
      await workflow(store, {}, [
        "wait-for-scheduled-market-refresh-0",
      ]).execute({ events: [requestedEvent()] });

      expect(store.readMarketRefreshRequestProgress).toHaveBeenCalledTimes(2);
    });

    it("settles deadline passed when the day's work outlives the run", async () => {
      const store = database();
      vi.mocked(store.claimMarketRefreshRequest).mockResolvedValue(scheduled);
      vi.mocked(store.readMarketRefreshRequestProgress).mockResolvedValue(
        progress({
          deadlinePassed: true,
          pendingSnapshotJobs: 9,
          trigger: "scheduled",
        }),
      );
      await workflow(store).execute({ events: [requestedEvent()] });

      expect(store.settleMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
        "deadline_passed",
      );
    });
  });

  it.each(["stale", "not_found"] as const)(
    "returns at once when the claim answers %s",
    async (outcome) => {
      const store = database();
      vi.mocked(store.claimMarketRefreshRequest).mockResolvedValue({
        outcome,
      });
      const result = await workflow(store).execute({
        events: [requestedEvent()],
      });

      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome,
        status: null,
        trigger: null,
      });
      expect(store.queueMarketRefreshSnapshots).not.toHaveBeenCalled();
      expect(store.settleMarketRefreshRequest).not.toHaveBeenCalled();
    },
  );

  describe("failure handler", () => {
    type FailureHandler = (context: {
      event: { data: { event: { data: unknown } } };
      step: { run: (id: string, handler: () => unknown) => Promise<unknown> };
    }) => Promise<unknown>;

    function failure(store: Store, data: unknown = requestedEvent().data) {
      const fn = createRunMarketRefreshRequest(
        new Inngest({ id: "run-market-refresh-request-test", isDev: true }),
        store,
        { newsAvailable: true, refreshAvailable: true },
      );
      const onFailure = (
        fn as unknown as { opts: { onFailure: FailureHandler } }
      ).opts.onFailure;
      const steps: string[] = [];
      return {
        run: () =>
          onFailure({
            event: { data: { event: { data } } },
            step: {
              run: async (id, handler) => {
                steps.push(id);
                return handler();
              },
            },
          }),
        steps,
      };
    }

    it("dead-letters the job the original event named", async () => {
      const store = database();
      const handler = failure(store);
      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(store.deadLetterMarketRefreshRequest).toHaveBeenCalledWith(
        ids.job,
      );
      expect(handler.steps).toEqual(["dead-letter-market-refresh-request"]);
    });

    it("names no job for a payload that is not the run's envelope", async () => {
      const store = database();
      await expect(
        failure(store, { recordId: "x" }).run(),
      ).resolves.toStrictEqual({ outcome: "not_found" });
      expect(store.deadLetterMarketRefreshRequest).not.toHaveBeenCalled();
    });
  });
});
