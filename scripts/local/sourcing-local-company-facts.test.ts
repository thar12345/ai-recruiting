import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
  CompanyFactsProviderPort,
  CompanySnapshotWrite,
} from "@provena/application";
import { ensureCompanyFacts } from "@provena/application";

import { createSourcingCanaryCreditLedger } from "./sourcing-canary-core.js";
import {
  composeLocalCompanyFacts,
  createInMemoryCompanyFactsStore,
} from "./sourcing-local-company-facts.js";

function fakeClock(startMs = 0) {
  let now = startMs;
  return {
    now: () => new Date(now),
    sleep: async (milliseconds: number) => {
      now += milliseconds;
    },
  };
}

function snapshot(id: number | string): CompanySnapshotWrite {
  return {
    acquisitionStatus: null,
    growthPctTwelveMonthToday: 30,
    headcountTotal: 120,
    ipoOn: null,
    lastFundraiseOn: "2024-03-01",
    lastRoundType: "series_b",
    name: null,
    provider: "crust",
    providerCompanyId: String(id),
    totalInvestmentUsd: 25_000_000,
    yearFounded: 2019,
  };
}

function history(id: number | string) {
  return {
    history: [{ headcount: 10, observedOn: "2024-01-01" }],
    providerCompanyId: String(id),
    rounds: [
      { amountUsd: null, announcedOn: "2023-05-01", roundType: "series_b" },
      {
        amountUsd: 5_000_000,
        announcedOn: "2021-02-01",
        roundType: "series_a",
      },
    ],
  };
}

function provider(reported: number | null = null): CompanyFactsProviderPort & {
  enrichCalls: string[][];
  searchCalls: string[][];
} {
  const searchCalls: string[][] = [];
  const enrichCalls: string[][] = [];
  return {
    enrich: async (ids) => {
      enrichCalls.push([...ids]);
      return {
        creditsUsedMilli: reported ?? ids.length * 2_000,
        results: ids.map(history),
      };
    },
    enrichCalls,
    searchByIds: async (ids) => {
      searchCalls.push([...ids]);
      return {
        creditsUsedMilli: reported ?? ids.length * 30,
        results: ids.map(snapshot),
      };
    },
    searchCalls,
  };
}

const options = {
  claimToken: "claim",
  jobId: "job",
  planHistory: () => [] as readonly string[],
  runId: "run",
};

describe("local company facts", () => {
  it("fetches a snapshot once per company and serves the second pass from the in-memory cache", async () => {
    const clock = fakeClock();
    const inner = provider();
    const facts = composeLocalCompanyFacts(
      inner,
      createSourcingCanaryCreditLedger(50),
      clock,
    );
    const first = await ensureCompanyFacts({
      ...options,
      clock,
      companyIds: ["1", "2", "3"],
      deadline: new Date(10 * 60_000),
      provider: facts.ports.provider,
      store: {
        admit: (endpoint) =>
          facts.ports.store.admitCompanyFactFetch("job", "claim", endpoint),
        ...facts.ports.store,
      },
    });
    assert.equal(first.snapshotCalls, 1);
    assert.equal(facts.store.snapshotCount(), 3);
    const second = await ensureCompanyFacts({
      ...options,
      clock,
      companyIds: ["1", "2", "3"],
      deadline: new Date(10 * 60_000),
      provider: facts.ports.provider,
      store: {
        admit: (endpoint) =>
          facts.ports.store.admitCompanyFactFetch("job", "claim", endpoint),
        ...facts.ports.store,
      },
    });
    assert.equal(second.snapshotCalls, 0);
    assert.equal(inner.searchCalls.length, 1);
    assert.equal(facts.counters.snapshotCalls(), 1);
  });

  it("paces admissions the way the shared gate does: two seconds between snapshot calls, four between history", async () => {
    const clock = fakeClock(1_000_000);
    const store = createInMemoryCompanyFactsStore(clock);
    assert.deepEqual(
      await store.admitCompanyFactFetch("job", "claim", "company_search"),
      { outcome: "admitted" },
    );
    const waiting = await store.admitCompanyFactFetch(
      "job",
      "claim",
      "company_search",
    );
    assert.equal(waiting.outcome, "waiting");
    if (waiting.outcome !== "waiting") return;
    assert.equal(new Date(waiting.nextEligibleAt).getTime(), 1_000_000 + 2_000);
    // A different endpoint has its own spacing.
    assert.deepEqual(
      await store.admitCompanyFactFetch("job", "claim", "company_enrich"),
      { outcome: "admitted" },
    );
    const enrichWait = await store.admitCompanyFactFetch(
      "job",
      "claim",
      "company_enrich",
    );
    assert.equal(enrichWait.outcome, "waiting");
    await clock.sleep(4_000);
    assert.deepEqual(
      await store.admitCompanyFactFetch("job", "claim", "company_enrich"),
      { outcome: "admitted" },
    );
  });

  it("reserves snapshots and history only when the cache is missing or stale", async () => {
    const clock = fakeClock(1_000_000_000_000);
    const store = createInMemoryCompanyFactsStore(clock);
    const args = { claimToken: "claim", jobId: "job", runId: "run" };
    assert.deepEqual(
      [
        ...(await store.reserveSnapshots({
          ...args,
          companyIds: ["7"],
          provider: "crust",
        })),
      ],
      [["7", "reserve"]],
    );
    await store.recordSnapshots({ ...args, snapshots: [snapshot(7)] });
    assert.deepEqual(
      [
        ...(await store.reserveSnapshots({
          ...args,
          companyIds: ["7"],
          provider: "crust",
        })),
      ],
      [["7", "fresh"]],
    );
    // Thirty-one days on the snapshot has aged out.
    await clock.sleep(31 * 24 * 60 * 60 * 1000);
    assert.deepEqual(
      [
        ...(await store.reserveSnapshots({
          ...args,
          companyIds: ["7"],
          provider: "crust",
        })),
      ],
      [["7", "reserve"]],
    );
    assert.deepEqual(
      [...(await store.reserveHistory({ ...args, companyIds: ["7"] }))],
      [["7", "reserve"]],
    );
    await store.recordHistory({
      ...args,
      companyId: "7",
      status: "complete",
      write: history(7),
    });
    assert.deepEqual(
      [...(await store.reserveHistory({ ...args, companyIds: ["7"] }))],
      [["7", "fresh"]],
    );
    assert.equal(
      (await store.loadCompanyFacts("crust", ["7"])).get("7")?.history.length,
      1,
    );
  });

  it("serves a snapshot's stage and size fields and the recorded rounds, ascending", async () => {
    const store = createInMemoryCompanyFactsStore(fakeClock());
    const args = { claimToken: "claim", jobId: "job", runId: "run" };
    await store.recordSnapshots({ ...args, snapshots: [snapshot(9)] });
    const beforeHistory = (await store.loadCompanyFacts("crust", ["9"])).get(
      "9",
    );
    assert.equal(beforeHistory?.headcountTotal, 120);
    assert.equal(beforeHistory?.lastRoundType, "series_b");
    assert.equal(beforeHistory?.lastFundraiseOn, "2024-03-01");
    assert.deepEqual(beforeHistory?.fundingRounds, []);

    await store.recordHistory({
      ...args,
      companyId: "9",
      status: "complete",
      write: history(9),
    });
    const loaded = (await store.loadCompanyFacts("crust", ["9"])).get("9");
    assert.deepEqual(
      loaded?.fundingRounds.map((round) => round.announcedOn),
      ["2021-02-01", "2023-05-01"],
    );
    assert.equal(loaded?.headcountTotal, 120);
  });

  it("holds a run to its own 100-company history budget", async () => {
    const store = createInMemoryCompanyFactsStore(fakeClock());
    const ids = Array.from({ length: 101 }, (_, index) => String(index + 1));
    const outcomes = await store.reserveHistory({
      claimToken: "claim",
      companyIds: ids,
      jobId: "job",
      runId: "run",
    });
    assert.equal(outcomes.get("100"), "reserve");
    assert.equal(outcomes.get("101"), "pending_elsewhere");
  });

  it("reserves each snapshot batch against the ledger and returns what the provider did not spend", async () => {
    const ledger = createSourcingCanaryCreditLedger(1);
    const clock = fakeClock();
    const facts = composeLocalCompanyFacts(provider(), ledger, clock);
    // Fifteen ids reserve 0.45; the provider reports 0.45, so nothing returns.
    await facts.ports.provider.searchByIds(
      Array.from({ length: 15 }, (_, i) => String(i + 1)),
    );
    assert.equal(Number(ledger.remainingCredits().toFixed(4)), 0.55);
    // A provider that charged less returns the difference.
    const cheap = createSourcingCanaryCreditLedger(1);
    const cheapFacts = composeLocalCompanyFacts(provider(0), cheap, clock);
    await cheapFacts.ports.provider.searchByIds(["1", "2", "3"]);
    assert.equal(cheap.remainingCredits(), 1);
  });

  it("refuses a batch the ledger cannot cover before any provider call and counts it", async () => {
    const ledger = createSourcingCanaryCreditLedger(1);
    const inner = provider();
    const facts = composeLocalCompanyFacts(inner, ledger, fakeClock());
    // Ten history ids reserve 20 credits, far over the ledger's one.
    const result = await facts.ports.provider.enrich(
      Array.from({ length: 10 }, (_, i) => String(i + 1)),
    );
    assert.deepEqual(result, { creditsUsedMilli: 0, results: [] });
    assert.equal(inner.enrichCalls.length, 0);
    assert.equal(facts.counters.refusedBatches(), 1);
    assert.equal(facts.counters.historyCalls(), 0);
    assert.equal(ledger.remainingCredits(), 1);
  });

  it("charges a history batch two credits a company and totals the reported spend", async () => {
    const ledger = createSourcingCanaryCreditLedger(20);
    const facts = composeLocalCompanyFacts(provider(), ledger, fakeClock());
    await facts.ports.provider.enrich(
      Array.from({ length: 10 }, (_, i) => String(i + 1)),
    );
    assert.equal(facts.counters.historyCalls(), 1);
    assert.equal(facts.counters.reportedCreditsMilli(), 20_000);
    assert.equal(ledger.remainingCredits(), 0);
  });

  it("shares one cache across bundles built for the same chain", async () => {
    const clock = fakeClock();
    const first = composeLocalCompanyFacts(
      provider(),
      createSourcingCanaryCreditLedger(5),
      clock,
    );
    await first.ports.store.recordSnapshots({
      claimToken: "claim",
      jobId: "job",
      snapshots: [snapshot(42)],
    });
    const second = composeLocalCompanyFacts(
      provider(),
      createSourcingCanaryCreditLedger(5),
      clock,
      first.store,
    );
    assert.equal(second.store, first.store);
    assert.equal(
      (await second.store.loadCompanyFacts("crust", ["42"])).size,
      1,
    );
  });
});
