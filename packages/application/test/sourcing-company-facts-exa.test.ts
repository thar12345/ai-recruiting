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
