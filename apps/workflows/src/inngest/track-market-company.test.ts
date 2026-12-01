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
  ClaimMarketTrackingRequestPortResult,
  MarketCompanyTrackingWorkerPort,
  SourcingChatExaAdmission,
  SourcingCompanyLookupCompany,
  SourcingCompanyLookupPort,
} from "@provena/application";
import { assertNoPersonalData, FakeExaCompanySearch } from "@provena/testkit";

import { createTrackMarketCompany } from "./track-market-company";

const ids = {
  claim: "00000000-0000-4000-8000-000000000e01",
  company: "00000000-0000-4000-8000-000000000e02",
  correlation: "00000000-0000-4000-8000-000000000e03",
  job: "00000000-0000-4000-8000-000000000e04",
  outbox: "00000000-0000-4000-8000-000000000e05",
  request: "00000000-0000-4000-8000-000000000e06",
};

// Text that must never reach a step output, an event or a log.
const secretName = "Quillfeather Analytics";
const secretDomain = "quillfeather.example";
const secretExaId = "exa-quillfeather-77";

type Store = MarketCompanyTrackingWorkerPort & SourcingChatExaAdmission;

const claimed = (
  overrides: Partial<
    Extract<ClaimMarketTrackingRequestPortResult, { outcome: "claimed" }>
  > = {},
): ClaimMarketTrackingRequestPortResult => ({
  claimToken: ids.claim,
  domain: secretDomain,
  entryReason: "member",
  finalAttempt: false,
  leaseExpiresAt: "2099-11-29T12:11:00.000Z",
  name: secretName,
  outcome: "claimed",
  queryText: `${secretName} ${secretDomain}`,
  requestId: ids.request,
  ...overrides,
});

function database(overrides: Partial<Store> = {}): Store {
  return {
    admitExaCompanyLookup: vi
      .fn<Store["admitExaCompanyLookup"]>()
      .mockResolvedValue({ admissionId: ids.outbox, outcome: "admitted" }),
    beginMarketTrackingLookup: vi
      .fn<Store["beginMarketTrackingLookup"]>()
      .mockResolvedValue({ outcome: "admitted", requestId: ids.request }),
    claimMarketTrackingRequest: vi
      .fn<Store["claimMarketTrackingRequest"]>()
      .mockResolvedValue(claimed()),
    deadLetterMarketTrackingRequest: vi
      .fn<Store["deadLetterMarketTrackingRequest"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    failMarketTrackingRequest: vi
      .fn<Store["failMarketTrackingRequest"]>()
      .mockImplementation(async (command) => ({
        outcome: command.release ? "released" : "ended",
      })),
    findMarketCompanyByIdentifier: vi
      .fn<Store["findMarketCompanyByIdentifier"]>()
      .mockResolvedValue({ outcome: "not_found" }),
    recordExaCompanyLookupCooldown: vi
      .fn<Store["recordExaCompanyLookupCooldown"]>()
      .mockResolvedValue(undefined),
    recordMarketTrackingLookup: vi
      .fn<Store["recordMarketTrackingLookup"]>()
      .mockImplementation(async (command) => {
        const { record } = command;
        if (record.outcome === "not_sent" && !command.finalRound) {
          return {
            marketCompanyId: null,
            outcome: "released",
            requestStatus: "pending",
          };
        }
        return {
          marketCompanyId: record.outcome === "resolved" ? ids.company : null,
          outcome: "recorded",
          requestStatus:
            record.outcome === "resolved"
              ? "tracked"
              : record.outcome === "not_sent"
                ? "not_sent"
                : "not_confirmed",
        };
      }),
    requestMarketCompanyPeerTracking: vi
      .fn<Store["requestMarketCompanyPeerTracking"]>()
      .mockResolvedValue({ outcome: "limit_reached" }),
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
    name: "provena/market-company.track.requested.v1",
  };
}

function workflow(
  store: Store,
  lookup: SourcingCompanyLookupPort,
  available = true,
  sleeps: readonly string[] = [],
) {
  const fn = createTrackMarketCompany(
    new Inngest({ id: "track-market-company-test", isDev: true }),
    store,
    lookup,
    available,
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches is mocked as a step
  // that completes at once.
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

describe("track market company workflow", () => {
  it("declares two runs at once, three crash retries and the tracking event", () => {
    const fn = createTrackMarketCompany(
      new Inngest({ id: "track-market-company-test", isDev: true }),
      db,
      exa("ok"),
      true,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          name: string;
          retries: number;
          triggers: { cron?: string; event?: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("track-market-company-v1");
    expect(options.name).toBe("Track a company a Member or a job asked for");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 2 }]);
    expect(options.triggers).toHaveLength(1);
    expect(options.triggers[0]!.event).toBe(
      "provena/market-company.track.requested.v1",
    );
  });

  it("looks the company up once and records the company Exa confirmed", async () => {
    const lookup = exa({ kind: "ok", rows: [company()] });

    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      marketCompanyId: ids.company,
      outcome: "settled",
      resultCode: "confirmed",
    });
    expect(lookup.calls()).toBe(1);
    expect(db.admitExaCompanyLookup).toHaveBeenCalledTimes(1);
    expect(db.beginMarketTrackingLookup).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobRunId: ids.job,
      skipReason: null,
    });
    expect(vi.mocked(db.recordMarketTrackingLookup).mock.calls[0]![0]).toEqual({
      claimToken: ids.claim,
      finalRound: false,
      jobRunId: ids.job,
      record: {
        costMicroUsd: 7_000,
        costReported: true,
        domain: secretDomain,
        errorCode: null,
        name: secretName,
        outcome: "resolved",
        providerCompanyId: secretExaId,
      },
    });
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
      "series_c",
    ]) {
      expect(serialised).not.toContain(secret);
    }
    assertNoPersonalData("market tracking result", result.result);
    assertNoPersonalData("market tracking log records", logged);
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
          result_code: "confirmed",
          retry_after_ms: null,
          round: 0,
        },
        message: "market_tracking_step",
      },
    ]);
  });

  it("records a company Exa does not confirm, charged, with no company", async () => {
    const result = await workflow(
      db,
      exa({
        kind: "ok",
        rows: [company({ name: "Other Co", website: "https://other.example" })],
      }),
    ).execute({ events: [requestedEvent()] });
    expect(result.result).toEqual({
      jobRunId: ids.job,
      marketCompanyId: null,
      outcome: "settled",
      resultCode: "not_matched",
    });
    expect(
      vi.mocked(db.recordMarketTrackingLookup).mock.calls[0]![0].record,
    ).toMatchObject({ outcome: "unresolved", providerCompanyId: null });
  });

  it("waits for what Exa asked, then looks the company up again, and records the one answer", async () => {
    const lookup = exa("rate_limited", { kind: "ok", rows: [company()] });

    const result = await workflow(db, lookup, true, [
      "wait-for-market-tracking-0",
    ]).execute({ events: [requestedEvent()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      marketCompanyId: ids.company,
      outcome: "settled",
      resultCode: "confirmed",
    });
    expect(lookup.calls()).toBe(2);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledTimes(1);
    expect(db.recordExaCompanyLookupCooldown).toHaveBeenCalledWith({
      admissionId: ids.outbox,
      retryAfterMs: 7_000,
    });
    expect(
      vi
        .mocked(db.recordMarketTrackingLookup)
        .mock.calls.map(([command]) => [
          command.finalRound,
          command.record.outcome,
        ]),
    ).toEqual([
      [false, "not_sent"],
      [false, "resolved"],
    ]);
  });

  it("ends the job as rate limited after three rounds instead of handing it back again", async () => {
    const lookup = exa("rate_limited");

    const result = await workflow(db, lookup, true, [
      "wait-for-market-tracking-0",
      "wait-for-market-tracking-1",
    ]).execute({ events: [requestedEvent()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobRunId: ids.job,
      marketCompanyId: null,
      outcome: "settled",
      resultCode: "provider_rate_limited",
    });
    expect(lookup.calls()).toBe(3);
    expect(
      vi
        .mocked(db.recordMarketTrackingLookup)
        .mock.calls.map(([command]) => command.finalRound),
    ).toEqual([false, false, true]);
  });

  it("hands the job back when the shared gate stays busy, and ends it on the last round", async () => {
    db = database({
      admitExaCompanyLookup: vi
        .fn<Store["admitExaCompanyLookup"]>()
        .mockResolvedValue({ outcome: "waiting", retryAfterMs: 60_000 }),
    });
    const lookup = exa("ok");
    const result = await workflow(db, lookup, true, [
      "wait-for-market-tracking-0",
      "wait-for-market-tracking-1",
    ]).execute({ events: [requestedEvent()] });
    expect(result.result).toEqual({
      jobRunId: ids.job,
      marketCompanyId: null,
      outcome: "settled",
      resultCode: "gate_busy",
    });
    expect(
      vi
        .mocked(db.failMarketTrackingRequest)
        .mock.calls.map(([command]) => command.release),
    ).toEqual([true, true, false]);
    expect(lookup.calls()).toBe(0);
  });

  it("ends the job configuration unavailable, and reserves and sends nothing, without the gate and the key", async () => {
    const lookup = exa("ok");
    const result = await workflow(db, lookup, false).execute({
      events: [requestedEvent()],
    });

    expect(result.result).toEqual({
      jobRunId: ids.job,
      marketCompanyId: null,
      outcome: "settled",
      resultCode: "configuration_unavailable",
    });
    expect(db.failMarketTrackingRequest).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobRunId: ids.job,
      release: false,
      resultCode: "configuration_unavailable",
    });
    expect(db.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(db.beginMarketTrackingLookup).not.toHaveBeenCalled();
    expect(lookup.calls()).toBe(0);
  });

  it("asks for a retry when another claim holds the lease", async () => {
    db = database({
      claimMarketTrackingRequest: vi
        .fn<Store["claimMarketTrackingRequest"]>()
        .mockResolvedValue({
          outcome: "busy",
          retryAt: "2026-11-29T12:11:00.000Z",
        }),
    });
    const lookup = exa("ok");

    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });

    expect(result.error).toBeDefined();
    expect(
      JSON.stringify((result.error as { message?: string }).message ?? ""),
    ).toContain("market_tracking_busy");
    expect(db.admitExaCompanyLookup).not.toHaveBeenCalled();
    expect(lookup.calls()).toBe(0);
  });

  it.each(["stale", "not_found"] as const)(
    "returns at once when the claim says %s",
    async (outcome) => {
      db = database({
        claimMarketTrackingRequest: vi
          .fn<Store["claimMarketTrackingRequest"]>()
          .mockResolvedValue({ outcome }),
      });
      const result = await workflow(db, exa("ok")).execute({
        events: [requestedEvent()],
      });
      expect(result.result).toEqual({
        jobRunId: ids.job,
        marketCompanyId: null,
        outcome,
        resultCode: null,
      });
    },
  );

  it("returns interrupted, with its code, when the claim settled a lookup a crash left behind", async () => {
    db = database({
      claimMarketTrackingRequest: vi
        .fn<Store["claimMarketTrackingRequest"]>()
        .mockResolvedValue({ outcome: "interrupted" }),
    });
    const lookup = exa("ok");
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });
    expect(result.result).toEqual({
      jobRunId: ids.job,
      marketCompanyId: null,
      outcome: "interrupted",
      resultCode: "lookup_interrupted",
    });
    expect(lookup.calls()).toBe(0);
  });

  it("makes no lookup when the cap is reached", async () => {
    db = database({
      beginMarketTrackingLookup: vi
        .fn<Store["beginMarketTrackingLookup"]>()
        .mockResolvedValue({ outcome: "cap_reached" }),
    });
    const lookup = exa("ok");
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });
    expect(result.result).toEqual({
      jobRunId: ids.job,
      marketCompanyId: null,
      outcome: "settled",
      resultCode: "cap_reached",
    });
    expect(lookup.calls()).toBe(0);
    expect(db.recordMarketTrackingLookup).not.toHaveBeenCalled();
  });

  it("does not retry the lookup when the database refuses the record", async () => {
    db = database({
      recordMarketTrackingLookup: vi
        .fn<Store["recordMarketTrackingLookup"]>()
        .mockResolvedValue({
          marketCompanyId: null,
          outcome: "invalid_request",
          requestStatus: null,
        }),
    });
    const lookup = exa({ kind: "ok", rows: [company()] });
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });
    expect(result.error).toBeDefined();
    expect(
      JSON.stringify((result.error as { message?: string }).message ?? ""),
    ).toContain("market_tracking_record_refused");
    expect(lookup.calls()).toBe(1);
  });

  it("fails the step when the database is unavailable, so the crash retry runs", async () => {
    db = database({
      claimMarketTrackingRequest: vi
        .fn<Store["claimMarketTrackingRequest"]>()
        .mockRejectedValue(new Error("database unavailable")),
    });
    const lookup = exa("ok");
    const result = await workflow(db, lookup).execute({
      events: [requestedEvent()],
    });
    expect(result.error).toBeDefined();
    expect(lookup.calls()).toBe(0);
    expect(logged).toEqual([]);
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
      const fn = createTrackMarketCompany(
        new Inngest({ id: "track-market-company-test", isDev: true }),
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
      expect(db.deadLetterMarketTrackingRequest).toHaveBeenCalledWith(ids.job);
      expect(handler.steps).toEqual(["dead-letter-market-tracking-request"]);
    });

    it("waits through each live lease before dead-lettering", async () => {
      vi.mocked(db.deadLetterMarketTrackingRequest)
        .mockResolvedValueOnce({
          outcome: "busy",
          retryAt: "2026-11-29T12:11:00.000Z",
        })
        .mockResolvedValueOnce({ outcome: "dead_lettered" });
      const handler = failure(db);

      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(handler.steps).toEqual([
        "dead-letter-market-tracking-request",
        "wait-for-market-tracking-lease",
        "dead-letter-market-tracking-request-after-lease-1",
      ]);
      expect(handler.wakeTimes).toEqual([new Date("2026-11-29T12:11:01.000Z")]);
    });
  });
});
