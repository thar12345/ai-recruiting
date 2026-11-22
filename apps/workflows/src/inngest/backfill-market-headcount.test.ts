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
  AdmitMarketBackfillFetchPortResult,
  MarketHeadcountBackfillWorkerPort,
  MarketHeadcountIdentifyOutcome,
} from "@provena/application";
import { unavailableMarketHeadcountHistory } from "@provena/integrations/crust";
import {
  assertNoPersonalData,
  FakeMarketHeadcountHistory,
} from "@provena/testkit";

import {
  createBackfillMarketHeadcount,
  marketHeadcountBackfillSchedule,
} from "./backfill-market-headcount";

const ids = {
  claim: "00000000-0000-4000-8000-000000000b01",
  companyA: "00000000-0000-4000-8000-000000000b02",
  companyB: "00000000-0000-4000-8000-000000000b03",
  correlation: "00000000-0000-4000-8000-000000000b04",
  fetch: "00000000-0000-4000-8000-000000000b05",
  job: "00000000-0000-4000-8000-000000000b06",
  outbox: "00000000-0000-4000-8000-000000000b07",
  request: "00000000-0000-4000-8000-000000000b08",
};

// Text that must never reach a step output, an event or a log.
const secretCompany = "Quillfeather Analytics";
const secretDomain = "quillfeather.example";
const secretIndustry = "Quillfeather Industry";

type Store = MarketHeadcountBackfillWorkerPort;

const claimed = (batchCompanyIds: readonly string[]) => ({
  batchCompanyIds,
  claimToken: ids.claim,
  leaseExpiresAt: "2099-11-22T12:11:00.000Z",
  outcome: "claimed" as const,
});

const admission = (
  outcome: AdmitMarketBackfillFetchPortResult["outcome"],
  fields: Partial<AdmitMarketBackfillFetchPortResult> = {},
): AdmitMarketBackfillFetchPortResult => ({
  companyDomain: null,
  companyName: null,
  crustCompanyId: null,
  fetchId: null,
  nextEligibleAt: null,
  outcome,
  ...fields,
});

function database(overrides: Partial<Store> = {}): Store {
  return {
    admitMarketBackfillFetch: vi
      .fn<Store["admitMarketBackfillFetch"]>()
      .mockImplementation(async (command) =>
        command.endpoint === "identify"
          ? admission("admitted", {
              companyDomain: secretDomain,
              companyName: secretCompany,
            })
          : admission("admitted", {
              crustCompanyId: "900101",
              fetchId: ids.fetch,
            }),
      ),
    // One batch of two companies, then nothing left in scope.
    claimMarketHeadcountBackfill: vi
      .fn<Store["claimMarketHeadcountBackfill"]>()
      .mockResolvedValueOnce(claimed([ids.companyA, ids.companyB]))
      .mockResolvedValue(claimed([])),
    completeMarketHeadcountBackfill: vi
      .fn<Store["completeMarketHeadcountBackfill"]>()
      .mockImplementation(async ({ stopReason }) => ({
        outcome:
          stopReason === null
            ? "completed"
            : stopReason === "ceiling_reached"
              ? "ceiling_reached"
              : stopReason === "cap_reached" ||
                  stopReason === "daily_limit_reached"
                ? "waiting_for_cap"
                : "failed",
      })),
    deadLetterMarketHeadcountBackfill: vi
      .fn<Store["deadLetterMarketHeadcountBackfill"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    queueMarketHeadcountBackfillRuns: vi
      .fn<Store["queueMarketHeadcountBackfillRuns"]>()
      .mockResolvedValue({
        automaticCompanyCount: null,
        automaticRequestId: null,
        continuedCount: 0,
        outcome: "nothing_to_queue",
      }),
    recordMarketCompanyIdentity: vi
      .fn<Store["recordMarketCompanyIdentity"]>()
      .mockImplementation(async (command) => ({
        outcome: command.outcome === "resolved" ? "resolved" : "unresolved",
      })),
    releaseMarketHeadcountBackfill: vi
      .fn<Store["releaseMarketHeadcountBackfill"]>()
      .mockResolvedValue({ outcome: "released" }),
    settleMarketHeadcountFetch: vi
      .fn<Store["settleMarketHeadcountFetch"]>()
      .mockImplementation(async (command) => ({
        outcome: command.outcome,
        pointCount:
          command.outcome === "completed" ? command.points.length : null,
      })),
    ...overrides,
  };
}

const confident = (crustCompanyId: string): MarketHeadcountIdentifyOutcome => ({
  candidates: [
    {
      confidence: 0.97,
      crustCompanyId,
      domain: secretDomain,
      industries: [secretIndustry],
    },
  ],
  outcome: "accepted",
});

function history() {
  return new FakeMarketHeadcountHistory({
    fetch: {
      "900101": {
        creditsUsedMilli: 2_000,
        outcome: "accepted",
        points: [
          { headcount: 40, observedOn: "2021-07-26" },
          { headcount: 41, observedOn: "2021-08-02" },
        ],
      },
    },
    identify: { [secretCompany]: confident("900101") },
  });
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
    name: "provena/market-headcount.backfill.requested.v1",
  };
}

function workflow(
  store: Store,
  fake: Parameters<typeof createBackfillMarketHeadcount>[2],
  sleeps: readonly string[] = [],
) {
  const fn = createBackfillMarketHeadcount(
    new Inngest({ id: "backfill-market-headcount-test", isDev: true }),
    store,
    fake,
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches
  // is mocked as a step that completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((id) => ({ handler: () => undefined, id })),
  });
}

let db: Store;

beforeEach(() => {
  db = database();
  logged.length = 0;
});

describe("backfill market headcount workflow", () => {
  it("declares one run at a time, three crash retries, the request event and a daily cron", () => {
    const fn = createBackfillMarketHeadcount(
      new Inngest({ id: "backfill-market-headcount-test", isDev: true }),
      db,
      history(),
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

    expect(options.id).toBe("backfill-market-headcount-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(
      options.triggers.map((trigger) => trigger.event ?? trigger.cron),
    ).toEqual([
      "provena/market-headcount.backfill.requested.v1",
      "CRON_TZ=UTC 7 0 * * *",
    ]);
    expect(marketHeadcountBackfillSchedule).toBe("CRON_TZ=UTC 7 0 * * *");
  });

  it("identifies, pays for and settles one company, skips the other, and completes", async () => {
    const fake = history();

    const result = await workflow(db, fake).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      finalStatus: "completed",
      jobId: ids.job,
      outcome: "finished",
      stopReason: null,
    });
    expect(
      vi.mocked(db.claimMarketHeadcountBackfill).mock.calls.map(([c]) => c),
    ).toEqual([
      {
        afterMarketCompanyId: null,
        jobId: ids.job,
        outboxEventId: ids.outbox,
      },
      {
        afterMarketCompanyId: ids.companyB,
        jobId: ids.job,
        outboxEventId: ids.outbox,
      },
    ]);
    expect(fake.identifyCalls).toEqual([secretCompany, secretCompany]);
    expect(fake.fetchCalls).toEqual(["900101", "900101"]);
    expect(db.settleMarketHeadcountFetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(db.settleMarketHeadcountFetch).mock.calls[0]![0]).toEqual({
      claimToken: ids.claim,
      creditsUsedMilli: 2_000,
      fetchId: ids.fetch,
      jobId: ids.job,
      outcome: "completed",
      points: [
        { headcount: 40, observedOn: "2021-07-26" },
        { headcount: 41, observedOn: "2021-08-02" },
      ],
    });
    expect(db.completeMarketHeadcountBackfill).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobId: ids.job,
      stopReason: null,
    });
    expect(db.releaseMarketHeadcountBackfill).toHaveBeenCalledTimes(1);
  });

  it("holds no company name, domain, industry, point or claim token in any step output or log", async () => {
    const result = await workflow(db, history()).execute({
      events: [requestedEvent()],
    });

    const serialised = JSON.stringify({ logged, result: result.result });
    for (const secret of [
      secretCompany,
      "Quillfeather",
      secretDomain,
      secretIndustry,
      ids.claim,
      "900101",
      "2021-07-26",
    ]) {
      expect(serialised).not.toContain(secret);
    }
    assertNoPersonalData("market headcount backfill result", result.result);
    assertNoPersonalData("market headcount backfill log records", logged);
    for (const step of await Promise.all(Object.values(result.state))) {
      const text = JSON.stringify(step);
      expect(text).not.toContain(secretCompany);
      expect(text).not.toContain(secretDomain);
      expect(text).not.toContain(secretIndustry);
      expect(text).not.toContain(ids.claim);
    }
    expect(logged.map((entry) => entry.message)).toEqual([
      "market_headcount_backfill_step",
      "market_headcount_backfill_step",
    ]);
    expect(logged[0]?.fields).toEqual({
      companies: 2,
      duplicates: 0,
      failed: 0,
      fetched: 2,
      final_status: null,
      identified: 2,
      identify_failed: 0,
      job_id: ids.job,
      outcome: "continue",
      points: 4,
      points_dropped: 0,
      refused: 0,
      round: 0,
      stop_reason: null,
      uncertain: 0,
      unresolved: 0,
    });
  });

  it.each(["cap_reached", "daily_limit_reached"] as const)(
    "stops at %s, ends the job with that reason and leaves the request to the next day",
    async (outcome) => {
      db = database({
        admitMarketBackfillFetch: vi
          .fn<Store["admitMarketBackfillFetch"]>()
          .mockImplementation(async (command) =>
            command.endpoint === "identify"
              ? admission("admitted", {
                  companyDomain: secretDomain,
                  companyName: secretCompany,
                })
              : admission(outcome),
          ),
      });
      const fake = history();

      const result = await workflow(db, fake).execute({
        events: [requestedEvent()],
      });

      expect(result.result).toEqual({
        finalStatus: "waiting_for_cap",
        jobId: ids.job,
        outcome: "finished",
        stopReason: outcome,
      });
      expect(fake.fetchCalls).toEqual([]);
      expect(db.settleMarketHeadcountFetch).not.toHaveBeenCalled();
      expect(db.completeMarketHeadcountBackfill).toHaveBeenCalledWith({
        claimToken: ids.claim,
        jobId: ids.job,
        stopReason: outcome,
      });
      expect(db.claimMarketHeadcountBackfill).toHaveBeenCalledTimes(1);
    },
  );

  it("ends at the request's ceiling", async () => {
    db = database({
      admitMarketBackfillFetch: vi
        .fn<Store["admitMarketBackfillFetch"]>()
        .mockImplementation(async (command) =>
          command.endpoint === "identify"
            ? admission("admitted", { companyName: secretCompany })
            : admission("ceiling_reached"),
        ),
    });
    const result = await workflow(db, history()).execute({
      events: [requestedEvent()],
    });
    expect(result.result).toEqual({
      finalStatus: "ceiling_reached",
      jobId: ids.job,
      outcome: "finished",
      stopReason: "ceiling_reached",
    });
  });

  it("ends the request as failed, with nothing reserved, when no Crustdata key is configured", async () => {
    const result = await workflow(
      db,
      unavailableMarketHeadcountHistory,
    ).execute({
      events: [requestedEvent()],
    });

    expect(result.result).toEqual({
      finalStatus: "failed",
      jobId: ids.job,
      outcome: "finished",
      stopReason: "provider_not_configured",
    });
    expect(
      vi
        .mocked(db.admitMarketBackfillFetch)
        .mock.calls.map(([command]) => command.endpoint),
    ).toEqual(["identify"]);
    expect(db.settleMarketHeadcountFetch).not.toHaveBeenCalled();
    expect(db.recordMarketCompanyIdentity).not.toHaveBeenCalled();
  });

  it("sleeps through a long pacing wait and continues after the company before it", async () => {
    const wait = "2099-11-22T12:05:00.000Z";
    db = database({
      admitMarketBackfillFetch: vi
        .fn<Store["admitMarketBackfillFetch"]>()
        .mockResolvedValueOnce(
          admission("admitted", {
            companyDomain: secretDomain,
            companyName: secretCompany,
          }),
        )
        .mockResolvedValueOnce(admission("waiting", { nextEligibleAt: wait }))
        .mockImplementation(async (command) =>
          command.endpoint === "identify"
            ? admission("already_identified")
            : admission("admitted", {
                crustCompanyId: "900101",
                fetchId: ids.fetch,
              }),
        ),
      claimMarketHeadcountBackfill: vi
        .fn<Store["claimMarketHeadcountBackfill"]>()
        .mockResolvedValueOnce(claimed([ids.companyA]))
        .mockResolvedValueOnce(claimed([ids.companyA]))
        .mockResolvedValue(claimed([])),
    });

    const result = await workflow(db, history(), [
      "wait-for-crustdata-pacing-0",
    ]).execute({ events: [requestedEvent()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      finalStatus: "completed",
      outcome: "finished",
    });
    expect(
      vi
        .mocked(db.claimMarketHeadcountBackfill)
        .mock.calls.map(([command]) => command.afterMarketCompanyId),
    ).toEqual([null, null, ids.companyA]);
    expect(db.releaseMarketHeadcountBackfill).toHaveBeenCalledTimes(2);
    expect(db.settleMarketHeadcountFetch).toHaveBeenCalledTimes(1);
  });

  it("asks for a retry when another claim holds the lease", async () => {
    db = database({
      claimMarketHeadcountBackfill: vi
        .fn<Store["claimMarketHeadcountBackfill"]>()
        .mockResolvedValue({
          outcome: "busy",
          retryAt: "2026-11-22T12:11:00.000Z",
        }),
    });

    const result = await workflow(db, history()).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeDefined();
    expect(
      JSON.stringify((result.error as { message?: string }).message ?? ""),
    ).toContain("market_headcount_backfill_busy");
    expect(db.admitMarketBackfillFetch).not.toHaveBeenCalled();
  });

  it.each(["stale", "not_found"] as const)(
    "returns at once when the claim says %s",
    async (outcome) => {
      db = database({
        claimMarketHeadcountBackfill: vi
          .fn<Store["claimMarketHeadcountBackfill"]>()
          .mockResolvedValue({ outcome }),
      });
      const result = await workflow(db, history()).execute({
        events: [requestedEvent()],
      });
      expect(result.result).toEqual({
        finalStatus: null,
        jobId: ids.job,
        outcome,
        stopReason: null,
      });
      expect(db.completeMarketHeadcountBackfill).not.toHaveBeenCalled();
    },
  );

  it("stops the run when the provider fails three times in a row, after recording each", async () => {
    db = database({
      claimMarketHeadcountBackfill: vi
        .fn<Store["claimMarketHeadcountBackfill"]>()
        .mockResolvedValue(claimed([ids.companyA, ids.companyB, ids.companyA])),
    });
    const fake = new FakeMarketHeadcountHistory({
      fetch: {
        "900101": {
          creditsUsedMilli: null,
          errorCode: "provider_timeout",
          outcome: "ambiguous",
        },
      },
      identify: { [secretCompany]: confident("900101") },
    });

    const result = await workflow(db, fake).execute({
      events: [requestedEvent()],
    });

    expect(
      JSON.stringify((result.error as { message?: string }).message),
    ).toContain("market_headcount_backfill_provider_degraded");
    expect(db.settleMarketHeadcountFetch).toHaveBeenCalledTimes(3);
    expect(db.releaseMarketHeadcountBackfill).not.toHaveBeenCalled();
    expect(db.completeMarketHeadcountBackfill).not.toHaveBeenCalled();
  });

  it("hands the rest to the next day after the last round it may take", async () => {
    db = database({
      claimMarketHeadcountBackfill: vi
        .fn<Store["claimMarketHeadcountBackfill"]>()
        .mockResolvedValue(claimed([ids.companyA])),
      admitMarketBackfillFetch: vi
        .fn<Store["admitMarketBackfillFetch"]>()
        .mockResolvedValue(admission("not_eligible")),
    });

    const result = await workflow(db, history()).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      finalStatus: "waiting_for_cap",
      jobId: ids.job,
      outcome: "paused",
      stopReason: null,
    });
    // 300 rounds, then the one claim that pauses.
    expect(db.claimMarketHeadcountBackfill).toHaveBeenCalledTimes(301);
    expect(db.completeMarketHeadcountBackfill).toHaveBeenCalledTimes(1);
    expect(db.completeMarketHeadcountBackfill).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobId: ids.job,
      stopReason: "daily_limit_reached",
    });
  }, 60_000);

  describe("the daily cron", () => {
    const cronEvent = { data: {}, name: "inngest/scheduled.timer" };

    it("asks the database to continue a waiting request and queue the automatic one, in one step", async () => {
      db = database({
        queueMarketHeadcountBackfillRuns: vi
          .fn<Store["queueMarketHeadcountBackfillRuns"]>()
          .mockResolvedValue({
            automaticCompanyCount: 12,
            automaticRequestId: ids.request,
            continuedCount: 1,
            outcome: "queued",
          }),
      });

      const result = await workflow(db, history()).execute({
        events: [cronEvent],
      });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        automaticCompanyCount: 12,
        automaticRequestId: ids.request,
        continuedCount: 1,
        outcome: "queued",
      });
      expect(db.queueMarketHeadcountBackfillRuns).toHaveBeenCalledTimes(1);
      expect(db.claimMarketHeadcountBackfill).not.toHaveBeenCalled();
      expect(Object.keys(result.state)).toHaveLength(1);
      assertNoPersonalData("market headcount cron result", result.result);
    });

    it("queues nothing before an operator confirmed a request", async () => {
      const result = await workflow(db, history()).execute({
        events: [cronEvent],
      });
      expect(result.result).toEqual({
        automaticCompanyCount: null,
        automaticRequestId: null,
        continuedCount: 0,
        outcome: "nothing_to_queue",
      });
    });
  });

  describe("failure handler", () => {
    type FailureHandler = (context: {
      event: { data: { event: { data: unknown } } };
      step: {
        run: (id: string, handler: () => unknown) => Promise<unknown>;
        sleepUntil: (id: string, date: Date) => Promise<void>;
      };
    }) => Promise<unknown>;

    function failure(store: Store) {
      const fn = createBackfillMarketHeadcount(
        new Inngest({ id: "backfill-market-headcount-test", isDev: true }),
        store,
        history(),
      );
      const onFailure = (
        fn as unknown as { opts: { onFailure: FailureHandler } }
      ).opts.onFailure;
      const steps: string[] = [];
      const wakeTimes: Date[] = [];
      return {
        run: () =>
          onFailure({
            event: { data: { event: requestedEvent() } },
            step: {
              run: async (id, handler) => {
                steps.push(id);
                return handler();
              },
              sleepUntil: vi.fn(async (id: string, date: Date) => {
                steps.push(id);
                wakeTimes.push(date);
              }),
            },
          }),
        steps,
        wakeTimes,
      };
    }

    it("dead-letters the job the original event named", async () => {
      const handler = failure(db);
      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(db.deadLetterMarketHeadcountBackfill).toHaveBeenCalledWith(
        ids.job,
      );
      expect(handler.steps).toEqual(["dead-letter-market-headcount-backfill"]);
    });

    it("waits through each live lease before dead-lettering", async () => {
      vi.mocked(db.deadLetterMarketHeadcountBackfill)
        .mockResolvedValueOnce({
          outcome: "busy",
          retryAt: "2026-11-22T12:11:00.000Z",
        })
        .mockResolvedValueOnce({ outcome: "dead_lettered" });
      const handler = failure(db);

      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(handler.steps).toEqual([
        "dead-letter-market-headcount-backfill",
        "wait-for-market-headcount-backfill-lease",
        "dead-letter-market-headcount-backfill-after-lease-1",
      ]);
      expect(handler.wakeTimes).toEqual([new Date("2026-11-22T12:11:01.000Z")]);
    });
  });
});
