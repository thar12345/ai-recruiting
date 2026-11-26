import { describe, expect, it, vi } from "vitest";

import {
  ensureCompanyFacts,
  type CompanyFactsStorePort,
  type CompanyFactsView,
} from "../src/sourcing-company-facts.ts";
import {
  createExaCompanyFactsProvider,
  exaCompanyLookupPriceMicroUsd,
  exaRoundToken,
  snapshotFromEntity,
} from "../src/sourcing-company-facts-exa.ts";
import type {
  SourcingCompanyLookupCompany,
  SourcingCompanyLookupOutcome,
  SourcingCompanyLookupPort,
} from "../src/sourcing-company-lookup-port.ts";

const company = (
  overrides: Partial<SourcingCompanyLookupCompany> = {},
): SourcingCompanyLookupCompany => ({
  description: null,
  fundingTotalUsd: 4_717_125_000,
  foundedYear: 2018,
  headcount: 120,
  headquarters: null,
  latestRound: { amountUsd: 9_000_000, date: "2026-09-01", name: "Series B" },
  name: "Northwind Synthetic",
  providerCompanyId: "synthetic-company-1",
  ...overrides,
});

const accepted = (
  value: readonly SourcingCompanyLookupCompany[],
  costMicroUsd: number | null = 7_000,
): SourcingCompanyLookupOutcome => ({
  dispatched: true,
  metadata: { costMicroUsd, requestId: null, retryAfterMs: null },
  outcome: "accepted",
  value,
});

function lookupReturning(
  ...outcomes: SourcingCompanyLookupOutcome[]
): SourcingCompanyLookupPort & { calls: { query: string }[] } {
  const calls: { query: string }[] = [];
  let index = 0;
  return {
    calls,
    lookup: async (request) => {
      calls.push({ query: request.query });
      const outcome = outcomes[Math.min(index, outcomes.length - 1)]!;
      index += 1;
      return outcome;
    },
    provider: "exa",
  };
}

const context = {
  correlationId: "job",
  now: () => new Date("2026-10-15T00:00:00.000Z"),
};

describe("createExaCompanyFactsProvider", () => {
  it("persists the image only from the exact matching company", async () => {
    const lookup = lookupReturning(
      accepted([
        company({
          providerCompanyId: "another-company",
          logoUrl: "https://cdn.example.com/wrong.png",
        }),
        company({ logoUrl: "https://cdn.example.com/right.png" }),
      ]),
    );
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([["synthetic-company-1", "Northwind Synthetic"]]),
      context,
    );
    const result = await provider.searchByIds(["synthetic-company-1"]);
    expect(result.results[0]?.logoUrl).toBe(
      "https://cdn.example.com/right.png",
    );
  });

  it("accepts only the entity whose id is the stint's id and writes its facts", async () => {
    const lookup = lookupReturning(
      accepted([
        company({ providerCompanyId: "someone-else", headcount: 5 }),
        company(),
      ]),
    );
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([["synthetic-company-1", "Northwind Synthetic"]]),
      context,
    );
    const result = await provider.searchByIds(["synthetic-company-1"]);
    expect(lookup.calls).toEqual([{ query: "Northwind Synthetic" }]);
    expect(result.results).toEqual([
      {
        acquisitionStatus: null,
        description: null,
        growthPctTwelveMonthToday: null,
        headcountTotal: 120,
        ipoOn: null,
        lastFundraiseOn: "2026-09-01",
        lastRoundType: "series_b",
        logoUrl: null,
        matched: true,
        name: "Northwind Synthetic",
        provider: "exa",
        providerCompanyId: "synthetic-company-1",
        totalInvestmentUsd: 4_717_125_000,
        yearFounded: 2018,
      },
    ]);
    expect(result.costMicroUsd).toBe(7_000);
    expect(result.creditsUsedMilli).toBeNull();
  });

  it("writes the company's description with its facts, bounded again at the write", async () => {
    const lookup = lookupReturning(
      accepted([
        company({
          description: `Sells\u0007 scheduling software.\n${"x".repeat(1_500)}`,
        }),
      ]),
    );
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([["synthetic-company-1", "Northwind Synthetic"]]),
      context,
    );
    const { results } = await provider.searchByIds(["synthetic-company-1"]);
    const description = results[0]?.description ?? "";
    expect(description.startsWith("Sells scheduling software. xxx")).toBe(true);
    expect(description).toHaveLength(1_000);
  });

  it("writes no description for a miss or a lookup that reported none", async () => {
    const miss = createExaCompanyFactsProvider(
      lookupReturning(
        accepted([
          company({ description: "Someone else.", providerCompanyId: "x" }),
        ]),
      ),
      new Map([["synthetic-company-1", "Northwind Synthetic"]]),
      context,
    );
    expect(
      (await miss.searchByIds(["synthetic-company-1"])).results[0]?.description,
    ).toBeNull();
    const none = createExaCompanyFactsProvider(
      lookupReturning(accepted([company({ description: "  " })])),
      new Map([["synthetic-company-1", "Northwind Synthetic"]]),
      context,
    );
    expect(
      (await none.searchByIds(["synthetic-company-1"])).results[0]?.description,
    ).toBeNull();
  });

  it("writes a name-only snapshot of nulls when no entity matches, so the miss is cached", async () => {
    const lookup = lookupReturning(
      accepted([company({ providerCompanyId: "someone-else" })]),
    );
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([["synthetic-company-1", "Northwind Synthetic"]]),
      context,
    );
    const { results } = await provider.searchByIds(["synthetic-company-1"]);
    expect(results).toEqual([
      expect.objectContaining({
        matched: false,
        headcountTotal: null,
        lastFundraiseOn: null,
        lastRoundType: null,
        name: "Northwind Synthetic",
        provider: "exa",
        providerCompanyId: "synthetic-company-1",
        totalInvestmentUsd: null,
        yearFounded: null,
      }),
    ]);
  });

  it("makes no lookup for an id whose employer has no name", async () => {
    const lookup = lookupReturning(accepted([company()]));
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([["synthetic-company-1", null]]),
      context,
    );
    const result = await provider.searchByIds(["synthetic-company-1"]);
    expect(lookup.calls).toEqual([]);
    expect(result.results).toEqual([]);
    expect(result.costMicroUsd).toBe(0);
  });

  it("drops what a snapshot's constraints would refuse instead of failing the batch", async () => {
    const lookup = lookupReturning(
      accepted([
        company({
          foundedYear: 1200,
          fundingTotalUsd: -5,
          headcount: 12.5,
          latestRound: { amountUsd: null, date: "not a date", name: "???" },
        }),
      ]),
    );
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([["synthetic-company-1", "Northwind Synthetic"]]),
      context,
    );
    const { results } = await provider.searchByIds(["synthetic-company-1"]);
    expect(results[0]).toMatchObject({
      headcountTotal: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      totalInvestmentUsd: null,
      yearFounded: null,
    });
  });

  it("stops the batch at a refused request, records its Retry-After and bills nothing for it", async () => {
    const onRateLimited = vi.fn(async () => undefined);
    const lookup = lookupReturning(accepted([company()]), {
      dispatched: true,
      errorCode: "provider_rate_limited",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: 7_000 },
      outcome: "failed",
      retryable: true,
    });
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([
        ["synthetic-company-1", "Northwind Synthetic"],
        ["synthetic-company-2", "Contoso Synthetic"],
        ["synthetic-company-3", "Fabrikam Synthetic"],
      ]),
      { ...context, onRateLimited },
    );
    const result = await provider.searchByIds([
      "synthetic-company-1",
      "synthetic-company-2",
      "synthetic-company-3",
    ]);
    expect(lookup.calls).toHaveLength(2);
    expect(onRateLimited).toHaveBeenCalledWith(7_000);
    expect(result.results.map((row) => row.providerCompanyId)).toEqual([
      "synthetic-company-1",
    ]);
    expect(result.costMicroUsd).toBe(7_000);
  });

  it("makes no further lookup once one is refused, in a later call as in the same one", async () => {
    const lookup = lookupReturning({
      dispatched: true,
      errorCode: "provider_rate_limited",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: 7_000 },
      outcome: "failed",
      retryable: true,
    });
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([
        ["synthetic-company-1", "Northwind Synthetic"],
        ["synthetic-company-2", "Contoso Synthetic"],
      ]),
      context,
    );
    expect(provider.halted?.()).toBe(false);
    await provider.searchByIds(["synthetic-company-1"]);
    expect(provider.halted?.()).toBe(true);
    const later = await provider.searchByIds(["synthetic-company-2"]);
    expect(later.results).toEqual([]);
    expect(later.costMicroUsd).toBe(0);
    expect(lookup.calls).toHaveLength(1);
  });

  it("reports an unknown cost for an ambiguous lookup, so the caller charges the worst case", async () => {
    const lookup = lookupReturning({
      dispatched: true,
      errorCode: "provider_timeout",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
      outcome: "ambiguous",
    });
    const provider = createExaCompanyFactsProvider(
      lookup,
      new Map([["synthetic-company-1", "Northwind Synthetic"]]),
      context,
    );
    const result = await provider.searchByIds(["synthetic-company-1"]);
    expect(result.results).toEqual([]);
    expect(result.costMicroUsd).toBeNull();
  });

  it("returns no history to fetch", async () => {
    const provider = createExaCompanyFactsProvider(
      lookupReturning(accepted([])),
      new Map(),
      context,
    );
    await expect(provider.enrich(["synthetic-company-1"])).resolves.toEqual({
      creditsUsedMilli: null,
      results: [],
    });
    expect(provider.name).toBe("exa");
  });
});

describe("exaRoundToken", () => {
  it("turns a round name into the token the stage readers expect", () => {
    expect(exaRoundToken("Series B")).toBe("series_b");
    expect(exaRoundToken("Pre-Seed")).toBe("pre_seed");
    expect(exaRoundToken("  IPO ")).toBe("ipo");
    expect(exaRoundToken("???")).toBeNull();
    expect(exaRoundToken(null)).toBeNull();
    expect(exaRoundToken("x".repeat(81))).toBeNull();
  });
});

function fakeExaStore(initial: readonly string[] = []) {
  const cache = new Map<string, CompanyFactsView>();
  for (const id of initial) {
    cache.set(id, {
      acquisitionStatus: null,
      description: null,
      descriptionObservedAt: null,
      fundingRounds: [],
      growthPctTwelveMonthToday: null,
      headcountTotal: null,
      history: [],
      historyStatus: "none",
      ipoOn: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      provider: "exa",
      providerCompanyId: id,
      snapshotObservedAt: "2026-10-01T00:00:00.000Z",
      totalInvestmentUsd: null,
      yearFounded: null,
    });
  }
  const providers: string[] = [];
  const store: CompanyFactsStorePort = {
    admit: vi.fn(async () => ({ outcome: "admitted" as const })),
    loadCompanyFacts: async (provider, ids) => {
      providers.push(provider);
      return new Map(
        ids.flatMap((id) => {
          const view = cache.get(id);
          return view === undefined ? [] : [[id, view] as const];
        }),
      );
    },
    recordHistory: vi.fn(async () => undefined),
    recordSnapshots: async ({ snapshots }) => {
      for (const snapshot of snapshots) {
        cache.set(snapshot.providerCompanyId, {
          acquisitionStatus: snapshot.acquisitionStatus,
          description: null,
          descriptionObservedAt: null,
          fundingRounds: [],
          growthPctTwelveMonthToday: snapshot.growthPctTwelveMonthToday,
          headcountTotal: snapshot.headcountTotal,
          history: [],
          historyStatus: "none",
          ipoOn: snapshot.ipoOn,
          lastFundraiseOn: snapshot.lastFundraiseOn,
          lastRoundType: snapshot.lastRoundType,
          provider: snapshot.provider,
          providerCompanyId: snapshot.providerCompanyId,
          snapshotObservedAt: "2026-10-15T00:00:00.000Z",
          totalInvestmentUsd: snapshot.totalInvestmentUsd,
          yearFounded: snapshot.yearFounded,
        });
      }
    },
    reserveHistory: vi.fn(async () => new Map()),
    reserveSnapshots: async ({ companyIds, provider }) => {
      providers.push(provider);
      return new Map(
        companyIds.map(
          (id) => [id, cache.has(id) ? "fresh" : "reserve"] as const,
        ),
      );
    },
  };
  return { providers, store };
}

const clock = {
  now: () => new Date("2026-10-15T00:00:00.000Z"),
  sleep: async () => undefined,
};

describe("ensureCompanyFacts for Exa", () => {
  const names = new Map([
    ["synthetic-company-1", "Northwind Synthetic"],
    ["synthetic-company-2", "Contoso Synthetic"],
    ["synthetic-company-3", "Fabrikam Synthetic"],
  ]);

  function run(
    lookup: SourcingCompanyLookupPort,
    store: CompanyFactsStorePort,
    budget: number,
    ids: readonly string[],
  ) {
    return ensureCompanyFacts({
      budgetMilli: budget,
      claimToken: "token",
      clock,
      companyIds: ids,
      deadline: new Date("2026-10-15T00:02:00.000Z"),
      jobId: "job",
      planHistory: () => ["synthetic-company-1"],
      provider: createExaCompanyFactsProvider(lookup, names, context),
      runId: "run",
      snapshotBatchSize: 1,
      snapshotPricePerCompany: exaCompanyLookupPriceMicroUsd,
      store,
    });
  }

  it("looks each company up once, admitted one at a time, with no history phase", async () => {
    const { store, providers } = fakeExaStore();
    const lookup = lookupReturning(accepted([company()]));
    const result = await run(lookup, store, 1_000_000, [
      "synthetic-company-1",
      "synthetic-company-2",
    ]);
    expect(lookup.calls).toHaveLength(2);
    expect(store.admit).toHaveBeenCalledTimes(2);
    expect(store.admit).toHaveBeenCalledWith("company_search");
    expect(result.snapshotCalls).toBe(2);
    expect(result.historyCalls).toBe(0);
    expect(store.reserveHistory).not.toHaveBeenCalled();
    expect(store.recordHistory).not.toHaveBeenCalled();
    expect(providers.every((provider) => provider === "exa")).toBe(true);
    // A lookup is billed in micro-dollars, never as Crust credits.
    expect(result.companyCostMicroUsd).toBe(14_000);
    expect(result.companyCreditsUsedMilli).toBe(0);
  });

  it("stops every lookup after a refused one, with one admission, at the batch size the scan uses", async () => {
    const { store } = fakeExaStore();
    const lookup = lookupReturning({
      dispatched: true,
      errorCode: "provider_rate_limited",
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: 7_000 },
      outcome: "failed",
      retryable: true,
    });
    const result = await run(lookup, store, 1_000_000, [
      "synthetic-company-1",
      "synthetic-company-2",
      "synthetic-company-3",
    ]);
    expect(lookup.calls).toHaveLength(1);
    expect(store.admit).toHaveBeenCalledTimes(1);
    expect(result.snapshotCalls).toBe(1);
    expect(result.companyCostMicroUsd).toBe(0);
  });

  it("stops at the dollar budget instead of looking up a company it cannot pay for", async () => {
    const { store } = fakeExaStore();
    const lookup = lookupReturning(accepted([company()]));
    const result = await run(lookup, store, 14_000, [
      "synthetic-company-1",
      "synthetic-company-2",
      "synthetic-company-3",
    ]);
    expect(lookup.calls).toHaveLength(2);
    expect(result.budgetExhausted).toBe(true);
    expect(result.companyCostMicroUsd).toBe(14_000);
  });

  it("charges the lookup price for a lookup that reported no cost", async () => {
    const { store } = fakeExaStore();
    const lookup = lookupReturning(accepted([company()], null));
    const result = await run(lookup, store, 1_000_000, ["synthetic-company-1"]);
    expect(result.companyCostMicroUsd).toBe(exaCompanyLookupPriceMicroUsd);
  });

  it("makes no lookup for a company the cache already holds", async () => {
    const { store } = fakeExaStore(["synthetic-company-1"]);
    const lookup = lookupReturning(accepted([company()]));
    const result = await run(lookup, store, 1_000_000, ["synthetic-company-1"]);
    expect(lookup.calls).toEqual([]);
    expect(result.companyCostMicroUsd).toBe(0);
    expect(result.facts.get("synthetic-company-1")?.provider).toBe("exa");
  });

  it("stops the phase when the gate refuses an admission, leaving the company unread", async () => {
    const { store } = fakeExaStore();
    vi.mocked(store.admit).mockResolvedValue({ outcome: "not_entitled" });
    const lookup = lookupReturning(accepted([company()]));
    const result = await run(lookup, store, 1_000_000, ["synthetic-company-1"]);
    expect(lookup.calls).toEqual([]);
    expect(result.facts.size).toBe(0);
  });
});

describe("ensureCompanyFacts for Exa, with lookups in flight together", () => {
  const startMs = Date.parse("2026-10-15T00:00:00.000Z");
  const latencyMs = 1_200;
  const gateSpacingMs = 100;

  function employers(count: number) {
    const ids = Array.from(
      { length: count },
      (_, index) => `synthetic-company-${String(index + 1)}`,
    );
    const names = new Map<string, string>(
      ids.map((id, index) => [id, `Employer ${String(index + 1)}`]),
    );
    return { ids, names };
  }

  /** A gate that admits one request per `gateSpacingMs` and answers `waiting`
   * with the next eligible time otherwise, as `private.admit_exa_request`
   * does at ten requests a second. */
  function spacedGate(
    refuseAfter: number = Number.POSITIVE_INFINITY,
  ): CompanyFactsStorePort["admit"] & { admittedAt: number[] } {
    let nextEligibleMs = 0;
    const admittedAt: number[] = [];
    const admit = async () => {
      if (admittedAt.length >= refuseAfter) {
        return { outcome: "not_entitled" as const };
      }
      const nowMs = Date.now();
      if (nowMs < nextEligibleMs) {
        return {
          nextEligibleAt: new Date(nextEligibleMs).toISOString(),
          outcome: "waiting" as const,
        };
      }
      nextEligibleMs = nowMs + gateSpacingMs;
      admittedAt.push(nowMs);
      return { outcome: "admitted" as const };
    };
    return Object.assign(admit, { admittedAt });
  }

  /** A lookup that answers after `latencyMs` of virtual time and counts how
   * many are in flight. `answerFor` picks each call's outcome by its index. */
  function slowLookup(
    names: ReadonlyMap<string, string>,
    answerFor: (index: number) => "accepted" | "refused" = () => "accepted",
  ) {
    const idByName = new Map(
      [...names].map(([id, name]) => [name, id] as const),
    );
    const state = { inFlight: 0, maxInFlight: 0, started: 0 };
    const port: SourcingCompanyLookupPort = {
      lookup: async (request) => {
        const index = state.started;
        state.started += 1;
        state.inFlight += 1;
        state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
        await new Promise((resolve) => setTimeout(resolve, latencyMs));
        state.inFlight -= 1;
        if (answerFor(index) === "refused") {
          return {
            dispatched: true,
            errorCode: "provider_rate_limited",
            metadata: {
              costMicroUsd: null,
              requestId: null,
              retryAfterMs: 7_000,
            },
            outcome: "failed",
            retryable: true,
          };
        }
        return accepted([
          company({
            providerCompanyId: idByName.get(request.query) ?? "unknown",
          }),
        ]);
      },
      provider: "exa",
    };
    return { port, state };
  }

  async function runInVirtualTime(
    count: number,
    options: Readonly<{
      budget?: number;
      concurrency?: number;
      deadlineAfterMs?: number;
      gate?: ReturnType<typeof spacedGate>;
      answerFor?: (index: number) => "accepted" | "refused";
      onRateLimited?: () => Promise<void>;
    }> = {},
  ) {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    try {
      const { ids, names } = employers(count);
      const { store } = fakeExaStore();
      const gate = options.gate ?? spacedGate();
      const reserveSnapshots = vi.fn(store.reserveSnapshots);
      const lookup = slowLookup(names, options.answerFor);
      const provider = createExaCompanyFactsProvider(lookup.port, names, {
        correlationId: "job",
        now: () => new Date(),
        ...(options.onRateLimited === undefined
          ? {}
          : { onRateLimited: options.onRateLimited }),
      });
      const searchByIds = vi.fn(provider.searchByIds);
      const recorded = vi.fn(store.recordSnapshots);
      const promise = ensureCompanyFacts({
        budgetMilli: options.budget ?? 10_000_000,
        claimToken: "token",
        clock: {
          now: () => new Date(),
          sleep: (milliseconds) =>
            new Promise((resolve) => setTimeout(resolve, milliseconds)),
        },
        companyIds: ids,
        deadline: new Date(startMs + (options.deadlineAfterMs ?? 120_000)),
        jobId: "job",
        planHistory: () => [],
        provider: { ...provider, searchByIds },
        reserveBatchSize: 25,
        runId: "run",
        snapshotBatchSize: 1,
        snapshotConcurrency: options.concurrency ?? 10,
        snapshotPricePerCompany: exaCompanyLookupPriceMicroUsd,
        store: {
          ...store,
          admit: gate,
          recordSnapshots: recorded,
          reserveSnapshots,
        },
      });
      await vi.runAllTimersAsync();
      const result = await promise;
      return {
        elapsedMs: Date.now() - startMs,
        gate,
        lookup: lookup.state,
        provider,
        recorded,
        reserveSnapshots,
        result,
        searchByIds,
      };
    } finally {
      vi.useRealTimers();
    }
  }

  it("looks 60 employers up at least four times faster than one at a time, every request admitted", async () => {
    const concurrent = await runInVirtualTime(60);
    const serial = await runInVirtualTime(60, { concurrency: 1 });

    // Virtual milliseconds for 60 lookups at 1.2 s of Exa latency behind a
    // gate admitting ten requests a second: ten workers, admitted 100 ms
    // apart, make six rounds, the last ending 900 ms after the first starts.
    expect({
      concurrentMs: concurrent.elapsedMs,
      serialMs: serial.elapsedMs,
    }).toEqual({ concurrentMs: 8_100, serialMs: 72_000 });
    expect(concurrent.elapsedMs * 4).toBeLessThanOrEqual(serial.elapsedMs);

    expect(concurrent.lookup.started).toBe(60);
    expect(concurrent.lookup.maxInFlight).toBeLessThanOrEqual(10);
    expect(concurrent.lookup.maxInFlight).toBeGreaterThan(1);
    expect(concurrent.gate.admittedAt).toHaveLength(60);
    const gaps = concurrent.gate.admittedAt
      .slice(1)
      .map((at, index) => at - concurrent.gate.admittedAt[index]!);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(gateSpacingMs);
    expect(concurrent.result.snapshotCalls).toBe(60);
    expect(concurrent.result.facts.size).toBe(60);
    expect(concurrent.result.companyCostMicroUsd).toBe(60 * 7_000);
    expect(serial.lookup.maxInFlight).toBe(1);
  });

  it("reserves in batches of 25 while every lookup stays one id", async () => {
    const { reserveSnapshots, searchByIds } = await runInVirtualTime(60);
    expect(
      reserveSnapshots.mock.calls.map(([params]) => params.companyIds.length),
    ).toEqual([25, 25, 10]);
    expect(searchByIds).toHaveBeenCalledTimes(60);
    expect(
      searchByIds.mock.calls.every(([companyIds]) => companyIds.length === 1),
    ).toBe(true);
  });

  it("admits nothing at or after the deadline and still records the lookups in flight", async () => {
    const { elapsedMs, gate, lookup, recorded, result } =
      await runInVirtualTime(60, { deadlineAfterMs: 1_000 });
    expect(result.timedOut).toBe(true);
    expect(gate.admittedAt).toHaveLength(10);
    expect(Math.max(...gate.admittedAt) - startMs).toBeLessThan(1_000);
    expect(lookup.started).toBe(10);
    expect(recorded).toHaveBeenCalledTimes(10);
    expect(result.facts.size).toBe(10);
    expect(result.snapshotCalls).toBe(10);
    expect(result.companyCostMicroUsd).toBe(10 * 7_000);
    expect(elapsedMs).toBeLessThan(2_500);
  });

  it("holds each lookup's worst case against the budget so racing lookups cannot overspend", async () => {
    const { gate, lookup, result } = await runInVirtualTime(60, {
      budget: 15 * 7_000,
    });
    expect(lookup.started).toBe(15);
    expect(gate.admittedAt).toHaveLength(15);
    expect(result.budgetExhausted).toBe(true);
    expect(result.companyCostMicroUsd).toBe(105_000);
    expect(result.facts.size).toBe(15);
  });

  it("spends a budget a cheaper answer freed, instead of stopping on the worst case in flight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    try {
      const { ids, names } = employers(4);
      const { store } = fakeExaStore();
      const idByName = new Map(
        [...names].map(([id, name]) => [name, id] as const),
      );
      let started = 0;
      const lookup: SourcingCompanyLookupPort = {
        lookup: async (request) => {
          started += 1;
          await new Promise((resolve) => setTimeout(resolve, latencyMs));
          return accepted(
            [company({ providerCompanyId: idByName.get(request.query)! })],
            1_000,
          );
        },
        provider: "exa",
      };
      const promise = ensureCompanyFacts({
        // Two lookups are held at 7,000 each; at 1,000 each they leave room
        // for the other two.
        budgetMilli: 2 * 7_000,
        claimToken: "token",
        clock: {
          now: () => new Date(),
          sleep: (milliseconds) =>
            new Promise((resolve) => setTimeout(resolve, milliseconds)),
        },
        companyIds: ids,
        deadline: new Date(startMs + 120_000),
        jobId: "job",
        planHistory: () => [],
        provider: createExaCompanyFactsProvider(lookup, names, {
          correlationId: "job",
          now: () => new Date(),
        }),
        runId: "run",
        snapshotBatchSize: 1,
        snapshotConcurrency: 10,
        snapshotPricePerCompany: exaCompanyLookupPriceMicroUsd,
        store: { ...store, admit: spacedGate() },
      });
      await vi.runAllTimersAsync();
      const result = await promise;
      expect(started).toBe(4);
      expect(result.budgetExhausted).toBe(false);
      expect(result.companyCostMicroUsd).toBe(4_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops admitting at a refused lookup, records the accepted ones in flight and the cooldown once", async () => {
    const onRateLimited = vi.fn(async () => undefined);
    const { gate, lookup, provider, recorded, result } = await runInVirtualTime(
      60,
      {
        answerFor: (index) =>
          index === 2 || index === 3 ? "refused" : "accepted",
        onRateLimited,
      },
    );
    expect(provider.halted?.()).toBe(true);
    expect(onRateLimited).toHaveBeenCalledTimes(1);
    expect(onRateLimited).toHaveBeenCalledWith(7_000);
    // Ten workers were admitted 100 ms apart; the first two finished (at
    // 1,200 and 1,300 ms) and were admitted again before the third's refusal
    // arrived at 1,400 ms. Nothing is admitted after it.
    expect(lookup.started).toBe(12);
    expect(gate.admittedAt).toHaveLength(12);
    expect(result.facts.size).toBe(10);
    expect(recorded).toHaveBeenCalledTimes(10);
    // A refused request is not billed.
    expect(result.companyCostMicroUsd).toBe(10 * 7_000);
  });

  it("stops further admissions when the gate refuses one, without throwing", async () => {
    const gate = spacedGate(3);
    const { lookup, result } = await runInVirtualTime(60, { gate });
    expect(gate.admittedAt).toHaveLength(3);
    expect(lookup.started).toBe(3);
    expect(result.facts.size).toBe(3);
    expect(result.timedOut).toBe(false);
  });

  it("sends nothing for an admission granted after a dispatch failed", async () => {
    const { names } = employers(3);
    const { store } = fakeExaStore();
    const lookup = lookupReturning(accepted([company()]));
    let releaseSecondAdmission = () => {};
    const secondAdmission = new Promise<void>((resolve) => {
      releaseSecondAdmission = resolve;
    });
    let admissions = 0;
    const result = await ensureCompanyFacts({
      budgetMilli: 10_000_000,
      claimToken: "token",
      clock,
      companyIds: [...names.keys()],
      deadline: new Date("2026-10-15T00:02:00.000Z"),
      jobId: "job",
      planHistory: () => [],
      provider: createExaCompanyFactsProvider(lookup, names, context),
      runId: "run",
      snapshotBatchSize: 1,
      snapshotConcurrency: 2,
      snapshotPricePerCompany: exaCompanyLookupPriceMicroUsd,
      store: {
        ...store,
        // The first worker is admitted at once; the second is at the gate
        // until the first worker's dispatch has failed.
        admit: async () => {
          admissions += 1;
          if (admissions === 2) await secondAdmission;
          return { outcome: "admitted" as const };
        },
        recordSnapshots: async () => {
          setTimeout(releaseSecondAdmission, 0);
          throw new Error("write down");
        },
      },
    }).catch((error: unknown) => error);

    expect(result).toEqual(new Error("write down"));
    expect(admissions).toBe(2);
    expect(lookup.calls).toHaveLength(1);
  });

  it("lets the lookups in flight finish and be recorded when one fails, then rethrows", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    try {
      const { ids, names } = employers(30);
      const { store } = fakeExaStore();
      const lookup = slowLookup(names);
      const written: string[] = [];
      const promise = ensureCompanyFacts({
        budgetMilli: 10_000_000,
        claimToken: "token",
        clock: {
          now: () => new Date(),
          sleep: (milliseconds) =>
            new Promise((resolve) => setTimeout(resolve, milliseconds)),
        },
        companyIds: ids,
        deadline: new Date(startMs + 120_000),
        jobId: "job",
        planHistory: () => [],
        provider: createExaCompanyFactsProvider(lookup.port, names, {
          correlationId: "job",
          now: () => new Date(),
        }),
        runId: "run",
        snapshotBatchSize: 1,
        snapshotConcurrency: 10,
        snapshotPricePerCompany: exaCompanyLookupPriceMicroUsd,
        store: {
          ...store,
          admit: spacedGate(),
          recordSnapshots: async (params) => {
            if (written.length === 0) {
              written.push("failed");
              throw new Error("write down");
            }
            written.push(params.snapshots[0]!.providerCompanyId);
            await store.recordSnapshots(params);
          },
        },
      });
      const settled = promise.catch((error: unknown) => error);
      await vi.runAllTimersAsync();
      await expect(settled).resolves.toEqual(new Error("write down"));
      expect(lookup.state.started).toBe(10);
      expect(lookup.state.inFlight).toBe(0);
      expect(written).toHaveLength(10);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("snapshotFromEntity", () => {
  it("reads the figures of a matched entity and falls back to the given name", () => {
    expect(
      snapshotFromEntity(
        "synthetic-company-1",
        company({ name: null, providerCompanyId: "synthetic-company-1" }),
        "Fallback Synthetic",
      ),
    ).toMatchObject({
      headcountTotal: 120,
      lastFundraiseOn: "2026-09-01",
      lastRoundType: "series_b",
      matched: true,
      name: "Fallback Synthetic",
      provider: "exa",
      providerCompanyId: "synthetic-company-1",
      totalInvestmentUsd: 4_717_125_000,
    });
  });

  it("leaves out a figure that is no day, token or count", () => {
    expect(
      snapshotFromEntity(
        "synthetic-company-1",
        company({
          fundingTotalUsd: -1,
          headcount: 1.5,
          latestRound: { amountUsd: null, date: "2026-13-45", name: "???" },
        }),
        null,
      ),
    ).toMatchObject({
      headcountTotal: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      totalInvestmentUsd: null,
    });
  });
});
