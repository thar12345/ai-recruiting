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
  BeginMarketCompanyEnrichmentPortResult,
  ClaimedMarketCompanyEnrichment,
  ClaimMarketCompanyEnrichmentsPortResult,
  MarketCompanyEnrichmentWorkerPort,
  RecordMarketCompanyEnrichmentCommand,
} from "@provena/application";
import {
  assertNoPersonalData,
  FakeMarketCompanyEnrichment,
} from "@provena/testkit";

import {
  createRefreshMarketCompanyEnrichment,
  marketCompanyEnrichmentSchedule,
} from "./refresh-market-company-enrichment";

type Doors = Pick<
  MarketCompanyEnrichmentWorkerPort,
  | "beginMarketCompanyEnrichment"
  | "claimMarketCompanyEnrichments"
  | "recordMarketCompanyEnrichment"
  | "recordMarketCompanyEnrichmentIdentity"
>;

const correlation = "00000000-0000-4000-8000-000000000f01";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-11-29T01:47:00.000Z");

const known = (n: number): ClaimedMarketCompanyEnrichment => ({
  band: "never_enriched",
  crustCompanyId: String(1000 + n),
  identity: "known",
  marketCompanyId: id(n),
});
const claim = (
  companies: readonly ClaimedMarketCompanyEnrichment[],
  interruptedCount = 0,
): ClaimMarketCompanyEnrichmentsPortResult =>
  companies.length === 0
    ? { companies: [], interruptedCount, outcome: "empty" }
    : { companies, interruptedCount, outcome: "claimed" };
const admitted = (n: number): BeginMarketCompanyEnrichmentPortResult => ({
  companyDomain: null,
  companyName: null,
  crustCompanyId: String(1000 + n),
  fetchId: id(500 + n),
  nextEligibleAt: null,
  outcome: "admitted",
});
const refused = (
  outcome: BeginMarketCompanyEnrichmentPortResult["outcome"],
  nextEligibleAt: string | null = null,
): BeginMarketCompanyEnrichmentPortResult => ({
  companyDomain: null,
  companyName: null,
  crustCompanyId: null,
  fetchId: null,
  nextEligibleAt,
  outcome,
});

function doors(claims: readonly ClaimMarketCompanyEnrichmentsPortResult[]) {
  let index = 0;
  return {
    beginMarketCompanyEnrichment: vi
      .fn<Doors["beginMarketCompanyEnrichment"]>()
      .mockImplementation(async (command) =>
        admitted(Number(command.marketCompanyId.slice(-12))),
      ),
    claimMarketCompanyEnrichments: vi
      .fn<Doors["claimMarketCompanyEnrichments"]>()
      .mockImplementation(async () => {
        const next = claims[index] ?? claim([]);
        index += 1;
        return next;
      }),
    recordMarketCompanyEnrichment: vi
      .fn<Doors["recordMarketCompanyEnrichment"]>()
      .mockImplementation(
        async (command: RecordMarketCompanyEnrichmentCommand) => ({
          outcome: "recorded",
          rowsAdded: command.outcome === "completed" ? 2 : null,
        }),
      ),
    recordMarketCompanyEnrichmentIdentity: vi
      .fn<Doors["recordMarketCompanyEnrichmentIdentity"]>()
      .mockResolvedValue({ outcome: "recorded" }),
  } satisfies Doors;
}

function workflow(
  store: Doors,
  provider: FakeMarketCompanyEnrichment,
  available = true,
  sleeps: readonly string[] = [],
) {
  const fn = createRefreshMarketCompanyEnrichment(
    new Inngest({ id: "refresh-market-company-enrichment-test", isDev: true }),
    store,
    provider,
    available,
    { correlationId: () => correlation, now: () => now },
  );
  // The engine does not resolve a sleep on its own, so each sleep a test reaches is mocked as a step that
  // completes at once.
  return new InngestTestEngine({
    function: fn,
    steps: sleeps.map((stepId) => ({ handler: () => undefined, id: stepId })),
  });
}

const cronEvent = { data: {}, name: "inngest/scheduled.timer" };

beforeEach(() => {
  logged.length = 0;
});

describe("refresh the monthly market company enrichment", () => {
  it("declares one run at a time, three crash retries, no failure handler and a daily cron at 01:47 UTC", () => {
    const fn = createRefreshMarketCompanyEnrichment(
      new Inngest({
        id: "refresh-market-company-enrichment-test",
        isDev: true,
      }),
      doors([]),
      new FakeMarketCompanyEnrichment(),
      true,
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          onFailure?: unknown;
          retries: number;
          triggers: { cron?: string; event?: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("refresh-market-company-enrichment-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.onFailure).toBeUndefined();
    expect(options.triggers).toEqual([{ cron: "CRON_TZ=UTC 47 1 * * *" }]);
    expect(marketCompanyEnrichmentSchedule).toBe("CRON_TZ=UTC 47 1 * * *");
  });

  it("calls no door without the gate and the Crustdata key", async () => {
    const store = doors([claim([known(1)])]);
    const provider = new FakeMarketCompanyEnrichment();
    const result = await workflow(store, provider, false).execute({
      events: [cronEvent],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "configuration_unavailable",
      rounds: 0,
      stopReason: "configuration_unavailable",
    });
    for (const door of Object.values(store))
      expect(door).not.toHaveBeenCalled();
    expect(provider.identifyCalls).toEqual([]);
    expect(provider.fetchCalls).toEqual([]);
    expect(Object.keys(result.state)).toHaveLength(1);
  });

  it("works every batch and ends when nothing is left, with counts only", async () => {
    const store = doors([
      claim([known(1), known(2)], 1),
      claim([known(3)]),
      claim([]),
    ]);
    const provider = new FakeMarketCompanyEnrichment();
    const result = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      counts: {
        ambiguous: 0,
        claimed: 3,
        failed: 0,
        fetched: 3,
        identified: 0,
        interrupted: 1,
        notFound: 0,
        refused: 0,
        rowsAdded: 6,
        unresolved: 0,
      },
      outcome: "done",
      rounds: 3,
      stopReason: "nothing_left",
      waits: 0,
    });
    expect(provider.fetchCalls).toEqual(["1001", "1002", "1003"]);
    // Each round leaves out the companies the run has finished with.
    expect(store.claimMarketCompanyEnrichments.mock.calls).toEqual([
      [{ excludedMarketCompanyIds: [], limit: 5 }],
      [{ excludedMarketCompanyIds: [id(1), id(2)], limit: 5 }],
      [{ excludedMarketCompanyIds: [id(1), id(2), id(3)], limit: 5 }],
    ]);
    assertNoPersonalData("enrichment result", result.result);
    assertNoPersonalData("enrichment logs", logged);
    expect(logged.map((entry) => entry.message)).toEqual([
      "market_company_enrichment_step",
      "market_company_enrichment_step",
      "market_company_enrichment_step",
    ]);
    expect(Object.keys(logged[0]!.fields).sort()).toEqual([
      "ambiguous",
      "claimed",
      "failed",
      "fetched",
      "identified",
      "interrupted",
      "not_found",
      "outcome",
      "refused",
      "round",
      "rows_added",
      "stop_reason",
      "unresolved",
    ]);
  });

  it("stops at the cap in the middle of a batch, and the next run resumes with the companies left", async () => {
    const first = doors([claim([known(1), known(2), known(3)])]);
    first.beginMarketCompanyEnrichment.mockImplementation(async (command) =>
      command.marketCompanyId === id(2)
        ? refused("cap_reached")
        : admitted(Number(command.marketCompanyId.slice(-12))),
    );
    const provider = new FakeMarketCompanyEnrichment();
    const stopped = await workflow(first, provider).execute({
      events: [cronEvent],
    });
    expect(stopped.result).toMatchObject({
      counts: { claimed: 2, fetched: 1 },
      outcome: "stopped",
      rounds: 1,
      stopReason: "cap_reached",
    });
    expect(provider.fetchCalls).toEqual(["1001"]);
    expect(first.claimMarketCompanyEnrichments).toHaveBeenCalledTimes(1);

    // The next day the database still names the two companies that were not fetched.
    const second = doors([claim([known(2), known(3)]), claim([])]);
    const resumed = await workflow(
      second,
      new FakeMarketCompanyEnrichment(),
    ).execute({
      events: [cronEvent],
    });
    expect(resumed.result).toMatchObject({
      counts: { fetched: 2 },
      outcome: "done",
    });
  });

  it("ends the run at the daily share", async () => {
    const store = doors([claim([known(1)])]);
    store.beginMarketCompanyEnrichment.mockResolvedValue(
      refused("daily_limit_reached"),
    );
    const result = await workflow(
      store,
      new FakeMarketCompanyEnrichment(),
    ).execute({
      events: [cronEvent],
    });
    expect(result.result).toMatchObject({
      outcome: "stopped",
      stopReason: "daily_limit_reached",
    });
  });

  it("sleeps until the pacing allows another call, then goes on", async () => {
    const store = doors([claim([known(1)]), claim([known(1)]), claim([])]);
    store.beginMarketCompanyEnrichment
      .mockResolvedValueOnce(refused("waiting", "2026-11-29T01:47:04.000Z"))
      .mockResolvedValue(admitted(1));
    const provider = new FakeMarketCompanyEnrichment();
    const result = await workflow(store, provider, true, [
      "wait-for-crustdata-pacing-0",
    ]).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(provider.fetchCalls).toEqual(["1001"]);
    expect(result.result).toMatchObject({
      outcome: "done",
      rounds: 2,
      waits: 1,
    });
    expect(store.claimMarketCompanyEnrichments.mock.calls[1]).toEqual([
      { excludedMarketCompanyIds: [], limit: 5 },
    ]);
  });

  it("ends the run with an account-level failure of the provider", async () => {
    const store = doors([claim([known(1), known(2)])]);
    const provider = new FakeMarketCompanyEnrichment({
      fetch: {
        "1001": {
          errorCode: "provider_credits_exhausted",
          outcome: "refused",
          retryAfterMs: null,
        },
      },
    });
    const result = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    expect(result.result).toMatchObject({
      counts: { claimed: 1, refused: 1 },
      outcome: "stopped",
      stopReason: "provider_credits_exhausted",
    });
    expect(provider.fetchCalls).toEqual(["1001"]);
  });

  it("surfaces a failing door so the run retries, and a retry does not send a company that was recorded", async () => {
    const store = doors([claim([known(1)])]);
    store.recordMarketCompanyEnrichment.mockRejectedValueOnce(
      new Error("database unavailable"),
    );
    const provider = new FakeMarketCompanyEnrichment();
    const failed = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    expect(failed.error).toBeDefined();
    expect(JSON.stringify(failed.error)).toContain("database unavailable");
    expect(provider.fetchCalls).toEqual(["1001"]);

    // The call was fenced in the database before it was made, so the retry finds the company fetched.
    const retry = doors([claim([known(1)]), claim([])]);
    retry.beginMarketCompanyEnrichment.mockResolvedValueOnce(
      refused("not_eligible"),
    );
    const retried = await workflow(retry, provider).execute({
      events: [cronEvent],
    });
    expect(retried.error).toBeUndefined();
    expect(provider.fetchCalls).toEqual(["1001"]);
    expect(retried.result).toMatchObject({ outcome: "done" });
  });

  it("ends with round_limit after forty rounds that never stop", async () => {
    const claims = Array.from({ length: 41 }, (_unused, index) =>
      claim([known(index + 1)]),
    );
    const store = doors(claims);
    const result = await workflow(
      store,
      new FakeMarketCompanyEnrichment(),
    ).execute({
      events: [cronEvent],
    });
    expect(result.result).toMatchObject({
      counts: { fetched: 40 },
      outcome: "stopped",
      rounds: 40,
      stopReason: "round_limit",
    });
    expect(store.claimMarketCompanyEnrichments).toHaveBeenCalledTimes(40);
  });

  it("does not spend a round on a pacing wait, so forty rounds still make forty calls with a wait before each", async () => {
    const claims = Array.from({ length: 90 }, (_unused, index) =>
      claim([known(Math.floor(index / 2) + 1)]),
    );
    const store = doors(claims);
    let begins = 0;
    store.beginMarketCompanyEnrichment.mockImplementation(async (command) => {
      begins += 1;
      return begins % 2 === 1
        ? refused("waiting", "2026-11-29T01:47:04.000Z")
        : admitted(Number(command.marketCompanyId.slice(-12)));
    });
    const provider = new FakeMarketCompanyEnrichment();
    const result = await workflow(
      store,
      provider,
      true,
      Array.from(
        { length: 45 },
        (_unused, index) => `wait-for-crustdata-pacing-${index * 2}`,
      ),
    ).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(provider.fetchCalls).toHaveLength(40);
    expect(result.result).toMatchObject({
      counts: { fetched: 40 },
      outcome: "stopped",
      rounds: 40,
      stopReason: "round_limit",
      waits: 40,
    });
    expect(store.claimMarketCompanyEnrichments).toHaveBeenCalledTimes(80);
  });

  it("ends with round_limit after four hundred waits when the pacing never lets a call through", async () => {
    const store = doors([]);
    store.claimMarketCompanyEnrichments.mockResolvedValue(claim([known(1)]));
    store.beginMarketCompanyEnrichment.mockResolvedValue(
      refused("waiting", "2026-11-29T01:47:04.000Z"),
    );
    const provider = new FakeMarketCompanyEnrichment();
    const result = await workflow(
      store,
      provider,
      true,
      Array.from(
        { length: 400 },
        (_unused, index) => `wait-for-crustdata-pacing-${index}`,
      ),
    ).execute({ events: [cronEvent] });
    expect(result.error).toBeUndefined();
    expect(provider.fetchCalls).toEqual([]);
    expect(result.result).toMatchObject({
      outcome: "stopped",
      rounds: 0,
      stopReason: "round_limit",
      waits: 400,
    });
    expect(store.claimMarketCompanyEnrichments).toHaveBeenCalledTimes(400);
  }, 60_000);

  it("returns no name, domain, investor or figure of a company", async () => {
    const store = doors([
      claim([
        known(1),
        {
          band: "oldest",
          crustCompanyId: null,
          identity: "identify",
          marketCompanyId: id(2),
        },
      ]),
      claim([]),
    ]);
    store.beginMarketCompanyEnrichment.mockImplementation(async (command) =>
      command.stage === "identify"
        ? {
            companyDomain: "canaryquartz.example",
            companyName: "Canary Payments Quartz",
            crustCompanyId: null,
            fetchId: null,
            nextEligibleAt: null,
            outcome: "admitted",
          }
        : admitted(Number(command.marketCompanyId.slice(-12))),
    );
    const provider = new FakeMarketCompanyEnrichment({
      fetch: {
        "1001": {
          answer: {
            droppedCount: 0,
            functionHeadcount: [],
            functionHeadcountStatus: "stored",
            fundingRounds: [
              {
                amountUsd: 123_456_789,
                announcedOn: "2025-06-01",
                leadInvestors: ["PRIVATE_INVESTOR_PERSON"],
                roundType: "series_a",
              },
            ],
            fundingStatus: "stored",
            openJobs: [],
            openJobsStatus: "stored",
          },
          creditsUsedMilli: 2000,
          matched: true,
          outcome: "accepted",
        },
      },
    });
    const result = await workflow(store, provider).execute({
      events: [cronEvent],
    });
    const text = JSON.stringify({
      logged,
      result: result.result,
      state: result.state,
    });
    for (const word of [
      "Canary Payments Quartz",
      "canaryquartz",
      "PRIVATE_INVESTOR_PERSON",
      "123456789",
    ]) {
      expect(text).not.toContain(word);
    }
    assertNoPersonalData("enrichment logs", logged);
  });
});
