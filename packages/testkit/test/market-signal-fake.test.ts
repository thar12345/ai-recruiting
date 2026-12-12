import { describe, expect, it } from "vitest";

import {
  defaultMarketSignalRules,
  type MarketCompanySignalDerivation,
  type MarketSignalRecord,
} from "@provena/domain";

import { FakeMarketSignalStore } from "../src/market-signal-fake.ts";

const day = "2026-11-20";
const policy = "a5000000-0000-4000-8000-000000000001";
const a = "00000000-0000-4000-8000-0000000000a1";
const b = "00000000-0000-4000-8000-0000000000a2";
const c = "00000000-0000-4000-8000-0000000000a3";

const news: MarketSignalRecord = {
  dedupeKey: "news:1",
  endedOn: null,
  functionKey: null,
  id: "00000000-0000-4000-8000-0000000000b1",
  isLive: true,
  kind: "layoffs",
  lastConfirmedOn: null,
  occurredOn: "2026-10-01",
  origin: "news_research",
  strength: "medium",
};

const derivation = (
  score: number,
  liveSignalIds: readonly string[],
  states: readonly ("true" | "false" | "unknown" | "stale")[] = [
    "unknown",
    "unknown",
    "unknown",
  ],
) => ({
  liveSignalIds,
  rules: (
    ["stalled_funding", "headcount_shrinking", "vesting_cohort"] as const
  ).map((kind, index) =>
    states[index] === "true"
      ? ({
          dedupeKey: `${kind}:${day}`,
          evidence: {},
          functionKey: null,
          kind,
          live: true,
          occurredOn: day,
          state: "true",
          strength: "high",
        } as const)
      : ({
          dedupeKey: null,
          evidence: null,
          functionKey: null,
          kind,
          live: false,
          occurredOn: null,
          state: states[index] as "false" | "unknown" | "stale",
          strength: null,
        } as const),
  ),
  schemaVersion: 2 as const,
  score,
});

function command(
  store: FakeMarketSignalStore,
  id: string,
  fingerprint: string,
  derived: MarketCompanySignalDerivation,
) {
  void store;
  return {
    asOf: day,
    derivation: derived,
    inputFingerprint: fingerprint,
    marketCompanyId: id,
    policyVersionId: policy,
    ruleVersion: "market-signal-rules-v1",
    rules: defaultMarketSignalRules,
  };
}

async function fingerprintOf(store: FakeMarketSignalStore, id: string) {
  const read = await store.readMarketSignalInputs({
    afterId: null,
    limit: null,
    marketCompanyId: id,
  });
  if (read.outcome !== "read") throw new Error("not read");
  return read.companies[0]!.inputFingerprint;
}

describe("the in-memory market signal store", () => {
  it("pages the companies due today in id order, with the count left", async () => {
    const store = new FakeMarketSignalStore(day, defaultMarketSignalRules);
    store.addCompany({ id: c });
    store.addCompany({ id: a });
    store.addCompany({ id: b, score: 4, scoredOn: day });
    store.addCompany({
      id: "00000000-0000-4000-8000-0000000000a4",
      score: 0,
      scoredOn: "2026-11-19",
      trackingStatus: "dormant",
    });
    store.addCompany({
      id: "00000000-0000-4000-8000-0000000000a5",
      score: 5,
      scoredOn: "2026-11-19",
      trackingStatus: "dormant",
    });
    const first = await store.readMarketSignalInputs({
      afterId: null,
      limit: 2,
      marketCompanyId: null,
    });
    expect(
      first.outcome === "read" && first.companies.map((x) => x.marketCompanyId),
    ).toEqual([a, c]);
    expect(first.outcome === "read" && first.hasMore).toBe(true);
    expect(first.outcome === "read" && first.remainingCount).toBe(3);
    const rest = await store.readMarketSignalInputs({
      afterId: c,
      limit: 2,
      marketCompanyId: null,
    });
    expect(
      rest.outcome === "read" && rest.companies.map((x) => x.marketCompanyId),
    ).toEqual(["00000000-0000-4000-8000-0000000000a5"]);
    expect(rest.outcome === "read" && rest.hasMore).toBe(false);
  });

  it("refuses a limit outside 1 to 50 and finds no unknown company", async () => {
    const store = new FakeMarketSignalStore(day, defaultMarketSignalRules);
    expect(
      await store.readMarketSignalInputs({
        afterId: null,
        limit: 0,
        marketCompanyId: null,
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(
      await store.readMarketSignalInputs({
        afterId: null,
        limit: null,
        marketCompanyId: a,
      }),
    ).toEqual({ outcome: "not_found" });
  });

  it("fences an apply on the fingerprint, the day and the rules", async () => {
    const store = new FakeMarketSignalStore(day, defaultMarketSignalRules);
    store.addCompany({ id: a });
    const fingerprint = await fingerprintOf(store, a);
    expect(
      await store.applyMarketCompanySignals(
        command(store, a, "f".repeat(32), derivation(0, [])),
      ),
    ).toEqual({ outcome: "stale" });
    expect(
      await store.applyMarketCompanySignals({
        ...command(store, a, fingerprint, derivation(0, [])),
        asOf: "2026-11-19",
      }),
    ).toEqual({ outcome: "expired" });
    expect(
      await store.applyMarketCompanySignals({
        ...command(store, a, fingerprint, derivation(0, [])),
        policyVersionId: b,
      }),
    ).toEqual({ outcome: "policy_changed" });
    expect(store.scoreOf(a)).toEqual({ score: null, scoredOn: null });
  });

  it("writes the signal, its change and the score together, and a second apply is stale", async () => {
    const store = new FakeMarketSignalStore(day, defaultMarketSignalRules);
    store.addCompany({ id: a });
    const fingerprint = await fingerprintOf(store, a);
    const applied = await store.applyMarketCompanySignals(
      command(
        store,
        a,
        fingerprint,
        derivation(30, [], ["unknown", "true", "unknown"]),
      ),
    );
    expect(applied).toEqual({
      gainedCount: 1,
      lostCount: 0,
      opennessScore: 30,
      outcome: "applied",
    });
    const [signal] = store.signalsOf(a);
    expect(signal).toMatchObject({
      isLive: true,
      kind: "headcount_shrinking",
      occurredOn: day,
    });
    expect(store.changesOf(signal!.id)).toEqual([
      {
        change: "gained",
        changedOn: day,
        reason: "rule_true",
        signalId: signal!.id,
      },
    ]);
    expect(store.scoreOf(a)).toEqual({ score: 30, scoredOn: day });
    expect(
      await store.applyMarketCompanySignals(
        command(
          store,
          a,
          fingerprint,
          derivation(30, [], ["unknown", "true", "unknown"]),
        ),
      ),
    ).toEqual({ outcome: "stale" });
  });

  it("loses a news signal as faded and brings it back as fade_extended", async () => {
    const store = new FakeMarketSignalStore(day, defaultMarketSignalRules);
    store.addCompany({
      id: a,
      signals: [news],
      score: 20,
      scoredOn: "2026-11-19",
    });
    await store.applyMarketCompanySignals(
      command(store, a, await fingerprintOf(store, a), derivation(0, [])),
    );
    await store.applyMarketCompanySignals(
      command(
        store,
        a,
        await fingerprintOf(store, a),
        derivation(20, [news.id]),
      ),
    );
    expect(
      store
        .changesOf(news.id)
        .map((change) => `${change.change}/${change.reason}`),
    ).toEqual(["lost/faded", "gained/fade_extended"]);
  });

  it("keeps an open signal for each team and ends one without the other", async () => {
    const store = new FakeMarketSignalStore(day, defaultMarketSignalRules);
    store.addCompany({ id: a });
    const team = (
      functionKey: "sales" | "engineering",
      state: "true" | "false",
    ) =>
      state === "true"
        ? ({
            dedupeKey: `function_shrinking:${functionKey}:${day}`,
            evidence: {},
            functionKey,
            kind: "function_shrinking",
            live: true,
            occurredOn: day,
            state,
            strength: "medium",
          } as const)
        : ({
            dedupeKey: null,
            evidence: null,
            functionKey,
            kind: "function_shrinking",
            live: false,
            occurredOn: null,
            state,
            strength: null,
          } as const);
    const both = await store.applyMarketCompanySignals(
      command(store, a, await fingerprintOf(store, a), {
        liveSignalIds: [],
        rules: [team("sales", "true"), team("engineering", "true")],
        schemaVersion: 2,
        score: 0,
      }),
    );
    expect(both).toMatchObject({ gainedCount: 2, opennessScore: 0 });
    expect(
      store
        .signalsOf(a)
        .map((signal) => `${signal.functionKey}:${String(signal.isLive)}`),
    ).toEqual(["sales:true", "engineering:true"]);
    const sales = store.signalsOf(a)[0]!;
    const ended = await store.applyMarketCompanySignals(
      command(store, a, await fingerprintOf(store, a), {
        liveSignalIds: [store.signalsOf(a)[1]!.id],
        rules: [team("sales", "false"), team("engineering", "true")],
        schemaVersion: 2,
        score: 0,
      }),
    );
    expect(ended).toMatchObject({ gainedCount: 0, lostCount: 1 });
    expect(
      store
        .signalsOf(a)
        .map(
          (signal) =>
            `${signal.functionKey}:${signal.endedOn ?? "-"}:${String(signal.isLive)}`,
        ),
    ).toEqual([`sales:${day}:false`, "engineering:-:true"]);
    expect(
      store
        .changesOf(sales.id)
        .map((change) => `${change.change}/${change.reason}`),
    ).toEqual(["gained/rule_true", "lost/no_longer_true"]);
  });

  it("hands a company's stored enrichment to the evaluation", async () => {
    const enrichment = {
      fundingRounds: [
        { amountUsd: 5, announcedOn: "2026-10-01", roundType: "seed" },
      ],
      fundingStoredOn: "2026-11-10",
      functionHeadcount: [],
      functionHeadcountStoredOn: null,
      openJobs: [],
      openJobsStoredOn: null,
    };
    const store = new FakeMarketSignalStore(day, defaultMarketSignalRules);
    store.addCompany({ enrichment, id: a });
    const read = await store.readMarketSignalInputs({
      afterId: null,
      limit: null,
      marketCompanyId: a,
    });
    expect(read.outcome === "read" && read.companies[0]!.enrichment).toEqual(
      enrichment,
    );
    const before = await fingerprintOf(store, a);
    store.touch(a, { enrichment: { ...enrichment, fundingStoredOn: null } });
    expect(await fingerprintOf(store, a)).not.toBe(before);
  });

  it("ends every open data signal of a dormant company as company_dormant", async () => {
    const open: MarketSignalRecord = {
      dedupeKey: `headcount_shrinking:2026-11-01`,
      endedOn: null,
      functionKey: null,
      id: "00000000-0000-4000-8000-0000000000b2",
      isLive: true,
      kind: "headcount_shrinking",
      lastConfirmedOn: "2026-11-19",
      occurredOn: "2026-11-01",
      origin: "data_rule",
      strength: "medium",
    };
    const store = new FakeMarketSignalStore(day, defaultMarketSignalRules);
    store.addCompany({
      id: a,
      score: 20,
      scoredOn: "2026-11-19",
      signals: [open, news],
      trackingStatus: "dormant",
    });
    const applied = await store.applyMarketCompanySignals(
      command(store, a, await fingerprintOf(store, a), {
        liveSignalIds: [],
        rules: [],
        schemaVersion: 2,
        score: 0,
      }),
    );
    expect(applied).toEqual({
      gainedCount: 0,
      lostCount: 2,
      opennessScore: 0,
      outcome: "applied",
    });
    expect(
      store
        .signalsOf(a)
        .map(
          (signal) =>
            `${signal.id}:${signal.endedOn ?? "-"}:${String(signal.isLive)}`,
        ),
    ).toEqual([`${open.id}:${day}:false`, `${news.id}:-:false`]);
  });
});
