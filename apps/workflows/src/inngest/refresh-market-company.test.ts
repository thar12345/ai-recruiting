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
  ClaimMarketCompanyRefreshPortResult,
  MarketCompanyRefreshWorkerPort,
  MarketSignalPort,
  SourcingChatExaAdmission,
  SourcingCompanyLookupCompany,
  SourcingCompanyLookupPort,
} from "@provena/application";
import { defaultMarketSignalRules } from "@provena/domain";
import {
  assertNoPersonalData,
  FakeExaCompanySearch,
  FakeMarketSignalStore,
} from "@provena/testkit";

import { createRefreshMarketCompany } from "./refresh-market-company";

const ids = {
  claim: "00000000-0000-4000-8000-000000000d01",
  company: "00000000-0000-4000-8000-000000000d02",
  correlation: "00000000-0000-4000-8000-000000000d03",
  job: "00000000-0000-4000-8000-000000000d04",
  outbox: "00000000-0000-4000-8000-000000000d05",
  snapshot: "00000000-0000-4000-8000-000000000d06",
};

// Text and figures that must never reach a step output, an event or a log.
const secretName = "Quillfeather Analytics";
const secretDomain = "quillfeather.example";
const secretExaId = "exa-quillfeather-77";

type Store = MarketCompanyRefreshWorkerPort &
  SourcingChatExaAdmission &
  MarketSignalPort & { signals: FakeMarketSignalStore };

const claimed = (
  overrides: Partial<
    Extract<ClaimMarketCompanyRefreshPortResult, { outcome: "claimed" }>
  > = {},
): ClaimMarketCompanyRefreshPortResult => ({
  claimToken: ids.claim,
  exaCompanyId: secretExaId,
  leaseExpiresAt: "2099-11-23T12:11:00.000Z",
  marketCompanyId: ids.company,
  outcome: "claimed",
  queryText: `${secretName} ${secretDomain}`,
  refreshBucket: "2026-11-23",
  ...overrides,
});

function database(overrides: Partial<Store> = {}): Store {
  const signals = new FakeMarketSignalStore(
    "2026-11-23",
    defaultMarketSignalRules,
  );
  signals.addCompany({ id: ids.company });
  return {
    applyMarketCompanySignals: signals.applyMarketCompanySignals,
    readMarketSignalInputs: signals.readMarketSignalInputs,
    signals,
    admitExaCompanyLookup: vi
      .fn<Store["admitExaCompanyLookup"]>()
      .mockResolvedValue({ admissionId: ids.outbox, outcome: "admitted" }),
    beginMarketCompanyRefresh: vi
      .fn<Store["beginMarketCompanyRefresh"]>()
      .mockResolvedValue({ outcome: "admitted", snapshotId: ids.snapshot }),
    claimMarketCompanyRefresh: vi
      .fn<Store["claimMarketCompanyRefresh"]>()
      .mockResolvedValue(claimed()),
    completeMarketCompanyRefresh: vi
      .fn<Store["completeMarketCompanyRefresh"]>()
      .mockImplementation(async (command) => ({
        outcome: command.release ? "released" : "recorded",
      })),
    deadLetterMarketCompanyRefresh: vi
      .fn<Store["deadLetterMarketCompanyRefresh"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    failMarketCompanyRefresh: vi
      .fn<Store["failMarketCompanyRefresh"]>()
      .mockImplementation(async (command) => ({
        outcome: command.release ? "released" : "ended",
      })),
    recordExaCompanyLookupCooldown: vi
      .fn<Store["recordExaCompanyLookupCooldown"]>()
      .mockResolvedValue(undefined),
    ...overrides,
  };
}

const company = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: null,
  foundedYear: null,
  fundingTotalUsd: 9_876_543,
  headcount: 321,
  headquarters: null,
  latestRound: { amountUsd: null, date: "2026-02-03", name: "Series C" },
  name: secretName,
  providerCompanyId: secretExaId,
  website: `https://${secretDomain}`,
  ...overrides,
});

function exa(
  ...scenarios: ConstructorParameters<typeof FakeExaCompanySearch>[0][]
): SourcingCompanyLookupPort & { calls: () => number } {
  const fakes = scenarios.map((scenario) => new FakeExaCompanySearch(scenario));
  let calls = 0;
  return {
    calls: () => calls,
    lookup: async (request, context) => {
      const fake = fakes[Math.min(calls, fakes.length - 1)]!;
      calls += 1;
      return fake.lookup(request, context);
    },
    provider: "exa",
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
    name: "provena/market-company.refresh.requested.v1",
  };
}

function workflow(
  store: Store,
  lookup: SourcingCompanyLookupPort,
  available = true,
  sleeps: readonly string[] = [],
) {
  const fn = createRefreshMarketCompany(
    new Inngest({ id: "refresh-market-company-test", isDev: true }),
    store,
    lookup,
    available,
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

describe("refresh market company workflow", () => {
  it("declares two runs at once, three crash retries and the refresh event", () => {
    const fn = createRefreshMarketCompany(
      new Inngest({ id: "refresh-market-company-test", isDev: true }),
      db,
      exa("ok"),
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

    expect(options.id).toBe("refresh-market-company-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 2 }]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/market-company.refresh.requested.v1",
    ]);
  });

  it("looks the company up once and records what Exa answered for exactly its Exa id", async () => {
    const lookup = exa({ kind: "ok", rows: [company()] });

    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "settled",
      resultCode: "observed",
      signals: { gainedCount: 0, lostCount: 0, outcome: "applied" },
    });
    expect(lookup.calls()).toBe(1);
    expect(db.admitExaCompanyLookup).toHaveBeenCalledTimes(1);
    expect(db.beginMarketCompanyRefresh).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobRunId: ids.job,
    });
    expect(
      vi.mocked(db.completeMarketCompanyRefresh).mock.calls[0]![0],
    ).toEqual({
      claimToken: ids.claim,
      jobRunId: ids.job,
      record: {
        costMicroUsd: 7_000,
        costReported: true,
        errorCode: null,
        fundingTotalUsd: 9_876_543,
        headcount: 321,
        lastRoundOn: "2026-02-03",
        lastRoundToken: "series_c",
        matched: true,
        status: "observed",
      },
      release: false,
      snapshotId: ids.snapshot,
    });
  });

  it("records a miss for a similarly named company with another Exa id", async () => {
    const lookup = exa({
      kind: "ok",
      rows: [company({ providerCompanyId: "exa-other-quillfeather" })],
    });
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "settled",
      resultCode: "not_matched",
      signals: { gainedCount: 0, lostCount: 0, outcome: "applied" },
    });
    expect(
      vi.mocked(db.completeMarketCompanyRefresh).mock.calls[0]![0].record,
    ).toMatchObject({ headcount: null, matched: false, status: "observed" });
  });

  it("holds no company name, website, Exa id, figure or claim token in any step output or log", async () => {
    const result = await workflow(
      db,
      exa({ kind: "ok", rows: [company()] }),
    ).execute({ events: [requestedEvent()] });

    const serialised = JSON.stringify({ logged, result: result.result });
    for (const secret of [
      secretName,
      "Quillfeather",
      secretDomain,
      secretExaId,
      ids.claim,
      "9876543",
      "321",
      "series_c",
    ]) {
      expect(serialised).not.toContain(secret);
    }
    assertNoPersonalData("market company refresh result", result.result);
    assertNoPersonalData("market company refresh log records", logged);
    for (const step of await Promise.all(Object.values(result.state))) {
      const text = JSON.stringify(step);
      for (const secret of [secretName, secretDomain, secretExaId, ids.claim]) {
        expect(text).not.toContain(secret);
      }
    }
    expect(logged).toEqual([
      {
        fields: {
          job_run_id: ids.job,
          lookup_sent: true,
          outcome: "settled",
          result_code: "observed",
          retry_after_ms: null,
          round: 0,
        },
        message: "market_company_refresh_step",
      },
      {
        fields: { job_run_id: ids.job, outcome: "applied" },
        message: "market_company_signals_recomputed",
      },
    ]);
  });

  it("waits for what Exa asked, then looks the company up again, and records the one answer", async () => {
    const lookup = exa("rate_limited", { kind: "ok", rows: [company()] });

    const result = await workflow(db, lookup, true, [
      "wait-for-market-company-refresh-0",
    ]).execute({ events: [requestedEvent()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "settled",
      resultCode: "observed",
      signals: { gainedCount: 0, lostCount: 0, outcome: "applied" },
    });
    expect(lookup.calls()).toBe(2);
    expect(db.signals.reads).toHaveLength(1);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledTimes(1);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: ids.outbox,
      retryAfterMs: 7_000,
    });
    const completions = vi
      .mocked(db.completeMarketCompanyRefresh)
      .mock.calls.map(([command]) => ({
        release: command.release,
        status: command.record.status,
      }));
    expect(completions).toEqual([
      { release: true, status: "not_sent" },
      { release: false, status: "observed" },
    ]);
  });

  it("ends the job as rate limited after three rounds instead of handing it back again", async () => {
    const lookup = exa("rate_limited");

    const result = await workflow(db, lookup, true, [
      "wait-for-market-company-refresh-0",
      "wait-for-market-company-refresh-1",
    ]).execute({ events: [requestedEvent()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "settled",
      resultCode: "provider_rate_limited",
      signals: null,
    });
    expect(lookup.calls()).toBe(3);
    expect(
      vi
        .mocked(db.completeMarketCompanyRefresh)
        .mock.calls.map(([command]) => command.release),
    ).toEqual([true, true, false]);
  });

  it("ends the job configuration unavailable, and sends nothing, without the gate and the key", async () => {
    const lookup = exa("ok");
    const result = await workflow(db, lookup, false).execute({
      events: [requestedEvent()],
    });

    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "settled",
      resultCode: "configuration_unavailable",
      signals: null,
    });
    expect(db.signals.reads).toEqual([]);
    expect(db.failMarketCompanyRefresh).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobRunId: ids.job,
      release: false,
      resultCode: "configuration_unavailable",
    });
    expect(db.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(db.beginMarketCompanyRefresh).not.toHaveBeenCalled();
    expect(lookup.calls()).toBe(0);
  });

  it("asks for a retry when another claim holds the lease", async () => {
    db = database({
      claimMarketCompanyRefresh: vi
        .fn<Store["claimMarketCompanyRefresh"]>()
        .mockResolvedValue({
          outcome: "busy",
          retryAt: "2026-11-23T12:11:00.000Z",
        }),
    });
    const lookup = exa("ok");

    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeDefined();
    expect(
      JSON.stringify((result.error as { message?: string }).message ?? ""),
    ).toContain("market_company_refresh_busy");
    expect(db.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(lookup.calls()).toBe(0);
  });

  it.each(["stale", "not_found"] as const)(
    "returns at once when the claim says %s",
    async (outcome) => {
      db = database({
        claimMarketCompanyRefresh: vi
          .fn<Store["claimMarketCompanyRefresh"]>()
          .mockResolvedValue({ outcome }),
      });
      const result = await workflow(db, exa("ok")).execute({
        events: [requestedEvent()],
      });
      expect(result.result).toEqual({
        jobRunId: ids.job,
        outcome,
        resultCode: null,
        signals: null,
      });
      expect(db.signals.reads).toEqual([]);
    },
  );

  it("returns interrupted, with its code, when the claim settled a lookup a crash left behind", async () => {
    db = database({
      claimMarketCompanyRefresh: vi
        .fn<Store["claimMarketCompanyRefresh"]>()
        .mockResolvedValue({ outcome: "interrupted" }),
    });
    const lookup = exa("ok");
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "interrupted",
      resultCode: "lookup_interrupted",
      signals: null,
    });
    expect(lookup.calls()).toBe(0);
  });

  it("makes no lookup when the cap is reached", async () => {
    db = database({
      beginMarketCompanyRefresh: vi
        .fn<Store["beginMarketCompanyRefresh"]>()
        .mockResolvedValue({ outcome: "cap_reached" }),
    });
    const lookup = exa("ok");
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "settled",
      resultCode: "cap_reached",
      signals: null,
    });
    expect(lookup.calls()).toBe(0);
    expect(db.completeMarketCompanyRefresh).not.toHaveBeenCalled();
  });

  it("does not retry the lookup when the database refuses the record", async () => {
    db = database({
      completeMarketCompanyRefresh: vi
        .fn<Store["completeMarketCompanyRefresh"]>()
        .mockResolvedValue({ outcome: "invalid_request" }),
    });
    const lookup = exa({ kind: "ok", rows: [company()] });
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });
    expect(result.error).toBeDefined();
    expect(
      JSON.stringify((result.error as { message?: string }).message ?? ""),
    ).toContain("market_company_refresh_complete_refused");
    expect(lookup.calls()).toBe(1);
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
      const fn = createRefreshMarketCompany(
        new Inngest({ id: "refresh-market-company-test", isDev: true }),
        store,
        exa("ok"),
        true,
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
      expect(db.deadLetterMarketCompanyRefresh).toHaveBeenCalledWith(ids.job);
      expect(handler.steps).toEqual(["dead-letter-market-company-refresh"]);
    });

    it("waits through each live lease before dead-lettering", async () => {
      vi.mocked(db.deadLetterMarketCompanyRefresh)
        .mockResolvedValueOnce({
          outcome: "busy",
          retryAt: "2026-11-23T12:11:00.000Z",
        })
        .mockResolvedValueOnce({ outcome: "dead_lettered" });
      const handler = failure(db);

      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(handler.steps).toEqual([
        "dead-letter-market-company-refresh",
        "wait-for-market-company-refresh-lease",
        "dead-letter-market-company-refresh-after-lease-1",
      ]);
      expect(handler.wakeTimes).toEqual([new Date("2026-11-23T12:11:01.000Z")]);
    });
  });
  it("evaluates the company's signals from the headcount now stored, after a matched answer", async () => {
    db = database({
      claimMarketCompanyRefresh: vi
        .fn<Store["claimMarketCompanyRefresh"]>()
        .mockResolvedValue(
          claimed({ marketCompanyId: "00000000-0000-4000-8000-000000000d09" }),
        ),
    });
    db.signals.addCompany({
      id: "00000000-0000-4000-8000-000000000d09",
      points: [
        { headcount: 100, observedOn: "2026-05-20", provider: "crust" },
        { headcount: 80, observedOn: "2026-11-22", provider: "crust" },
      ],
    });
    const lookup = exa({ kind: "ok", rows: [company()] });
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      outcome: "settled",
      resultCode: "observed",
      signals: { gainedCount: 1, lostCount: 0, outcome: "applied" },
    });
    expect(lookup.calls()).toBe(1);
    expect(db.signals.reads).toEqual([
      {
        afterId: null,
        limit: null,
        marketCompanyId: "00000000-0000-4000-8000-000000000d09",
      },
    ]);
    expect(db.signals.scoreOf("00000000-0000-4000-8000-000000000d09")).toEqual({
      score: 30,
      scoredOn: "2026-11-23",
    });
    assertNoPersonalData("market company refresh result", result.result);
    assertNoPersonalData("market company refresh log records", logged);
  });

  it("evaluates after a miss as well, and not after an answer that is unknown", async () => {
    const miss = await workflow(
      db,
      exa({
        kind: "ok",
        rows: [company({ providerCompanyId: "exa-other-quillfeather" })],
      }),
    ).execute({ events: [requestedEvent()] });
    expect(miss.result).toMatchObject({
      resultCode: "not_matched",
      signals: { outcome: "applied" },
    });
    expect(db.signals.reads).toHaveLength(1);

    db = database();
    const unknown = await workflow(db, exa("ambiguous")).execute({
      events: [requestedEvent()],
    });
    expect(unknown.result).toMatchObject({
      resultCode: "uncertain",
      signals: null,
    });
    expect(db.signals.reads).toEqual([]);
  });

  it("does not look the company up again when the evaluation fails: it is a step of its own", async () => {
    db = database({
      readMarketSignalInputs: vi
        .fn<Store["readMarketSignalInputs"]>()
        .mockRejectedValue(new Error("database unavailable")),
    });
    const lookup = exa({ kind: "ok", rows: [company()] });
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeDefined();
    expect(lookup.calls()).toBe(1);
    expect(db.completeMarketCompanyRefresh).toHaveBeenCalledTimes(1);
    expect(db.claimMarketCompanyRefresh).toHaveBeenCalledTimes(1);
  });
});
