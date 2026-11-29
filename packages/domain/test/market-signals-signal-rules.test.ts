import { describe, expect, it } from "vitest";

import vectors from "../src/market-signals/market-signals.vectors.json" with { type: "json" };
import {
  crossProviderScale,
  currentHeadcountPoint,
  defaultMarketSignalRules,
  deriveMarketCompanySignals,
  emptyMarketCompanyEnrichmentFacts,
  evaluateMarketSignalRule,
  headcountAnchorAt,
  marketSignalDataRuleKinds,
  marketSignalFunctionKeys,
  marketSignalRuleSlots,
  type MarketCompanyEnrichmentFacts,
  type MarketCompanySignalInput,
  type MarketHeadcountPoint,
  type MarketSignalDataRuleKind,
  type MarketSignalFunctionKey,
  type MarketSignalRecord,
  type MarketSignalRules,
} from "../src/index.js";

const asOf = vectors.asOfDateUtc;
const rules = defaultMarketSignalRules;

function toPoints(
  raw: readonly (readonly (string | number)[])[],
): MarketHeadcountPoint[] {
  return raw.map(([provider, observedOn, headcount]) => ({
    headcount: headcount as number,
    observedOn: observedOn as string,
    provider: provider as "crust" | "exa",
  }));
}

function inputOf(
  testCase: (typeof vectors.ruleCases)[number],
): MarketCompanySignalInput {
  return {
    funding: testCase.funding,
    listedOn: testCase.listedOn,
    enrichment:
      (testCase.enrichment as MarketCompanyEnrichmentFacts | null) ??
      emptyMarketCompanyEnrichmentFacts,
    points: toPoints(testCase.points),
    signals: testCase.signals as MarketSignalRecord[],
    trackingStatus: "tracked",
  };
}

describe("golden market signal rule vectors", () => {
  it("has a closed, uniquely named vector format", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.asOfDateUtc).toBe("2026-11-20");
    expect(new Set(vectors.ruleCases.map((item) => item.name)).size).toBe(
      vectors.ruleCases.length,
    );
  });

  it("covers every data rule, and a passing and a failing case at its thresholds", () => {
    const states = new Map<string, Set<string>>();
    for (const testCase of vectors.ruleCases) {
      const seen = states.get(testCase.kind) ?? new Set<string>();
      seen.add(testCase.expected.state);
      states.set(testCase.kind, seen);
    }
    expect([...states.keys()].sort()).toEqual(
      [...marketSignalDataRuleKinds].sort(),
    );
    for (const kind of marketSignalDataRuleKinds) {
      expect([...states.get(kind)!].sort()).toEqual([
        "false",
        "true",
        "unknown",
      ]);
    }
  });

  it.each(vectors.ruleCases)("$name", (testCase) => {
    const kind = testCase.kind as MarketSignalDataRuleKind;
    const found = evaluateMarketSignalRule(
      kind,
      inputOf(testCase),
      rules,
      asOf,
      testCase.functionKey as MarketSignalFunctionKey | null,
    );
    const { expected } = testCase;
    expect(found.state).toBe(expected.state);
    if (found.state === "true") {
      expect(found.strength).toBe(expected.strength);
      expect({ ...found.evidence }).toMatchObject(
        (expected as { evidence?: Record<string, unknown> }).evidence ?? {},
      );
      const occurredOn = (expected as { occurredOn?: string }).occurredOn;
      expect(found.occurredOn).toBe(occurredOn ?? null);
    } else {
      expect(found.reason).toBe((expected as { reason: string }).reason);
    }
  });

  it("is wall-clock independent: two calls with the same day are identical", () => {
    const testCase = vectors.ruleCases[0]!;
    const first = evaluateMarketSignalRule(
      "headcount_shrinking",
      inputOf(testCase),
      rules,
      asOf,
    );
    const second = evaluateMarketSignalRule(
      "headcount_shrinking",
      inputOf(testCase),
      rules,
      asOf,
    );
    expect(first).toEqual(second);
  });

  it("refuses a malformed day", () => {
    expect(() =>
      evaluateMarketSignalRule(
        "vesting_cohort",
        {
          enrichment: emptyMarketCompanyEnrichmentFacts,
          funding: null,
          listedOn: null,
          points: [],
          signals: [],
          trackingStatus: "tracked",
        },
        rules,
        "2026-13-01",
      ),
    ).toThrow("The evaluation day is malformed.");
  });

  it("takes a function for function shrinking and for no other rule", () => {
    const input = inputOf(vectors.ruleCases[0]!);
    expect(() =>
      evaluateMarketSignalRule("function_shrinking", input, rules, asOf),
    ).toThrow("Function shrinking is evaluated for one function");
    expect(() =>
      evaluateMarketSignalRule("recent_raise", input, rules, asOf, "sales"),
    ).toThrow("Function shrinking is evaluated for one function");
  });
});

describe("headcount anchors", () => {
  const points = toPoints([
    ["crust", "2026-05-15", 100],
    ["exa", "2026-05-22", 101],
    ["crust", "2026-05-25", 102],
  ]);

  it("prefers the preferred provider over a nearer point of the other", () => {
    expect(headcountAnchorAt(points, "2026-05-20", "crust", rules)).toEqual({
      headcount: 100,
      observedOn: "2026-05-15",
      provider: "crust",
    });
    expect(headcountAnchorAt(points, "2026-05-20", "exa", rules)).toEqual({
      headcount: 101,
      observedOn: "2026-05-22",
      provider: "exa",
    });
  });

  it("takes the earlier of two points the same distance away", () => {
    expect(
      headcountAnchorAt(
        toPoints([
          ["crust", "2026-05-18", 1],
          ["crust", "2026-05-22", 2],
        ]),
        "2026-05-20",
        "crust",
        rules,
      )?.headcount,
    ).toBe(1);
  });

  it("finds nothing outside the tolerance", () => {
    expect(headcountAnchorAt(points, "2026-01-01", "crust", rules)).toBeNull();
  });

  it("reads no current point from an old or a future point", () => {
    expect(
      currentHeadcountPoint(
        toPoints([["crust", "2026-11-21", 5]]),
        rules,
        asOf,
      ),
    ).toBeNull();
    expect(
      currentHeadcountPoint(
        toPoints([["crust", "2026-11-12", 5]]),
        rules,
        asOf,
      ),
    ).toBeNull();
  });

  it("scales from at most the policy's most recent pairs", () => {
    const pairs = toPoints([
      ["crust", "2026-11-14", 100],
      ["exa", "2026-11-14", 90],
      ["crust", "2026-11-07", 100],
      ["exa", "2026-11-07", 90],
      ["crust", "2026-10-31", 100],
      ["exa", "2026-10-31", 90],
      ["crust", "2026-10-24", 100],
      ["exa", "2026-10-24", 90],
      ["crust", "2026-10-17", 100],
      ["exa", "2026-10-17", 100],
    ]);
    expect(crossProviderScale(pairs, rules)).toEqual({
      outcome: "scaled",
      pairCount: 4,
      scaleBp: 9000,
    });
  });

  it("averages the two middle ratios of an even number of pairs, rounding down", () => {
    const pairs = toPoints([
      ["crust", "2026-11-14", 100],
      ["exa", "2026-11-14", 80],
      ["crust", "2026-11-07", 100],
      ["exa", "2026-11-07", 91],
    ]);
    expect(crossProviderScale(pairs, rules)).toEqual({
      outcome: "scaled",
      pairCount: 2,
      scaleBp: 8550,
    });
  });

  it("ignores a Crustdata point of zero people when pairing", () => {
    expect(
      crossProviderScale(
        toPoints([
          ["crust", "2026-11-14", 0],
          ["exa", "2026-11-14", 90],
        ]),
        rules,
      ),
    ).toEqual({ outcome: "no_pair" });
  });

  it("is never clamped: a scale outside the bounds is refused", () => {
    expect(
      crossProviderScale(
        toPoints([
          ["crust", "2026-11-14", 100],
          ["exa", "2026-11-14", 74],
        ]),
        rules,
      ),
    ).toEqual({ outcome: "out_of_bounds" });
  });
});

const dayBefore = "2026-11-19";

type Derivation = ReturnType<typeof deriveMarketCompanySignals>["derivation"];

function ruleOf(
  derivation: Derivation,
  kind: MarketSignalDataRuleKind,
  functionKey: MarketSignalFunctionKey | null = null,
) {
  return derivation.rules.find(
    (rule) => rule.kind === kind && rule.functionKey === functionKey,
  );
}

function openShrinking(
  overrides: Partial<MarketSignalRecord> = {},
): MarketSignalRecord {
  return {
    dedupeKey: "headcount_shrinking:2026-10-01",
    endedOn: null,
    functionKey: null,
    id: "00000000-0000-4000-8000-0000000000a1",
    isLive: true,
    kind: "headcount_shrinking",
    lastConfirmedOn: dayBefore,
    occurredOn: "2026-10-01",
    origin: "data_rule",
    strength: "medium",
    ...overrides,
  };
}

function company(
  overrides: Partial<MarketCompanySignalInput>,
): MarketCompanySignalInput {
  return {
    enrichment: emptyMarketCompanyEnrichmentFacts,
    funding: null,
    listedOn: null,
    points: [],
    signals: [],
    trackingStatus: "tracked",
    ...overrides,
  };
}

const shrinkingPoints = (now: number) =>
  toPoints([
    ["crust", "2026-05-20", 100],
    ["crust", "2026-11-18", now],
  ]);

describe("one company's evaluation", () => {
  it("gains a signal the first day a rule holds and dates it that day", () => {
    const { derivation } = deriveMarketCompanySignals(
      company({ points: shrinkingPoints(80) }),
      rules,
      asOf,
    );
    expect(derivation.rules).toHaveLength(marketSignalRuleSlots.length);
    expect(ruleOf(derivation, "headcount_shrinking")).toEqual({
      dedupeKey: "headcount_shrinking:2026-11-20",
      evidence: {
        anchorHeadcount: 100,
        anchorMonths: 6,
        anchorProvider: "crust",
        declineBp: 2000,
        nowHeadcount: 80,
        nowProvider: "crust",
        pairCount: null,
        scaleBp: null,
      },
      functionKey: null,
      kind: "headcount_shrinking",
      live: true,
      occurredOn: "2026-11-20",
      state: "true",
      strength: "high",
    });
    expect(ruleOf(derivation, "stalled_funding")).toEqual({
      dedupeKey: null,
      evidence: null,
      functionKey: null,
      kind: "stalled_funding",
      live: false,
      occurredOn: null,
      state: "unknown",
      strength: null,
    });
    expect(derivation.liveSignalIds).toEqual([]);
    expect(derivation.score).toBe(30);
    expect(derivation.schemaVersion).toBe(2);
  });

  it("keeps the day an open signal first held while the rule still holds", () => {
    const open = openShrinking({ strength: "high" });
    const { derivation } = deriveMarketCompanySignals(
      company({ points: shrinkingPoints(90), signals: [open] }),
      rules,
      asOf,
    );
    const rule = derivation.rules.find(
      (item) => item.kind === "headcount_shrinking",
    );
    expect(rule).toMatchObject({
      dedupeKey: "headcount_shrinking:2026-10-01",
      occurredOn: "2026-10-01",
      state: "true",
      strength: "medium",
    });
    expect(derivation.liveSignalIds).toEqual([open.id]);
    expect(derivation.score).toBe(20);
  });

  it("ends an open signal on the first day the rule is false and drops its weight", () => {
    const open = openShrinking();
    const before = deriveMarketCompanySignals(
      company({ points: shrinkingPoints(90), signals: [open] }),
      rules,
      dayBefore,
    );
    expect(before.derivation.score).toBe(20);
    const after = deriveMarketCompanySignals(
      company({ points: shrinkingPoints(91), signals: [open] }),
      rules,
      asOf,
    );
    expect(
      after.derivation.rules.find((item) => item.kind === "headcount_shrinking")
        ?.state,
    ).toBe("false");
    expect(after.derivation.liveSignalIds).toEqual([]);
    expect(after.derivation.score).toBe(0);
  });

  it("leaves an open signal live while a rule is unknown for 14 days, then ends it as stale", () => {
    const within = deriveMarketCompanySignals(
      company({
        signals: [openShrinking({ lastConfirmedOn: "2026-11-06" })],
      }),
      rules,
      asOf,
    );
    expect(
      within.derivation.rules.find(
        (item) => item.kind === "headcount_shrinking",
      )?.state,
    ).toBe("unknown");
    expect(within.derivation.liveSignalIds).toEqual([
      "00000000-0000-4000-8000-0000000000a1",
    ]);
    expect(within.derivation.score).toBe(20);
    expect(within.unknownReasons).toEqual({
      headcount_shrinking: "no_current_point",
      hiring_slowdown: "no_enrichment",
      recent_raise: "no_enrichment",
      stalled_funding: "no_snapshot",
      vesting_cohort: "no_start_anchor",
    });

    const past = deriveMarketCompanySignals(
      company({
        signals: [openShrinking({ lastConfirmedOn: "2026-11-05" })],
      }),
      rules,
      asOf,
    );
    expect(
      past.derivation.rules.find((item) => item.kind === "headcount_shrinking")
        ?.state,
    ).toBe("stale");
    expect(past.derivation.liveSignalIds).toEqual([]);
    expect(past.derivation.score).toBe(0);
  });

  it("replaces an open signal whose key changed and reopens an ended one with the key", () => {
    const stalledFunding = {
      lastRoundOn: "2024-11-20",
      lastRoundToken: "series_b",
      fundingTotalUsd: 1,
      snapshotOn: "2026-11-19",
    };
    const points = toPoints([
      ["crust", "2024-11-20", 100],
      ["crust", "2026-01-15", 120],
    ]);
    const old: MarketSignalRecord = {
      dedupeKey: "stalled_funding:2025-08-01",
      endedOn: null,
      functionKey: null,
      id: "00000000-0000-4000-8000-0000000000b1",
      isLive: true,
      kind: "stalled_funding",
      lastConfirmedOn: dayBefore,
      occurredOn: "2025-08-01",
      origin: "data_rule",
      strength: "medium",
    };
    const replaced = deriveMarketCompanySignals(
      company({ funding: stalledFunding, points, signals: [old] }),
      rules,
      asOf,
    );
    expect(replaced.derivation.liveSignalIds).toEqual([]);
    expect(replaced.derivation.score).toBe(20);

    const ended: MarketSignalRecord = {
      ...old,
      dedupeKey: "stalled_funding:2026-11-20",
      endedOn: "2026-11-10",
      isLive: false,
      occurredOn: "2026-11-20",
    };
    // An ended row dated in the future is only reachable through a key match: it is reopened.
    const reopened = deriveMarketCompanySignals(
      company({ funding: stalledFunding, points, signals: [ended] }),
      rules,
      asOf,
    );
    expect(reopened.derivation.liveSignalIds).toEqual([old.id]);
    expect(reopened.derivation.score).toBe(20);
  });

  it("brings a faded signal back when the fade grows, with no write to its event day", () => {
    const layoffs: MarketSignalRecord = {
      dedupeKey: "news:layoffs",
      endedOn: null,
      functionKey: null,
      id: "00000000-0000-4000-8000-0000000000c1",
      isLive: false,
      kind: "layoffs",
      lastConfirmedOn: null,
      occurredOn: "2026-02-20",
      origin: "news_research",
      strength: "medium",
    };
    const faded = deriveMarketCompanySignals(
      company({ signals: [layoffs] }),
      rules,
      asOf,
    );
    expect(faded.derivation.liveSignalIds).toEqual([]);
    expect(faded.derivation.score).toBe(0);
    const longer: MarketSignalRules = {
      ...rules,
      fadeMonths: { ...rules.fadeMonths, layoffs: 12 },
    };
    const extended = deriveMarketCompanySignals(
      company({ signals: [layoffs] }),
      longer,
      asOf,
    );
    expect(extended.derivation.liveSignalIds).toEqual([layoffs.id]);
    expect(extended.derivation.score).toBe(20);
  });

  it("fades a signal at its fade months and not a day before", () => {
    const layoffs = (occurredOn: string): MarketSignalRecord => ({
      dedupeKey: `news:${occurredOn}`,
      endedOn: null,
      functionKey: null,
      id: "00000000-0000-4000-8000-0000000000c2",
      isLive: true,
      kind: "layoffs",
      lastConfirmedOn: null,
      occurredOn,
      origin: "news_research",
      strength: "low",
    });
    expect(
      deriveMarketCompanySignals(
        company({ signals: [layoffs("2026-02-21")] }),
        rules,
        asOf,
      ).derivation.score,
    ).toBe(10);
    expect(
      deriveMarketCompanySignals(
        company({ signals: [layoffs("2026-02-20")] }),
        rules,
        asOf,
      ).derivation.score,
    ).toBe(0);
  });

  it("scores a dormant company zero with no rule evaluated and nothing live", () => {
    const { derivation, unknownReasons } = deriveMarketCompanySignals(
      company({
        points: shrinkingPoints(50),
        signals: [openShrinking()],
        trackingStatus: "dormant",
      }),
      rules,
      asOf,
    );
    expect(derivation).toEqual({
      liveSignalIds: [],
      rules: [],
      schemaVersion: 2,
      score: 0,
    });
    expect(unknownReasons).toEqual({});
  });

  it("makes stalled funding false for a listed company and ends an open one", () => {
    const open: MarketSignalRecord = {
      dedupeKey: "stalled_funding:2026-11-20",
      endedOn: null,
      functionKey: null,
      id: "00000000-0000-4000-8000-0000000000b2",
      isLive: true,
      kind: "stalled_funding",
      lastConfirmedOn: dayBefore,
      occurredOn: "2026-11-01",
      origin: "data_rule",
      strength: "medium",
    };
    const { derivation } = deriveMarketCompanySignals(
      company({ listedOn: "2026-06-01", signals: [open] }),
      rules,
      asOf,
    );
    expect(
      derivation.rules.find((item) => item.kind === "stalled_funding")?.state,
    ).toBe("false");
    expect(derivation.liveSignalIds).toEqual([]);
    expect(derivation.score).toBe(0);
  });

  it("evaluates exactly the seventeen slots, in order, for a tracked company", () => {
    const { derivation } = deriveMarketCompanySignals(company({}), rules, asOf);
    expect(
      derivation.rules.map(({ kind, functionKey }) => ({ functionKey, kind })),
    ).toEqual([...marketSignalRuleSlots]);
    expect(marketSignalRuleSlots).toHaveLength(17);
    expect(marketSignalRuleSlots.slice(0, 5).map((slot) => slot.kind)).toEqual(
      marketSignalDataRuleKinds.filter((kind) => kind !== "function_shrinking"),
    );
    expect(
      marketSignalRuleSlots.slice(5).map((slot) => slot.functionKey),
    ).toEqual([...marketSignalFunctionKeys]);
  });

  it("refuses a malformed day", () => {
    expect(() =>
      deriveMarketCompanySignals(company({}), rules, "yesterday"),
    ).toThrow("The evaluation day is malformed.");
  });
});

const teamMonths = { anchor: "2026-04-01", newest: "2026-10-01" } as const;

function teamFacts(
  teams: Readonly<
    Partial<
      Record<MarketSignalFunctionKey | "other", readonly [number, number]>
    >
  >,
): MarketCompanyEnrichmentFacts {
  return {
    ...emptyMarketCompanyEnrichmentFacts,
    functionHeadcount: Object.entries(teams).flatMap(([key, pair]) => [
      {
        functionKey: key as MarketSignalFunctionKey,
        headcount: pair![0],
        observedOn: "2026-04-30",
        periodMonth: teamMonths.anchor,
        providerLabel: key,
      },
      {
        functionKey: key as MarketSignalFunctionKey,
        headcount: pair![1],
        observedOn: "2026-10-31",
        periodMonth: teamMonths.newest,
        providerLabel: key,
      },
    ]),
    functionHeadcountStoredOn: "2026-11-01",
  };
}

function openTeamSignal(
  functionKey: MarketSignalFunctionKey,
  overrides: Partial<MarketSignalRecord> = {},
): MarketSignalRecord {
  return {
    dedupeKey: `function_shrinking:${functionKey}:2026-10-01`,
    endedOn: null,
    functionKey,
    id: `00000000-0000-4000-8000-0000000000${functionKey === "sales" ? "d1" : "d2"}`,
    isLive: true,
    kind: "function_shrinking",
    lastConfirmedOn: dayBefore,
    occurredOn: "2026-10-01",
    origin: "data_rule",
    strength: "medium",
    ...overrides,
  };
}

describe("team signals in one company's evaluation", () => {
  const bothShrinking = teamFacts({
    engineering: [40, 28],
    operations: [200, 200],
    sales: [40, 28],
  });

  it("raises a signal for each team that matches, dated the day each first held", () => {
    const { derivation } = deriveMarketCompanySignals(
      company({ enrichment: bothShrinking }),
      rules,
      asOf,
    );
    for (const team of ["sales", "engineering"] as const) {
      expect(ruleOf(derivation, "function_shrinking", team)).toMatchObject({
        dedupeKey: `function_shrinking:${team}:2026-11-20`,
        functionKey: team,
        live: true,
        occurredOn: "2026-11-20",
        state: "true",
        strength: "high",
      });
    }
    expect(
      ruleOf(derivation, "function_shrinking", "operations"),
    ).toMatchObject({ live: false, state: "false" });
    expect(derivation.score).toBe(0);
  });

  it("ends one team's signal and leaves the other open", () => {
    const sales = openTeamSignal("sales");
    const engineering = openTeamSignal("engineering");
    const { derivation } = deriveMarketCompanySignals(
      company({
        enrichment: teamFacts({
          engineering: [40, 40],
          operations: [200, 200],
          sales: [40, 28],
        }),
        signals: [sales, engineering],
      }),
      rules,
      asOf,
    );
    expect(ruleOf(derivation, "function_shrinking", "engineering")?.state).toBe(
      "false",
    );
    expect(ruleOf(derivation, "function_shrinking", "sales")).toMatchObject({
      dedupeKey: "function_shrinking:sales:2026-10-01",
      state: "true",
      strength: "high",
    });
    expect(derivation.liveSignalIds).toEqual([sales.id]);
  });

  it("keeps a team signal through unknown data for the grace days, then ends it as stale", () => {
    const within = deriveMarketCompanySignals(
      company({
        signals: [openTeamSignal("sales", { lastConfirmedOn: "2026-11-06" })],
      }),
      rules,
      asOf,
    );
    expect(
      ruleOf(within.derivation, "function_shrinking", "sales")?.state,
    ).toBe("unknown");
    expect(within.derivation.liveSignalIds).toHaveLength(1);
    expect(within.unknownReasons).not.toHaveProperty("function_shrinking");

    const past = deriveMarketCompanySignals(
      company({
        signals: [openTeamSignal("sales", { lastConfirmedOn: "2026-11-05" })],
      }),
      rules,
      asOf,
    );
    expect(ruleOf(past.derivation, "function_shrinking", "sales")?.state).toBe(
      "stale",
    );
    expect(past.derivation.liveSignalIds).toEqual([]);
  });

  it("counts a team signal as live but not in the score", () => {
    const sales = openTeamSignal("sales");
    const layoffs: MarketSignalRecord = {
      dedupeKey: "news:layoffs",
      endedOn: null,
      functionKey: null,
      id: "00000000-0000-4000-8000-0000000000c9",
      isLive: true,
      kind: "layoffs",
      lastConfirmedOn: null,
      occurredOn: "2026-11-01",
      origin: "news_research",
      strength: "medium",
    };
    const { derivation } = deriveMarketCompanySignals(
      company({
        enrichment: teamFacts({ operations: [200, 200], sales: [40, 28] }),
        signals: [sales, layoffs],
      }),
      rules,
      asOf,
    );
    expect(derivation.liveSignalIds).toEqual([sales.id, layoffs.id].sort());
    expect(derivation.score).toBe(20);
  });

  it("scores a company whose only live signal names a team as zero", () => {
    const { derivation } = deriveMarketCompanySignals(
      company({
        enrichment: teamFacts({ operations: [200, 200], sales: [40, 28] }),
        signals: [openTeamSignal("sales")],
      }),
      rules,
      asOf,
    );
    expect(derivation.liveSignalIds).toHaveLength(1);
    expect(derivation.score).toBe(0);
  });

  it("ends every open signal of a dormant company, team signals included", () => {
    const { derivation } = deriveMarketCompanySignals(
      company({
        enrichment: bothShrinking,
        signals: [openTeamSignal("sales"), openTeamSignal("engineering")],
        trackingStatus: "dormant",
      }),
      rules,
      asOf,
    );
    expect(derivation.liveSignalIds).toEqual([]);
    expect(derivation.rules).toEqual([]);
  });

  it("restates the strength of an open team signal and keeps its day", () => {
    const sales = openTeamSignal("sales", { strength: "high" });
    const { derivation } = deriveMarketCompanySignals(
      company({
        enrichment: teamFacts({ operations: [200, 200], sales: [40, 33] }),
        signals: [sales],
      }),
      rules,
      asOf,
    );
    expect(ruleOf(derivation, "function_shrinking", "sales")).toMatchObject({
      dedupeKey: "function_shrinking:sales:2026-10-01",
      strength: "medium",
    });
    expect(derivation.liveSignalIds).toEqual([sales.id]);
  });
});

describe("company-wide enrichment signals in one company's evaluation", () => {
  const funding = (announcedOn: string): MarketCompanyEnrichmentFacts => ({
    ...emptyMarketCompanyEnrichmentFacts,
    fundingRounds: [{ amountUsd: 5, announcedOn, roundType: "seed" }],
    fundingStoredOn: "2026-11-01",
  });
  const openRaise = (occurredOn: string): MarketSignalRecord => ({
    dedupeKey: `recent_raise:${occurredOn}`,
    endedOn: null,
    functionKey: null,
    id: "00000000-0000-4000-8000-0000000000e1",
    isLive: true,
    kind: "recent_raise",
    lastConfirmedOn: dayBefore,
    occurredOn,
    origin: "data_rule",
    strength: "medium",
  });

  it("raises a recent raise on the round's day and adds its weight", () => {
    const { derivation } = deriveMarketCompanySignals(
      company({ enrichment: funding("2026-10-01") }),
      rules,
      asOf,
    );
    expect(ruleOf(derivation, "recent_raise")).toMatchObject({
      dedupeKey: "recent_raise:2026-10-01",
      live: true,
      occurredOn: "2026-10-01",
    });
    expect(derivation.score).toBe(20);
  });

  it("ends a recent raise once the round is six whole months old", () => {
    const open = openRaise("2026-05-21");
    const before = deriveMarketCompanySignals(
      company({ enrichment: funding("2026-05-21"), signals: [open] }),
      rules,
      asOf,
    );
    expect(before.derivation.liveSignalIds).toEqual([open.id]);
    expect(before.derivation.score).toBe(20);
    const after = deriveMarketCompanySignals(
      company({ enrichment: funding("2026-05-21"), signals: [open] }),
      rules,
      "2026-11-21",
    );
    expect(ruleOf(after.derivation, "recent_raise")?.state).toBe("false");
    expect(after.derivation.liveSignalIds).toEqual([]);
    expect(after.derivation.score).toBe(0);
  });

  it("replaces an open raise with a new round's signal", () => {
    const open = openRaise("2026-06-01");
    const { derivation } = deriveMarketCompanySignals(
      company({ enrichment: funding("2026-10-15"), signals: [open] }),
      rules,
      asOf,
    );
    expect(ruleOf(derivation, "recent_raise")).toMatchObject({
      dedupeKey: "recent_raise:2026-10-15",
      state: "true",
    });
    expect(derivation.liveSignalIds).toEqual([]);
    expect(derivation.score).toBe(20);
  });

  it("raises a hiring slowdown with its policy strength", () => {
    const months = [
      "2026-04-01",
      "2026-05-01",
      "2026-06-01",
      "2026-07-01",
      "2026-08-01",
      "2026-09-01",
    ];
    const { derivation } = deriveMarketCompanySignals(
      company({
        enrichment: {
          ...emptyMarketCompanyEnrichmentFacts,
          openJobs: [
            ...months.map((periodMonth) => ({
              observedOn: periodMonth,
              openJobs: 20,
              periodMonth,
            })),
            {
              observedOn: "2026-10-31",
              openJobs: 10,
              periodMonth: "2026-10-01",
            },
          ],
          openJobsStoredOn: "2026-11-01",
        },
      }),
      rules,
      asOf,
    );
    expect(ruleOf(derivation, "hiring_slowdown")).toMatchObject({
      live: true,
      state: "true",
      strength: "low",
    });
    expect(derivation.score).toBe(10);
  });
});
