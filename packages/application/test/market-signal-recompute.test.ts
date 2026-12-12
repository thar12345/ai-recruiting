import { describe, expect, it, vi } from "vitest";

import {
  findPersonalDataMatches,
  findUnsafeEventValues,
  defaultMarketSignalRules,
  emptyMarketCompanyEnrichmentFacts,
  type MarketHeadcountPoint,
  type MarketSignalRecord,
  type MarketSignalRules,
} from "@provena/domain";

import {
  recomputeMarketCompanySignals,
  recomputeMarketSignalBatch,
  type ApplyMarketCompanySignalsCommand,
  type ApplyMarketCompanySignalsResult,
  type MarketSignalCompanyInputs,
  type MarketSignalPort,
  type MarketSignalReadQuery,
  type MarketSignalReadResult,
} from "../src/index.ts";

const policy = "a5000000-0000-4000-8000-000000000001";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fingerprint = (n: number) => String(n).padStart(32, "0");

const crust = (
  observedOn: string,
  headcount: number,
): MarketHeadcountPoint => ({
  headcount,
  observedOn,
  provider: "crust",
});

function company(
  n: number,
  change: Partial<MarketSignalCompanyInputs> = {},
): MarketSignalCompanyInputs {
  return {
    enrichment: emptyMarketCompanyEnrichmentFacts,
    funding: null,
    inputFingerprint: fingerprint(n),
    listedOn: null,
    marketCompanyId: id(n),
    points: [],
    signals: [],
    trackingStatus: "tracked",
    ...change,
  };
}

type Script = {
  /** What a read of a page or a company answers, in order, then the last one again. */
  reads: MarketSignalReadResult[];
  /** What each apply answers, in order, then `applied` with zero counts. */
  applies?: ApplyMarketCompanySignalsResult[];
};

function read(
  companies: readonly MarketSignalCompanyInputs[],
  change: {
    asOf?: string;
    hasMore?: boolean;
    remainingCount?: number;
    rules?: MarketSignalRules;
  } = {},
): MarketSignalReadResult {
  return {
    asOf: change.asOf ?? "2026-11-20",
    companies,
    hasMore: change.hasMore ?? false,
    outcome: "read",
    policyVersionId: policy,
    remainingCount: change.remainingCount ?? companies.length,
    rules: change.rules ?? defaultMarketSignalRules,
  };
}

function port(script: Script) {
  const reads: MarketSignalReadQuery[] = [];
  const applies: ApplyMarketCompanySignalsCommand[] = [];
  let readIndex = 0;
  let applyIndex = 0;
  const implementation: MarketSignalPort = {
    applyMarketCompanySignals: vi.fn(
      async (
        command: ApplyMarketCompanySignalsCommand,
      ): Promise<ApplyMarketCompanySignalsResult> => {
        applies.push(command);
        const answer = script.applies?.[applyIndex];
        applyIndex += 1;
        return answer ?? applied(0, 0, 0);
      },
    ),
    readMarketSignalInputs: vi.fn(async (query) => {
      reads.push(query);
      const answer =
        script.reads[Math.min(readIndex, script.reads.length - 1)]!;
      readIndex += 1;
      return answer;
    }),
  };
  return { applies, implementation, reads };
}

const applied = (
  gainedCount: number,
  lostCount: number,
  opennessScore = 0,
): ApplyMarketCompanySignalsResult => ({
  gainedCount,
  lostCount,
  opennessScore,
  outcome: "applied",
});

const openShrinking: MarketSignalRecord = {
  dedupeKey: "headcount_shrinking:2026-11-10",
  endedOn: null,
  functionKey: null,
  id: id(900),
  isLive: true,
  kind: "headcount_shrinking",
  lastConfirmedOn: "2026-11-19",
  occurredOn: "2026-11-10",
  origin: "data_rule",
  strength: "medium",
};

const shrinkingPoints = (now: number) => [
  crust("2026-05-20", 100),
  crust("2026-11-19", now),
];

describe("recomputeMarketSignalBatch", () => {
  it("hands the stored enrichment to the domain, so a recent raise and a team signal are derived from it", async () => {
    const month = (back: number) =>
      back === 0
        ? "2026-11-01"
        : `2026-${String(11 - back).padStart(2, "0")}-01`;
    const team = (periodMonth: string, headcount: number, key: string) => ({
      functionKey: "sales" as const,
      headcount,
      observedOn: periodMonth.replace(/-01$/u, "-28"),
      periodMonth,
      providerLabel: key,
    });
    const enrichment = {
      ...emptyMarketCompanyEnrichmentFacts,
      fundingRounds: [
        { amountUsd: 5, announcedOn: "2026-10-01", roundType: "seed" },
      ],
      fundingStoredOn: "2026-11-10",
      functionHeadcount: [
        team(month(6), 40, "Sales"),
        team(month(0), 28, "Sales"),
        {
          functionKey: "operations" as const,
          headcount: 200,
          observedOn: "2026-05-28",
          periodMonth: month(6),
          providerLabel: "Operations",
        },
        {
          functionKey: "operations" as const,
          headcount: 200,
          observedOn: "2026-11-28",
          periodMonth: month(0),
          providerLabel: "Operations",
        },
      ],
      functionHeadcountStoredOn: "2026-11-10",
    };
    const { applies, implementation } = port({
      applies: [applied(2, 0, 20)],
      reads: [read([company(1, { enrichment })])],
    });
    await recomputeMarketSignalBatch(implementation, {
      after: null,
      limit: 25,
    });
    const rules = applies[0]!.derivation.rules;
    expect(rules.find((rule) => rule.kind === "recent_raise")).toMatchObject({
      dedupeKey: "recent_raise:2026-10-01",
      live: true,
    });
    expect(
      rules.find(
        (rule) =>
          rule.kind === "function_shrinking" && rule.functionKey === "sales",
      ),
    ).toMatchObject({
      dedupeKey: "function_shrinking:sales:2026-11-20",
      live: true,
      strength: "high",
    });
    expect(applies[0]!.derivation.score).toBe(20);
  });

  it("reads a page, derives each company in the domain and applies it with its fence", async () => {
    const { applies, implementation, reads } = port({
      applies: [applied(1, 0, 30), applied(0, 0, 0)],
      reads: [read([company(1, { points: shrinkingPoints(80) }), company(2)])],
    });
    const result = await recomputeMarketSignalBatch(implementation, {
      after: null,
      limit: 25,
    });
    expect(reads).toEqual([
      { afterId: null, limit: 25, marketCompanyId: null },
    ]);
    expect(applies).toHaveLength(2);
    expect(applies[0]).toMatchObject({
      asOf: "2026-11-20",
      inputFingerprint: fingerprint(1),
      marketCompanyId: id(1),
      policyVersionId: policy,
      ruleVersion: "market-signal-rules-v1",
      rules: defaultMarketSignalRules,
    });
    expect(applies[0]!.derivation.score).toBe(30);
    expect(applies[0]!.derivation.rules).toHaveLength(17);
    expect(
      applies[0]!.derivation.rules
        .slice(0, 5)
        .map((rule) => `${rule.kind}:${rule.state}`),
    ).toEqual([
      "stalled_funding:unknown",
      "headcount_shrinking:true",
      "vesting_cohort:unknown",
      "recent_raise:unknown",
      "hiring_slowdown:unknown",
    ]);
    expect(
      applies[0]!.derivation.rules
        .slice(5)
        .every(
          (rule) =>
            rule.kind === "function_shrinking" &&
            rule.functionKey !== null &&
            rule.state === "unknown",
        ),
    ).toBe(true);
    expect(applies[1]!.derivation.score).toBe(0);
    expect(result).toEqual({
      expired: 0,
      gained: 1,
      hasMore: false,
      lost: 0,
      nextAfter: id(2),
      refused: 0,
      remainingCount: 2,
      scored: 2,
      stale: 0,
      vestingNoDepth: 2,
    });
  });

  it("ends an open while-true signal on the first day the rule is false, two days apart", async () => {
    const dayOne = port({
      applies: [applied(0, 0, 20)],
      reads: [
        read(
          [
            company(1, {
              points: shrinkingPoints(90),
              signals: [openShrinking],
            }),
          ],
          {
            asOf: "2026-11-19",
          },
        ),
      ],
    });
    await recomputeMarketSignalBatch(dayOne.implementation, {
      after: null,
      limit: 25,
    });
    expect(dayOne.applies[0]!.derivation.score).toBe(20);
    expect(dayOne.applies[0]!.derivation.liveSignalIds).toEqual([
      openShrinking.id,
    ]);

    const dayTwo = port({
      applies: [applied(0, 1, 0)],
      reads: [
        read([
          company(1, { points: shrinkingPoints(91), signals: [openShrinking] }),
        ]),
      ],
    });
    const result = await recomputeMarketSignalBatch(dayTwo.implementation, {
      after: null,
      limit: 25,
    });
    const rule = dayTwo.applies[0]!.derivation.rules.find(
      (item) => item.kind === "headcount_shrinking",
    );
    expect(rule?.state).toBe("false");
    expect(dayTwo.applies[0]!.derivation.liveSignalIds).toEqual([]);
    expect(dayTwo.applies[0]!.derivation.score).toBe(0);
    expect(result.lost).toBe(1);
  });

  it("takes a fade change up on the next pass with no write to the event day", async () => {
    const layoffs: MarketSignalRecord = {
      dedupeKey: "news:1",
      endedOn: null,
      functionKey: null,
      id: id(901),
      isLive: false,
      kind: "layoffs",
      lastConfirmedOn: null,
      occurredOn: "2026-02-20",
      origin: "news_research",
      strength: "medium",
    };
    const longer: MarketSignalRules = {
      ...defaultMarketSignalRules,
      fadeMonths: { ...defaultMarketSignalRules.fadeMonths, layoffs: 12 },
    };
    const before = port({
      reads: [read([company(1, { signals: [layoffs] })])],
    });
    await recomputeMarketSignalBatch(before.implementation, {
      after: null,
      limit: 25,
    });
    expect(before.applies[0]!.derivation.liveSignalIds).toEqual([]);
    expect(before.applies[0]!.derivation.score).toBe(0);
    const after = port({
      reads: [read([company(1, { signals: [layoffs] })], { rules: longer })],
    });
    await recomputeMarketSignalBatch(after.implementation, {
      after: null,
      limit: 25,
    });
    expect(after.applies[0]!.derivation.liveSignalIds).toEqual([layoffs.id]);
    expect(after.applies[0]!.derivation.score).toBe(20);
    expect(after.applies[0]!.rules).toBe(longer);
  });

  it("scores a dormant company zero with nothing live", async () => {
    const { applies, implementation } = port({
      applies: [applied(0, 1, 0)],
      reads: [
        read([
          company(1, {
            points: shrinkingPoints(50),
            signals: [openShrinking],
            trackingStatus: "dormant",
          }),
        ]),
      ],
    });
    await recomputeMarketSignalBatch(implementation, {
      after: null,
      limit: 25,
    });
    expect(applies[0]!.derivation).toEqual({
      liveSignalIds: [],
      rules: [],
      schemaVersion: 2,
      score: 0,
    });
  });

  it("reads a company again once when its apply is stale, and applies the fresh inputs", async () => {
    const { applies, implementation, reads } = port({
      applies: [{ outcome: "stale" }, applied(1, 0, 30)],
      reads: [
        read([company(1, { points: shrinkingPoints(95) })]),
        read([
          company(1, {
            inputFingerprint: fingerprint(2),
            points: shrinkingPoints(80),
          }),
        ]),
      ],
    });
    const result = await recomputeMarketSignalBatch(implementation, {
      after: null,
      limit: 25,
    });
    expect(reads).toEqual([
      { afterId: null, limit: 25, marketCompanyId: null },
      { afterId: null, limit: null, marketCompanyId: id(1) },
    ]);
    expect(applies.map((apply) => apply.inputFingerprint)).toEqual([
      fingerprint(1),
      fingerprint(2),
    ]);
    expect(applies[1]!.derivation.score).toBe(30);
    expect(result).toMatchObject({ gained: 1, scored: 1, stale: 0 });
  });

  it("does the same when the rules changed in between", async () => {
    const { implementation, reads } = port({
      applies: [{ outcome: "policy_changed" }, applied(0, 0, 0)],
      reads: [read([company(1)]), read([company(1)])],
    });
    const result = await recomputeMarketSignalBatch(implementation, {
      after: null,
      limit: 25,
    });
    expect(reads).toHaveLength(2);
    expect(result).toMatchObject({ scored: 1, stale: 0 });
  });

  it("counts a company stale when it is refused twice, and carries on with the page", async () => {
    const { applies, implementation } = port({
      applies: [{ outcome: "stale" }, { outcome: "stale" }, applied(0, 0, 0)],
      reads: [read([company(1), company(2)]), read([company(1)])],
    });
    const result = await recomputeMarketSignalBatch(implementation, {
      after: null,
      limit: 25,
    });
    expect(applies).toHaveLength(3);
    expect(result).toMatchObject({
      scored: 1,
      stale: 1,
      expired: 0,
      refused: 0,
    });
  });

  it("counts an expired evaluation without reading again, and a refusal as refused", async () => {
    const { applies, implementation, reads } = port({
      applies: [
        { outcome: "expired" },
        { outcome: "invalid_request" },
        { outcome: "not_found" },
      ],
      reads: [read([company(1), company(2), company(3)])],
    });
    const result = await recomputeMarketSignalBatch(implementation, {
      after: null,
      limit: 25,
    });
    expect(reads).toHaveLength(1);
    expect(applies).toHaveLength(3);
    expect(result).toMatchObject({
      expired: 1,
      refused: 2,
      scored: 0,
      stale: 0,
    });
  });

  it("reports whether more are left and where to continue", async () => {
    const { implementation } = port({
      reads: [
        read([company(1), company(2)], { hasMore: true, remainingCount: 5 }),
      ],
    });
    expect(
      await recomputeMarketSignalBatch(implementation, {
        after: null,
        limit: 2,
      }),
    ).toMatchObject({ hasMore: true, nextAfter: id(2), remainingCount: 5 });
  });

  it("answers an empty page with nothing to continue from", async () => {
    const { applies, implementation } = port({ reads: [read([])] });
    expect(
      await recomputeMarketSignalBatch(implementation, {
        after: id(7),
        limit: 25,
      }),
    ).toEqual({
      expired: 0,
      gained: 0,
      hasMore: false,
      lost: 0,
      nextAfter: null,
      refused: 0,
      remainingCount: 0,
      scored: 0,
      stale: 0,
      vestingNoDepth: 0,
    });
    expect(applies).toEqual([]);
  });

  it("counts only the companies whose vesting rule lacked the history", async () => {
    const deep = [
      crust("2022-05-20", 100),
      crust("2023-05-20", 110),
      crust("2026-11-19", 120),
    ];
    const { implementation } = port({
      reads: [read([company(1, { points: deep }), company(2)])],
    });
    expect(
      (
        await recomputeMarketSignalBatch(implementation, {
          after: null,
          limit: 25,
        })
      ).vestingNoDepth,
    ).toBe(1);
  });

  it("refuses a page size the door would refuse, and a page that cannot be read", async () => {
    const { implementation } = port({ reads: [read([])] });
    await expect(
      recomputeMarketSignalBatch(implementation, { after: null, limit: 0 }),
    ).rejects.toThrow("market_signal_recompute_invalid_limit");
    await expect(
      recomputeMarketSignalBatch(implementation, { after: null, limit: 51 }),
    ).rejects.toThrow("market_signal_recompute_invalid_limit");
    const refusing = port({ reads: [{ outcome: "invalid_request" }] });
    await expect(
      recomputeMarketSignalBatch(refusing.implementation, {
        after: null,
        limit: 25,
      }),
    ).rejects.toThrow("market_signal_recompute_read_refused");
  });

  it("carries identifiers and counts only", async () => {
    const { implementation } = port({
      applies: [applied(1, 0, 30)],
      reads: [read([company(1, { points: shrinkingPoints(80) })])],
    });
    const result = await recomputeMarketSignalBatch(implementation, {
      after: null,
      limit: 25,
    });
    expect(findUnsafeEventValues(result)).toEqual([]);
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
    expect(Object.keys(result).sort()).toEqual([
      "expired",
      "gained",
      "hasMore",
      "lost",
      "nextAfter",
      "refused",
      "remainingCount",
      "scored",
      "stale",
      "vestingNoDepth",
    ]);
  });
});

describe("recomputeMarketCompanySignals", () => {
  it("reads one company and applies it", async () => {
    const { applies, implementation, reads } = port({
      applies: [applied(1, 0, 30)],
      reads: [read([company(1, { points: shrinkingPoints(80) })])],
    });
    expect(
      await recomputeMarketCompanySignals(implementation, {
        marketCompanyId: id(1),
      }),
    ).toEqual({
      gainedCount: 1,
      lostCount: 0,
      outcome: "applied",
    });
    expect(reads).toEqual([
      { afterId: null, limit: null, marketCompanyId: id(1) },
    ]);
    expect(applies[0]!.derivation.score).toBe(30);
  });

  it("reads again once when stale or when the rules changed, and then gives up as stale", async () => {
    const stale = port({
      applies: [{ outcome: "stale" }, { outcome: "stale" }],
      reads: [read([company(1)])],
    });
    expect(
      await recomputeMarketCompanySignals(stale.implementation, {
        marketCompanyId: id(1),
      }),
    ).toEqual({
      outcome: "stale",
    });
    expect(stale.reads).toHaveLength(2);
    const changed = port({
      applies: [{ outcome: "policy_changed" }, applied(0, 0, 0)],
      reads: [read([company(1)])],
    });
    expect(
      await recomputeMarketCompanySignals(changed.implementation, {
        marketCompanyId: id(1),
      }),
    ).toEqual({
      gainedCount: 0,
      lostCount: 0,
      outcome: "applied",
    });
    const rules = port({
      applies: [{ outcome: "policy_changed" }, { outcome: "policy_changed" }],
      reads: [read([company(1)])],
    });
    expect(
      await recomputeMarketCompanySignals(rules.implementation, {
        marketCompanyId: id(1),
      }),
    ).toEqual({
      outcome: "stale",
    });
  });

  it("passes the other refusals through", async () => {
    for (const outcome of [
      "expired",
      "invalid_request",
      "not_found",
    ] as const) {
      const { implementation } = port({
        applies: [{ outcome }],
        reads: [read([company(1)])],
      });
      expect(
        await recomputeMarketCompanySignals(implementation, {
          marketCompanyId: id(1),
        }),
      ).toEqual({
        outcome,
      });
    }
    const missing = port({ reads: [{ outcome: "not_found" }] });
    expect(
      await recomputeMarketCompanySignals(missing.implementation, {
        marketCompanyId: id(1),
      }),
    ).toEqual({
      outcome: "not_found",
    });
    const empty = port({ reads: [read([])] });
    expect(
      await recomputeMarketCompanySignals(empty.implementation, {
        marketCompanyId: id(1),
      }),
    ).toEqual({
      outcome: "not_found",
    });
  });
});
