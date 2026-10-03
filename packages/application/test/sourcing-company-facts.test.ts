import { describe, expect, it, vi } from "vitest";

import type { SourcingChecklistSpec } from "@provena/contracts";

import {
  collectEmployerCompanyIds,
  companyHistoryReserveMilli,
  ensureCompanyFacts,
  growthToday,
  growthWhileThere,
  planCompanyHistoryNeeds,
  type CompanyFactsProviderPort,
  type CompanyFactsStorePort,
  type CompanyFactsView,
  type CompanyHistoryWrite,
  type CompanySnapshotWrite,
} from "../src/sourcing-company-facts.ts";
import type { SourcingEmployerStint } from "../src/sourcing-profile-facts.ts";

function facts(overrides: Partial<CompanyFactsView> = {}): CompanyFactsView {
  return {
    acquisitionStatus: null,
    growthPctTwelveMonthToday: null,
    history: [],
    historyStatus: "none",
    ipoOn: null,
    providerCompanyId: 1,
    snapshotObservedAt: "2025-12-01T00:00:00.000Z",
    totalInvestmentUsd: null,
    yearFounded: null,
    ...overrides,
  };
}

describe("collectEmployerCompanyIds", () => {
  it("gathers every distinct provider company id across current and past employment", () => {
    const ids = collectEmployerCompanyIds([
      {
        profileJson: {
          currentEmployment: [{ companyId: 1, employerName: "A" }],
          pastEmployment: [
            { companyId: 2, employerName: "B" },
            { companyId: 1, employerName: "A" },
          ],
        },
      },
      {
        profileJson: {
          currentEmployment: [{ companyId: 3, employerName: "C" }],
        },
      },
      { profileJson: { currentEmployment: [{ employerName: "No id" }] } },
    ]);
    expect(ids).toEqual([1, 2, 3]);
  });

  it("returns an empty array for rows with no dated companies", () => {
    expect(collectEmployerCompanyIds([{ profileJson: {} }])).toEqual([]);
  });
});

const asOf = Object.freeze({ precision: "day" as const, value: "2026-01-01" });

function stint(
  overrides: Partial<SourcingEmployerStint> = {},
): SourcingEmployerStint {
  return {
    companyId: 1,
    earliestStart: { precision: "day", value: "2024-01-01" },
    employerName: "Acme",
    isCurrent: true,
    knownSpanMonths: 24,
    latestEnd: null,
    promotions: 0,
    ...overrides,
  };
}

describe("growthWhileThere", () => {
  it("computes CAGR between the points nearest the stint's start and end", () => {
    const history = [
      { headcount: 1000, observedOn: "2024-01-01" },
      { headcount: 1440, observedOn: "2026-01-01" },
    ];
    // 1440/1000 over 24 months -> (1.44)^(0.5) - 1 = 0.2 -> 20%.
    expect(growthWhileThere(history, stint(), asOf)).toBe(20);
  });

  it("returns null for a stint shorter than six months", () => {
    const history = [
      { headcount: 1000, observedOn: "2025-08-01" },
      { headcount: 1100, observedOn: "2026-01-01" },
    ];
    expect(
      growthWhileThere(
        history,
        stint({ earliestStart: { precision: "day", value: "2025-08-01" } }),
        asOf,
      ),
    ).toBeNull();
  });

  it("returns null when no history point falls within 90 days of an anchor", () => {
    const history = [{ headcount: 1000, observedOn: "2020-01-01" }];
    expect(growthWhileThere(history, stint(), asOf)).toBeNull();
  });

  it("returns null for a past stint with no known end date", () => {
    const history = [{ headcount: 1000, observedOn: "2024-01-01" }];
    expect(
      growthWhileThere(
        history,
        stint({ isCurrent: false, latestEnd: null }),
        asOf,
      ),
    ).toBeNull();
  });
});

describe("growthToday", () => {
  it("reads the snapshot's stored 12-month figure", () => {
    expect(growthToday(facts({ growthPctTwelveMonthToday: 12.5 }))).toBe(12.5);
  });

  it("is null when the snapshot never reported one", () => {
    expect(growthToday(facts())).toBeNull();
  });
});

function checklistSpecWithDefinition(
  overrides: Partial<SourcingChecklistSpec> = {},
): SourcingChecklistSpec {
  return {
    definitions: [
      {
        id: "high-growth",
        kind: "company_class",
        name: "High-growth",
        predicate: {
          foundedAfter: null,
          measured: "while_there",
          minHeadcountGrowthPctPerYear: 20,
          minTotalRaisedUsd: 0,
          notAcquired: true,
          notPublic: true,
          fundingStages: null,
          minHeadcount: null,
          maxHeadcount: null,
        },
      },
    ],
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: ["Engineer"],
      },
    ],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "req",
        label: "Meets the definition",
        origin: "agent",
        rule: {
          definitionId: "high-growth",
          kind: "employer_definition",
          minMonths: null,
          quantifier: "any",
        },
      },
    ],
    schemaVersion: 1,
    sort: "stable",
    ...overrides,
  };
}

describe("planCompanyHistoryNeeds", () => {
  const row = {
    profileJson: {
      currentEmployment: [
        {
          companyId: 1,
          employerName: "Acme",
          endDate: null,
          startDate: { precision: "day", value: "2024-01-01" },
          title: "Engineer",
        },
      ],
    },
  };

  it("names a company whose categorical snapshot already passes under a while_there definition", () => {
    const factsMap = new Map([[1, facts({ providerCompanyId: 1 })]]);
    expect(
      planCompanyHistoryNeeds(
        checklistSpecWithDefinition(),
        [row],
        factsMap,
        asOf,
      ),
    ).toEqual([1]);
  });

  it("skips a company with no snapshot yet", () => {
    expect(
      planCompanyHistoryNeeds(
        checklistSpecWithDefinition(),
        [row],
        new Map(),
        asOf,
      ),
    ).toEqual([]);
  });

  it("skips a company that fails the categorical parts (no history could change that)", () => {
    const factsMap = new Map([
      [1, facts({ acquisitionStatus: "acquired", providerCompanyId: 1 })],
    ]);
    expect(
      planCompanyHistoryNeeds(
        checklistSpecWithDefinition(),
        [row],
        factsMap,
        asOf,
      ),
    ).toEqual([]);
  });

  it("skips a stint shorter than six months", () => {
    const shortRow = {
      profileJson: {
        currentEmployment: [
          {
            companyId: 1,
            employerName: "Acme",
            endDate: null,
            startDate: { precision: "day", value: "2025-11-01" },
            title: "Engineer",
          },
        ],
      },
    };
    const factsMap = new Map([[1, facts({ providerCompanyId: 1 })]]);
    expect(
      planCompanyHistoryNeeds(
        checklistSpecWithDefinition(),
        [shortRow],
        factsMap,
        asOf,
      ),
    ).toEqual([]);
  });

  it("returns nothing when every definition is measured today", () => {
    const spec = checklistSpecWithDefinition({
      definitions: [
        {
          id: "high-growth",
          kind: "company_class",
          name: "High-growth",
          predicate: {
            foundedAfter: null,
            measured: "today",
            minHeadcountGrowthPctPerYear: 20,
            minTotalRaisedUsd: 0,
            notAcquired: true,
            notPublic: true,
            fundingStages: null,
            minHeadcount: null,
            maxHeadcount: null,
          },
        },
      ],
    });
    const factsMap = new Map([[1, facts({ providerCompanyId: 1 })]]);
    expect(planCompanyHistoryNeeds(spec, [row], factsMap, asOf)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// `ensureCompanyFacts`
// ---------------------------------------------------------------------------

function fakeClock(startMs: number) {
  let now = startMs;
  return {
    now: () => new Date(now),
    sleep: async (ms: number) => {
      now += ms;
    },
  };
}

function fakeStore(
  initial: ReadonlyMap<number, CompanyFactsView> = new Map(),
  admit: CompanyFactsStorePort["admit"] = async () => ({
    outcome: "admitted" as const,
  }),
): CompanyFactsStorePort & {
  cache: Map<number, CompanyFactsView>;
  snapshotCalls: number;
  historyCalls: number;
} {
  const cache = new Map(initial);
  return {
    admit,
    cache,
    historyCalls: 0,
    loadCompanyFacts: async (ids) => {
      const result = new Map<number, CompanyFactsView>();
      for (const id of ids) {
        const value = cache.get(id);
        if (value !== undefined) result.set(id, value);
      }
      return result;
    },
    async recordHistory(params) {
      const existing =
        cache.get(params.companyId) ??
        facts({ providerCompanyId: params.companyId });
      cache.set(params.companyId, {
        ...existing,
        history: params.write?.history ?? existing.history,
        historyStatus: params.status,
      });
      this.historyCalls += 1;
    },
    async recordSnapshots(params) {
      for (const snapshot of params.snapshots) {
        const existing = cache.get(snapshot.providerCompanyId);
        cache.set(snapshot.providerCompanyId, {
          ...(existing ??
            facts({ providerCompanyId: snapshot.providerCompanyId })),
          ...snapshot,
          snapshotObservedAt: "2026-01-01T00:00:00.000Z",
        });
      }
      this.snapshotCalls += 1;
    },
    async reserveHistory(params) {
      const outcomes = new Map<
        number,
        "fresh" | "pending_elsewhere" | "reserve"
      >();
      for (const id of params.companyIds) {
        const existing = cache.get(id);
        outcomes.set(
          id,
          existing?.historyStatus === "complete" ? "fresh" : "reserve",
        );
      }
      return outcomes;
    },
    async reserveSnapshots(params) {
      const outcomes = new Map<
        number,
        "fresh" | "pending_elsewhere" | "reserve"
      >();
      for (const id of params.companyIds) {
        outcomes.set(id, cache.has(id) ? "fresh" : "reserve");
      }
      return outcomes;
    },
    snapshotCalls: 0,
  };
}

function fakeProvider(
  snapshots: readonly CompanySnapshotWrite[],
  history: readonly CompanyHistoryWrite[] = [],
): CompanyFactsProviderPort & { enrichCalls: number; searchCalls: number } {
  const port = {
    enrichCalls: 0,
    async enrich(companyIds: readonly number[]) {
      port.enrichCalls += 1;
      return {
        creditsUsedMilli: companyIds.length * 2_000,
        results: history.filter((row) =>
          companyIds.includes(row.providerCompanyId),
        ),
      };
    },
    async searchByIds(companyIds: readonly number[]) {
      port.searchCalls += 1;
      return {
        creditsUsedMilli: companyIds.length * 30,
        results: snapshots.filter((row) =>
          companyIds.includes(row.providerCompanyId),
        ),
      };
    },
    searchCalls: 0,
  };
  return port;
}

describe("ensureCompanyFacts", () => {
  it("fetches a snapshot for every distinct company on the first run", async () => {
    const store = fakeStore();
    const provider = fakeProvider([
      {
        acquisitionStatus: null,
        growthPctTwelveMonthToday: 10,
        ipoOn: null,
        providerCompanyId: 1,
        totalInvestmentUsd: null,
        yearFounded: 2018,
      },
      {
        acquisitionStatus: null,
        growthPctTwelveMonthToday: 15,
        ipoOn: null,
        providerCompanyId: 2,
        totalInvestmentUsd: null,
        yearFounded: 2019,
      },
    ]);

    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(0),
      companyIds: [1, 2],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: () => [],
      provider,
      runId: "run",
      store,
    });

    expect(result.snapshotCalls).toBe(1);
    expect(result.facts.size).toBe(2);
    expect(result.facts.get(1)?.growthPctTwelveMonthToday).toBe(10);
    expect(result.companyCreditsUsedMilli).toBe(2 * 30);
    expect(provider.searchCalls).toBe(1);
    expect(result.budgetExhausted).toBe(false);
  });

  it("a second run over the same employers makes zero provider calls", async () => {
    const store = fakeStore(
      new Map([
        [
          1,
          facts({
            providerCompanyId: 1,
            snapshotObservedAt: "2026-01-01T00:00:00.000Z",
          }),
        ],
      ]),
    );
    const provider = fakeProvider([]);

    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(0),
      companyIds: [1],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: () => [],
      provider,
      runId: "run",
      store,
    });

    expect(result.snapshotCalls).toBe(0);
    expect(provider.searchCalls).toBe(0);
    expect(result.facts.get(1)).toBeDefined();
  });

  it("fetches history only for the ids planHistory names, after snapshots are loaded", async () => {
    const store = fakeStore();
    const provider = fakeProvider(
      [
        {
          acquisitionStatus: null,
          growthPctTwelveMonthToday: null,
          ipoOn: null,
          providerCompanyId: 1,
          totalInvestmentUsd: null,
          yearFounded: 2018,
        },
      ],
      [
        {
          history: [
            { headcount: 100, observedOn: "2024-01-01" },
            { headcount: 150, observedOn: "2026-01-01" },
          ],
          providerCompanyId: 1,
          rounds: [],
        },
      ],
    );

    let plannedWith: readonly number[] = [];
    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(0),
      companyIds: [1],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: (factsMap) => {
        plannedWith = [...factsMap.keys()];
        return [1];
      },
      provider,
      runId: "run",
      store,
    });

    expect(plannedWith).toEqual([1]);
    expect(result.historyCalls).toBe(1);
    expect(result.facts.get(1)?.history).toHaveLength(2);
    expect(result.companyCreditsUsedMilli).toBe(30 + 2_000);
  });

  it("stops without failing when the deadline has already passed", async () => {
    const store = fakeStore();
    const provider = fakeProvider([]);

    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(120_000),
      companyIds: [1],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: () => [],
      provider,
      runId: "run",
      store,
    });

    expect(result.timedOut).toBe(true);
    expect(result.snapshotCalls).toBe(0);
  });

  it("stops the phase without throwing when the gate reports credits exhausted", async () => {
    const store = fakeStore(new Map(), async () => ({
      outcome: "credits_exhausted" as const,
    }));
    const provider = fakeProvider([]);

    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(0),
      companyIds: [1],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: () => [],
      provider,
      runId: "run",
      store,
    });

    expect(result.snapshotCalls).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(provider.searchCalls).toBe(0);
  });

  describe("with a credit budget (S7)", () => {
    function snapshot(providerCompanyId: number): CompanySnapshotWrite {
      return {
        acquisitionStatus: null,
        growthPctTwelveMonthToday: 10,
        ipoOn: null,
        providerCompanyId,
        totalInvestmentUsd: null,
        yearFounded: 2018,
      };
    }

    it("trims a snapshot batch to the worst-case price the budget affords, then stops", async () => {
      const store = fakeStore();
      const provider = fakeProvider([1, 2, 3, 4].map(snapshot));

      const result = await ensureCompanyFacts({
        // 90 milli affords exactly three snapshots at the 30-milli worst case.
        budgetMilli: 90,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: [1, 2, 3, 4],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [],
        provider,
        runId: "run",
        snapshotBatchSize: 2,
        store,
      });

      expect(provider.searchCalls).toBe(2);
      expect([...result.facts.keys()].sort()).toEqual([1, 2, 3]);
      expect(result.companyCreditsUsedMilli).toBe(90);
      expect(result.budgetExhausted).toBe(true);
    });

    it("makes no provider call and reports exhaustion when not even one company fits", async () => {
      const store = fakeStore();
      const provider = fakeProvider([snapshot(1)]);

      const result = await ensureCompanyFacts({
        budgetMilli: 29,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: [1],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [1],
        provider,
        runId: "run",
        store,
      });

      expect(provider.searchCalls).toBe(0);
      expect(provider.enrichCalls).toBe(0);
      expect(result.companyCreditsUsedMilli).toBe(0);
      expect(result.facts.size).toBe(0);
      expect(result.budgetExhausted).toBe(true);
    });

    it("charges a batch whose spend the provider never reported at its worst case", async () => {
      const store = fakeStore();
      const searchByIds = vi.fn(async (companyIds: readonly number[]) => ({
        creditsUsedMilli: null,
        results: companyIds.map(snapshot),
      }));
      const provider: CompanyFactsProviderPort = {
        enrich: vi.fn(),
        searchByIds,
      };

      const result = await ensureCompanyFacts({
        budgetMilli: 60,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: [1, 2, 3],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [],
        provider,
        runId: "run",
        snapshotBatchSize: 2,
        store,
      });

      // The first batch of two is charged 60 milli although the provider
      // reported nothing, so the third company cannot be afforded.
      expect(searchByIds).toHaveBeenCalledTimes(1);
      expect(result.facts.has(3)).toBe(false);
      expect(result.budgetExhausted).toBe(true);
    });

    it("lets later batches through when reported spend stays under the worst case", async () => {
      const store = fakeStore();
      const searchByIds = vi.fn(async (companyIds: readonly number[]) => ({
        creditsUsedMilli: 0,
        results: companyIds.map(snapshot),
      }));
      const provider: CompanyFactsProviderPort = {
        enrich: vi.fn(),
        searchByIds,
      };

      const result = await ensureCompanyFacts({
        budgetMilli: 60,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: [1, 2, 3, 4],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [],
        provider,
        runId: "run",
        snapshotBatchSize: 2,
        store,
      });

      expect(searchByIds).toHaveBeenCalledTimes(2);
      expect(result.facts.size).toBe(4);
      expect(result.budgetExhausted).toBe(false);
    });

    it("trims history to what the remaining budget affords before reserving any", async () => {
      const store = fakeStore();
      const reserveHistory = vi.spyOn(store, "reserveHistory");
      const provider = fakeProvider(
        [snapshot(1)],
        [1, 2, 3].map((id) => ({
          history: [{ headcount: 100, observedOn: "2024-01-01" }],
          providerCompanyId: id,
          rounds: [],
        })),
      );

      const result = await ensureCompanyFacts({
        // 30 for the one snapshot, 4,000 for two histories at 2,000 each.
        budgetMilli: 4_030,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: [1],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [1, 2, 3],
        provider,
        runId: "run",
        store,
      });

      expect(reserveHistory).toHaveBeenCalledTimes(1);
      expect(reserveHistory.mock.calls[0]![0].companyIds).toEqual([1, 2]);
      expect(provider.enrichCalls).toBe(1);
      expect(result.companyCreditsUsedMilli).toBe(30 + 4_000);
      expect(result.budgetExhausted).toBe(true);
    });

    it("holds history to the surplus beyond the reserve while snapshots keep the whole budget", async () => {
      const store = fakeStore();
      const reserveHistory = vi.spyOn(store, "reserveHistory");
      const provider = fakeProvider(
        [1, 2, 3].map(snapshot),
        [1, 2, 3].map((id) => ({
          history: [{ headcount: 100, observedOn: "2024-01-01" }],
          providerCompanyId: id,
          rounds: [],
        })),
      );

      const result = await ensureCompanyFacts({
        // 90 for three snapshots leaves 6,010; holding back 3,000 leaves a
        // 3,010 surplus, which affords one history at 2,000 and not two.
        budgetMilli: 6_100,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: [1, 2, 3],
        deadline: new Date(60_000),
        historyReserveMilli: 3_000,
        jobId: "job",
        planHistory: () => [1, 2, 3],
        provider,
        runId: "run",
        store,
      });

      expect(provider.searchCalls).toBe(1);
      expect([...result.facts.keys()].sort()).toEqual([1, 2, 3]);
      expect(reserveHistory).toHaveBeenCalledTimes(1);
      expect(reserveHistory.mock.calls[0]![0].companyIds).toEqual([1]);
      expect(result.companyCreditsUsedMilli).toBe(90 + 2_000);
      expect(result.budgetExhausted).toBe(true);
    });

    it("fetches no history at all when the reserve consumes the whole remaining budget", async () => {
      const store = fakeStore();
      const reserveHistory = vi.spyOn(store, "reserveHistory");
      const provider = fakeProvider([1, 2].map(snapshot), []);

      const result = await ensureCompanyFacts({
        budgetMilli: 27_000,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: [1, 2],
        deadline: new Date(60_000),
        historyReserveMilli: 27_000,
        jobId: "job",
        planHistory: () => [1, 2],
        provider,
        runId: "run",
        store,
      });

      expect(result.facts.size).toBe(2);
      expect(reserveHistory).not.toHaveBeenCalled();
      expect(provider.enrichCalls).toBe(0);
      expect(result.companyCreditsUsedMilli).toBe(60);
    });

    it("ignores the reserve when the call carries no budget", async () => {
      const provider = fakeProvider([1].map(snapshot), [
        {
          history: [{ headcount: 100, observedOn: "2024-01-01" }],
          providerCompanyId: 1,
          rounds: [],
        },
      ]);

      await ensureCompanyFacts({
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: [1],
        deadline: new Date(60_000),
        historyReserveMilli: 1_000_000,
        jobId: "job",
        planHistory: () => [1],
        provider,
        runId: "run",
        store: fakeStore(),
      });

      expect(provider.enrichCalls).toBe(1);
    });

    it("never spends more than the budget across both phases", async () => {
      const provider = fakeProvider(
        [1, 2, 3].map(snapshot),
        [1, 2, 3].map((id) => ({
          history: [{ headcount: 100, observedOn: "2024-01-01" }],
          providerCompanyId: id,
          rounds: [],
        })),
      );

      for (const budgetMilli of [0, 30, 90, 2_090, 5_000, 6_090, 100_000]) {
        const result = await ensureCompanyFacts({
          budgetMilli,
          claimToken: "token",
          clock: fakeClock(0),
          companyIds: [1, 2, 3],
          deadline: new Date(60_000),
          jobId: "job",
          planHistory: () => [1, 2, 3],
          provider,
          runId: "run",
          store: fakeStore(),
        });
        expect(result.companyCreditsUsedMilli).toBeLessThanOrEqual(budgetMilli);
      }
    });
  });
});

describe("companyHistoryReserveMilli", () => {
  it("holds the people-search price of every page the run could still claim", () => {
    // Ten pages at 100 results and 30 milli-credits each: page 1 leaves nine.
    expect(companyHistoryReserveMilli({ pageOrdinal: 1, pageSize: 100 })).toBe(
      27_000,
    );
    expect(companyHistoryReserveMilli({ pageOrdinal: 4, pageSize: 100 })).toBe(
      18_000,
    );
  });

  it("holds nothing on the last claimable page or beyond it", () => {
    expect(companyHistoryReserveMilli({ pageOrdinal: 10, pageSize: 100 })).toBe(
      0,
    );
    expect(companyHistoryReserveMilli({ pageOrdinal: 12, pageSize: 100 })).toBe(
      0,
    );
  });

  it("scales with the page size and an explicit page cap", () => {
    expect(
      companyHistoryReserveMilli({ pageOrdinal: 1, pageSize: 50 }, 3),
    ).toBe(3_000);
  });
});
