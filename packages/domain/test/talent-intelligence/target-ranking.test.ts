import { describe, expect, it } from "vitest";

import {
  companyAsOfSettingsFromPolicy,
  companyAsOfStages,
  companyEarlyJoiner,
  compareRoleTargetEntries,
  rankRoleTargets,
  roleTargetAutoRequestReasons,
  roleTargetCompanyNameKey,
  roleTargetEarlyJoinCutoff,
  roleTargetExclusionCountKeys,
  roleTargetInputsFingerprint,
  roleTargetParts,
  roleTargetPartsOf,
  roleTargetRequestReasons,
  roleTargetSearchHints,
  roleTargetSettingsFromPolicy,
  roleTargetStageDays,
  roleTargetStageOf,
  roleTargetThinReasonOf,
  talentIntelligencePolicyDefaults,
  type CompanyAsOfSettings,
  type MarketCompanyAsOfHistory,
  type MarketOpennessForFunction,
  type RoleTargetCandidate,
  type RoleTargetRankingInputs,
  type RoleTargetStudyInput,
} from "../../src/index.js";

const asOfSettings: CompanyAsOfSettings = companyAsOfSettingsFromPolicy(
  talentIntelligencePolicyDefaults,
);
const settings = roleTargetSettingsFromPolicy(talentIntelligencePolicyDefaults);
const today = "2026-11-30";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function history(
  n: number,
  overrides: Partial<MarketCompanyAsOfHistory> = {},
): MarketCompanyAsOfHistory {
  return {
    fundingStoredOn: "2026-11-01",
    functionMonths: [],
    headcountPoints: [],
    listedOn: null,
    marketCompanyId: id(n),
    rounds: [],
    trackingStatus: "tracked",
    ...overrides,
  };
}

function candidate(
  n: number,
  overrides: Partial<RoleTargetCandidate> = {},
): RoleTargetCandidate {
  return {
    companyName: `Company ${n}`,
    exclusion: null,
    feeder: null,
    marketCompanyId: id(n),
    namedOrdinal: null,
    sources: ["named"],
    ...overrides,
  };
}

function feederOf(
  rank: number,
  overrides: Partial<NonNullable<RoleTargetCandidate["feeder"]>> = {},
): NonNullable<RoleTargetCandidate["feeder"]> {
  return {
    earlyJoinerCount: 2,
    earlyJoinerKnownCount: 4,
    peopleCount: 12,
    providerCompanyId: String(1000 + rank),
    rank,
    shareBp: 2000,
    ...overrides,
  };
}

function openness(
  n: number,
  score: number,
  reasonCount = 1,
): MarketOpennessForFunction {
  return {
    companyScore: score,
    functionKey: "sales",
    marketCompanyId: id(n),
    reasons: Array.from({ length: reasonCount }, (_, index) => ({
      fadesOn: null,
      figures: { from: 84, months: 6, to: 69 },
      functionKey: "sales" as const,
      kind: "function_shrinking" as const,
      occurredOn: "2026-10-01",
      origin: "data_rule" as const,
      scope: "team" as const,
      sentence: {
        template: "team_fell" as const,
        values: { from: 84, functionKey: "sales", months: 6, to: 69 + index },
      },
      signalId: `signal-${n}-${index}`,
      source: null,
      strength: "medium" as const,
      weight: 20,
    })),
    score,
    scoredOn: "2026-11-29",
    state: "current",
  };
}

const study: RoleTargetStudyInput = {
  currentForBrief: true,
  maxVisibleShareBp: 4000,
  medianRoleTenureMonths: 30,
  quality: "usable",
  roleTenureSampleSize: 24,
  sampleSize: 60,
  studyId: id(900),
  titles: [
    {
      normalizedTitle: "account executive",
      peopleCount: 20,
      title: "Account Executive",
    },
    { normalizedTitle: null, peopleCount: 5, title: "Sales Lead" },
  ],
};

function inputs(
  overrides: Partial<RoleTargetRankingInputs> = {},
): RoleTargetRankingInputs {
  return {
    asOfSettings,
    brief: {
      clientStage: {
        fundingTotalUsd: null,
        growthBasisPoints: 3000,
        headcount: 200,
        latestRound: "series_b",
        latestRoundOn: "2025-01-01",
        source: "provider",
      },
      fingerprint: "a".repeat(64),
      functionKey: "sales",
    },
    candidates: [],
    counts: {
      industryTruncated: 0,
      nameOnlyFeeders: 0,
      namedOverflow: 0,
      unresolvedNamed: 0,
      untrackedFeeders: 0,
    },
    histories: new Map(),
    openness: new Map(),
    outcomes: null,
    settings,
    study: null,
    today,
    untrackedFeederProviderIds: [],
    ...overrides,
  };
}

/** A company smaller than the client (200 people growing 30%). */
const smallHistory = (n: number) =>
  history(n, {
    headcountPoints: [
      { headcount: 100, observedOn: "2026-11-20", provider: "crust" },
      { headcount: 90, observedOn: "2025-11-20", provider: "crust" },
    ],
  });

describe("role target settings", () => {
  it("reads the eleven policy settings and refuses a missing or non-integer one", () => {
    expect(settings).toEqual({
      earlyJoinerWeight: 500,
      hintFeederCount: 10,
      industryCandidateLimit: 100,
      listLimit: 50,
      movePlaces: 5,
      namedWeight: 3000,
      opennessChangePoints: 10,
      opennessFullPoints: 60,
      opennessWeight: 2000,
      outcomesWeight: 1500,
      studyShareWeight: 3000,
    });
    const rest: Record<string, unknown> = {
      ...talentIntelligencePolicyDefaults,
    };
    delete rest.role_target_move_places;
    expect(() => roleTargetSettingsFromPolicy(rest)).toThrow(RangeError);
    expect(() =>
      roleTargetSettingsFromPolicy({
        ...talentIntelligencePolicyDefaults,
        role_target_named_weight: 1.5,
      }),
    ).toThrow(RangeError);
  });

  it("lists the request reasons with the Member's last and the job reasons without it", () => {
    expect(roleTargetRequestReasons).toEqual([
      ...roleTargetAutoRequestReasons,
      "member",
    ]);
  });
});

describe("the parts of a company", () => {
  const full = inputs({
    openness: new Map([[id(1), openness(1, 45)]]),
    outcomes: {
      byCompany: new Map([
        [id(1), { cplApproved: 4, rateBasisPoints: 4444, reviewed: 9 }],
      ]),
      kindBasis: "role_kind",
      scope: "pooled",
    },
    study,
  });
  const feeder = candidate(1, {
    feeder: feederOf(1, { shareBp: 2000 }),
    namedOrdinal: 2,
    sources: ["named", "feeder"],
  });

  it("scores every part from its basis points and the policy weights", () => {
    const made = roleTargetPartsOf(feeder, full);
    expect(made.unavailable).toEqual([]);
    expect(made.parts.named).toEqual({
      figures: { ordinal: 2 },
      points: 3000,
      value: 10_000,
    });
    // 2000 of the top feeder's 4000 is half the part.
    expect(made.parts.study_share).toEqual({
      figures: { people: 12, sampleSize: 60, shareBp: 2000, topShareBp: 4000 },
      points: 1500,
      value: 5000,
    });
    // 45 of 60 points is 7500 basis points.
    expect(made.parts.openness).toEqual({
      figures: { full: 60, score: 45 },
      points: 1500,
      value: 7500,
    });
    expect(made.parts.outcomes).toEqual({
      figures: { approved: 4, rateBasisPoints: 4444, reviewed: 9 },
      points: 666,
      value: 4444,
    });
    expect(made.parts.early_joiners).toEqual({
      figures: { early: 2, known: 4 },
      points: 250,
      value: 5000,
    });
    const ranking = rankRoleTargets({
      ...full,
      candidates: [feeder],
      histories: new Map([[id(1), smallHistory(1)]]),
    });
    expect(ranking.entries[0]?.score).toBe(3000 + 1500 + 1500 + 666 + 250);
    expect(ranking.entries[0]?.parts.outcomes?.points).toBe(666);
  });

  it("lists each missing part as unavailable and adds nothing for it", () => {
    const noStudy = roleTargetPartsOf(feeder, { ...full, study: null });
    expect(noStudy.unavailable).toEqual(["study_share", "early_joiners"]);
    expect(noStudy.parts.study_share).toBeUndefined();

    const noOpenness = roleTargetPartsOf(feeder, {
      ...full,
      openness: new Map(),
    });
    expect(noOpenness.unavailable).toEqual(["openness"]);
    for (const state of ["stale", "unscored", "untracked"] as const) {
      const other = roleTargetPartsOf(feeder, {
        ...full,
        openness: new Map([
          [
            id(1),
            state === "stale"
              ? { marketCompanyId: id(1), scoredOn: "2026-01-01", state }
              : { marketCompanyId: id(1), state },
          ],
        ]),
      });
      expect(other.unavailable).toEqual(["openness"]);
    }

    expect(
      roleTargetPartsOf(feeder, { ...full, outcomes: null }).unavailable,
    ).toEqual(["outcomes"]);
    // A rate below the stats' minimum sample is missing, not zero.
    expect(
      roleTargetPartsOf(feeder, {
        ...full,
        outcomes: {
          byCompany: new Map([
            [id(1), { cplApproved: 1, rateBasisPoints: null, reviewed: 3 }],
          ]),
          kindBasis: "role_only",
          scope: "this_client",
        },
      }).unavailable,
    ).toEqual(["outcomes"]);

    const fewKnown = roleTargetPartsOf(
      candidate(1, {
        feeder: feederOf(1, { earlyJoinerKnownCount: 2 }),
        sources: ["feeder"],
      }),
      full,
    );
    expect(fewKnown.unavailable).toEqual(["early_joiners"]);
    expect(fewKnown.parts.early_joiners).toBeUndefined();
  });

  it("keeps a part that is present with value zero present", () => {
    const made = roleTargetPartsOf(candidate(2, { sources: ["industry"] }), {
      ...full,
      openness: new Map([[id(2), openness(2, 0, 0)]]),
    });
    expect(made.parts.named).toMatchObject({ points: 0, value: 0 });
    expect(made.parts.study_share).toMatchObject({ points: 0, value: 0 });
    expect(made.parts.openness).toMatchObject({ points: 0, value: 0 });
    expect(made.unavailable).toEqual(["outcomes", "early_joiners"]);
    expect(made.reasons).toEqual([]);
  });

  it("keeps a part whose weight is zero present and worth nothing", () => {
    const zeroed = { ...settings, studyShareWeight: 0 };
    const made = roleTargetPartsOf(feeder, { ...full, settings: zeroed });
    expect(made.parts.study_share).toMatchObject({ points: 0, value: 5000 });
    expect(made.unavailable).toEqual([]);
  });

  it("counts openness in full at the policy's point and no more", () => {
    const at = (score: number) =>
      roleTargetPartsOf(candidate(1), {
        ...full,
        openness: new Map([[id(1), openness(1, score)]]),
      }).parts.openness;
    expect(at(60)?.value).toBe(10_000);
    expect(at(10_000)?.value).toBe(10_000);
    expect(at(10_000)?.points).toBe(2000);
    expect(at(1)?.value).toBe(166);
    expect(
      roleTargetPartsOf(candidate(1), {
        ...full,
        openness: new Map([[id(1), openness(1, 20)]]),
        settings: { ...settings, opennessFullPoints: 40 },
      }).parts.openness?.value,
    ).toBe(5000);
  });

  it("scores a share against the top visible feeder's and never above the whole part", () => {
    const share = (shareBp: number, top: number) =>
      roleTargetPartsOf(
        candidate(1, { feeder: feederOf(1, { shareBp }), sources: ["feeder"] }),
        {
          ...full,
          study: { ...study, maxVisibleShareBp: top },
        },
      ).parts.study_share;
    expect(share(4000, 4000)?.value).toBe(10_000);
    expect(share(1000, 3000)?.value).toBe(3333);
    expect(share(5000, 4000)?.value).toBe(10_000);
    expect(share(0, 0)?.value).toBe(0);
  });

  it("gives only a feeder an early-joiner part, and no reason without an early joiner", () => {
    expect(
      roleTargetPartsOf(candidate(3, { sources: ["industry"] }), full)
        .unavailable,
    ).toContain("early_joiners");
    const none = roleTargetPartsOf(
      candidate(1, {
        feeder: feederOf(1, { earlyJoinerCount: 0 }),
        sources: ["feeder"],
      }),
      full,
    );
    expect(none.parts.early_joiners).toMatchObject({ points: 0, value: 0 });
    expect(none.reasons.map((reason) => reason.template)).not.toContain(
      "early_joiners",
    );
  });
});

describe("reasons", () => {
  it("states every template with its stored figures", () => {
    const made = roleTargetPartsOf(
      candidate(1, {
        feeder: feederOf(1, {
          earlyJoinerCount: 3,
          earlyJoinerKnownCount: 5,
          peopleCount: 12,
        }),
        namedOrdinal: 1,
        sources: ["named", "feeder", "industry"],
      }),
      inputs({
        openness: new Map([[id(1), openness(1, 30, 3)]]),
        outcomes: {
          byCompany: new Map([
            [id(1), { cplApproved: 4, rateBasisPoints: 4444, reviewed: 9 }],
          ]),
          kindBasis: "role_kind",
          scope: "pooled",
        },
        study,
      }),
    );
    expect(made.reasons).toEqual([
      { part: "named", template: "named_in_brief", values: {} },
      {
        part: "study_share",
        template: "study_share",
        values: { people: 12, sampleSize: 60 },
      },
      {
        part: "early_joiners",
        template: "early_joiners",
        values: { early: 3, known: 5 },
      },
      {
        part: "openness",
        template: "openness_signal",
        values: {
          functionKey: "sales",
          kind: "function_shrinking",
          scope: "team",
          sentence: {
            template: "team_fell",
            values: { from: 84, functionKey: "sales", months: 6, to: 69 },
          },
          strength: "medium",
        },
      },
      {
        part: "openness",
        template: "openness_signal",
        values: {
          functionKey: "sales",
          kind: "function_shrinking",
          scope: "team",
          sentence: {
            template: "team_fell",
            values: { from: 84, functionKey: "sales", months: 6, to: 70 },
          },
          strength: "medium",
        },
      },
      {
        part: "outcomes",
        template: "outcomes_approved",
        values: { approved: 4, reviewed: 9 },
      },
    ]);
  });

  it("passes a missing sentence through and never gives a reason for an approval of none", () => {
    const base = openness(1, 30, 1);
    const bare: MarketOpennessForFunction =
      base.state === "current"
        ? { ...base, reasons: [{ ...base.reasons[0]!, sentence: null }] }
        : base;
    const made = roleTargetPartsOf(
      candidate(1, { sources: ["industry"] }),
      inputs({
        openness: new Map([[id(1), bare]]),
        outcomes: {
          byCompany: new Map([
            [id(1), { cplApproved: 0, rateBasisPoints: 0, reviewed: 12 }],
          ]),
          kindBasis: "role_kind",
          scope: "pooled",
        },
      }),
    );
    expect(made.reasons).toHaveLength(1);
    expect(made.reasons[0]?.values.sentence).toBeNull();
    expect(made.parts.outcomes).toMatchObject({ points: 0, value: 0 });
  });
});

describe("who is ranked", () => {
  const base = (candidates: RoleTargetCandidate[]) =>
    inputs({
      candidates,
      histories: new Map(
        candidates.map((entry, index) => [
          entry.marketCompanyId,
          smallHistory(index + 1),
        ]),
      ),
    });

  it("leaves out the client and a covered company and counts each", () => {
    const ranking = rankRoleTargets(
      base([
        candidate(1, { namedOrdinal: 1 }),
        candidate(2, { exclusion: "client", namedOrdinal: 2 }),
        candidate(3, { exclusion: "role_exclusion", namedOrdinal: 3 }),
      ]),
    );
    expect(ranking.entries.map((entry) => entry.marketCompanyId)).toEqual([
      id(1),
    ]);
    expect(ranking.exclusions.client).toBe(1);
    expect(ranking.exclusions.roleExclusion).toBe(1);
    expect(ranking.exclusions.aboveClient).toBe(0);
  });

  it("leaves out every verdict of the stage rule that calls a company stronger", () => {
    const larger = (
      n: number,
      growth: boolean,
      extra: Partial<MarketCompanyAsOfHistory> = {},
    ) =>
      history(n, {
        headcountPoints: growth
          ? [
              { headcount: 400, observedOn: "2026-11-20", provider: "crust" },
              { headcount: 200, observedOn: "2025-11-20", provider: "crust" },
            ]
          : [{ headcount: 400, observedOn: "2026-11-20", provider: "crust" }],
        ...extra,
      });
    const ranking = rankRoleTargets(
      inputs({
        candidates: [
          candidate(1, { namedOrdinal: 1 }),
          candidate(2, { namedOrdinal: 2 }),
          candidate(3, { namedOrdinal: 3 }),
          candidate(4, { namedOrdinal: 4 }),
          candidate(5, { namedOrdinal: 5 }),
        ],
        histories: new Map([
          [id(1), smallHistory(1)],
          // Larger and growing 100% against the client's 30%: above_client.
          [id(2), larger(2, true)],
          // Larger with no growth to read: above_client_growth_unknown.
          [id(3), larger(3, false)],
          // Larger and growing slower than the client: below.
          [
            id(4),
            history(4, {
              headcountPoints: [
                { headcount: 400, observedOn: "2026-11-20", provider: "crust" },
                { headcount: 390, observedOn: "2025-11-20", provider: "crust" },
              ],
            }),
          ],
          // No headcount, a later round than the client's: above_client_by_funding.
          [
            id(5),
            history(5, {
              rounds: [
                {
                  amountUsd: 1,
                  announcedOn: "2026-01-01",
                  roundType: "series_d",
                },
              ],
            }),
          ],
        ]),
      }),
    );
    expect(ranking.entries.map((entry) => entry.marketCompanyId)).toEqual([
      id(1),
      id(4),
    ]);
    expect(ranking.exclusions.aboveClient).toBe(3);
    expect(ranking.stageChecked).toBe(true);
    expect(ranking.entries.map((entry) => entry.stageVerdict)).toEqual([
      "below",
      "below",
    ]);
  });

  it("keeps a company whose stage cannot be told and stores that verdict", () => {
    const ranking = rankRoleTargets(
      inputs({
        candidates: [candidate(1, { namedOrdinal: 1 })],
        histories: new Map([[id(1), history(1)]]),
      }),
    );
    expect(ranking.entries[0]?.stageVerdict).toBe("stage_unknown");
  });

  it("makes no stage check when the client's stage is unknown", () => {
    const huge = history(1, {
      headcountPoints: [
        { headcount: 90_000, observedOn: "2026-11-20", provider: "crust" },
      ],
    });
    const ranking = rankRoleTargets(
      inputs({
        brief: { ...inputs().brief, clientStage: null },
        candidates: [candidate(1, { namedOrdinal: 1 })],
        histories: new Map([[id(1), huge]]),
      }),
    );
    expect(ranking.stageChecked).toBe(false);
    expect(ranking.entries[0]?.stageVerdict).toBeNull();
    const empty = rankRoleTargets(
      inputs({
        brief: {
          ...inputs().brief,
          clientStage: {
            fundingTotalUsd: null,
            growthBasisPoints: 100,
            headcount: null,
            latestRound: null,
            latestRoundOn: null,
            source: "member",
          },
        },
        candidates: [candidate(1, { namedOrdinal: 1 })],
      }),
    );
    expect(empty.stageChecked).toBe(false);
    expect(empty.exclusions.aboveClient).toBe(0);
  });

  it("reads a target's stage from its history, its growth as the ratio less 10000", () => {
    const stage = roleTargetStageOf(
      history(1, {
        headcountPoints: [
          { headcount: 150, observedOn: "2026-11-25", provider: "crust" },
          { headcount: 100, observedOn: "2025-11-25", provider: "crust" },
        ],
        rounds: [
          {
            amountUsd: 5_000_000,
            announcedOn: "2024-01-01",
            roundType: "series_a",
          },
          {
            amountUsd: 1_000_000,
            announcedOn: "2025-01-01",
            roundType: "series_b",
          },
        ],
      }),
      today,
      asOfSettings,
    );
    expect(stage).toEqual({
      fundingTotalUsd: 6_000_000,
      growthBasisPoints: 5000,
      headcount: 150,
      latestRound: "series_b",
    });
    expect(roleTargetStageOf(undefined, today, asOfSettings)).toEqual({
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: null,
      latestRound: null,
    });
    expect(roleTargetStageDays("2028-02-29").twelveMonthsAgo).toBe(
      "2027-02-28",
    );
  });

  it("counts a company of two sources once with both, and drops a feeder of a study that is not used from the list", () => {
    const both = candidate(1, {
      feeder: feederOf(1),
      namedOrdinal: 1,
      sources: ["named", "feeder"],
    });
    const used = rankRoleTargets({ ...base([both]), study });
    expect(used.entries).toHaveLength(1);
    expect(used.entries[0]?.sources).toEqual(["named", "feeder"]);
    const thin = rankRoleTargets({
      ...base([both]),
      study: { ...study, quality: "thin" },
    });
    expect(thin.entries[0]?.sources).toEqual(["named"]);
    expect(thin.entries[0]?.parts.study_share).toBeUndefined();
    const onlyFeeder = candidate(2, {
      feeder: feederOf(2),
      sources: ["feeder"],
    });
    const unused = rankRoleTargets({
      ...base([both, onlyFeeder]),
      study: { ...study, quality: "thin" },
    });
    expect(unused.entries.map((entry) => entry.marketCompanyId)).toEqual([
      id(1),
    ]);
    expect(unused.exclusions.withoutReason).toBe(0);
  });

  it("drops an industry company with no reason and counts it", () => {
    const ranking = rankRoleTargets({
      ...inputs({
        candidates: [
          candidate(1, { sources: ["industry"] }),
          candidate(2, { sources: ["industry"] }),
        ],
        histories: new Map([
          [id(1), smallHistory(1)],
          [id(2), smallHistory(2)],
        ]),
        openness: new Map([
          [id(1), openness(1, 0, 0)],
          [id(2), openness(2, 20)],
        ]),
      }),
    });
    expect(ranking.entries.map((entry) => entry.marketCompanyId)).toEqual([
      id(2),
    ]);
    expect(ranking.exclusions.withoutReason).toBe(1);
  });

  it("carries the counts of what never became a candidate", () => {
    const ranking = rankRoleTargets(
      inputs({
        counts: {
          industryTruncated: 1,
          nameOnlyFeeders: 2,
          namedOverflow: 3,
          unresolvedNamed: 4,
          untrackedFeeders: 5,
        },
      }),
    );
    expect(Object.keys(ranking.exclusions)).toEqual(
      expect.arrayContaining([...roleTargetExclusionCountKeys]),
    );
    expect(ranking.exclusions).toMatchObject({
      industryTruncated: 1,
      nameOnlyFeeders: 2,
      namedOverflow: 3,
      unresolvedNamed: 4,
      untrackedFeeders: 5,
    });
    expect(ranking.entries).toEqual([]);
    expect(ranking.unavailableParts).toEqual([...roleTargetParts]);
  });
});

describe("thin inputs", () => {
  const one = [candidate(1, { namedOrdinal: 1 })];
  const reasonOf = (study: RoleTargetStudyInput | null) =>
    rankRoleTargets(inputs({ candidates: one, study }));
  it("says why the study was not used and leaves its parts unavailable everywhere", () => {
    for (const [input, reason] of [
      [null, "no_study"],
      [{ ...study, quality: "thin" as const }, "thin_study"],
      [{ ...study, currentForBrief: false }, "study_outdated"],
    ] as const) {
      const ranking = reasonOf(input);
      expect(ranking.thinInputs).toBe(true);
      expect(ranking.thinReason).toBe(reason);
      expect(roleTargetThinReasonOf(input)).toBe(reason);
      expect(ranking.studyUsed).toBe(false);
      expect(ranking.unavailableParts).toEqual(
        expect.arrayContaining(["study_share", "early_joiners"]),
      );
      expect(ranking.entries[0]?.unavailableParts).toEqual(
        expect.arrayContaining(["study_share", "early_joiners"]),
      );
    }
    const usable = reasonOf(study);
    expect(usable.thinInputs).toBe(false);
    expect(usable.thinReason).toBeNull();
    expect(usable.studyUsed).toBe(true);
  });
});

describe("order and limit", () => {
  it("breaks ties by name key then id, folding case, accents' code points and spaces", () => {
    const names = ["bravo", "Alpha", "ÉCOLE", "école", "alpha"];
    const ranking = rankRoleTargets(
      inputs({
        candidates: names.map((name, index) =>
          candidate(index + 1, { companyName: name, namedOrdinal: index + 1 }),
        ),
        histories: new Map(
          names.map((_, index) => [id(index + 1), smallHistory(index + 1)]),
        ),
      }),
    );
    expect(ranking.entries.map((entry) => entry.marketCompanyId)).toEqual([
      id(2),
      id(5),
      id(1),
      id(3),
      id(4),
    ]);
    expect(roleTargetCompanyNameKey("  Ac me   Inc ")).toBe("ac me inc");
    expect(roleTargetCompanyNameKey("ＡＢＣ")).toBe("abc");
  });

  it("orders higher scores first and by code point, not code unit", () => {
    expect(
      compareRoleTargetEntries(
        { companyNameKey: "\u{1F600}", marketCompanyId: id(1), score: 5 },
        { companyNameKey: "Ａ", marketCompanyId: id(2), score: 5 },
      ),
    ).toBe(1);
    expect(
      compareRoleTargetEntries(
        { companyNameKey: "a", marketCompanyId: id(1), score: 4 },
        { companyNameKey: "a", marketCompanyId: id(2), score: 5 },
      ),
    ).toBeGreaterThan(0);
    expect(
      compareRoleTargetEntries(
        { companyNameKey: "a", marketCompanyId: id(2), score: 5 },
        { companyNameKey: "a", marketCompanyId: id(1), score: 5 },
      ),
    ).toBeGreaterThan(0);
  });

  it("cuts the list at the policy limit with contiguous ranks and counts the rest", () => {
    const many = Array.from({ length: 51 }, (_, index) =>
      candidate(index + 1, {
        companyName: `Name ${String(index).padStart(2, "0")}`,
        namedOrdinal: index + 1,
      }),
    );
    const ranking = rankRoleTargets(
      inputs({
        candidates: many,
        histories: new Map(
          many.map((entry, index) => [
            entry.marketCompanyId,
            smallHistory(index + 1),
          ]),
        ),
      }),
    );
    expect(ranking.entries).toHaveLength(50);
    expect(ranking.entries.map((entry) => entry.rank)).toEqual(
      Array.from({ length: 50 }, (_, index) => index + 1),
    );
    expect(ranking.exclusions.overLimit).toBe(1);
    expect(ranking.entries.at(-1)?.companyName).toBe("Name 49");
    const small = rankRoleTargets(
      inputs({
        candidates: many,
        histories: new Map(
          many.map((entry, index) => [
            entry.marketCompanyId,
            smallHistory(index + 1),
          ]),
        ),
        settings: { ...settings, listLimit: 5 },
      }),
    );
    expect(small.entries).toHaveLength(5);
    expect(small.exclusions.overLimit).toBe(46);
  });
});

describe("the inputs fingerprint", () => {
  const make = () =>
    inputs({
      candidates: [
        candidate(1, {
          feeder: feederOf(1),
          namedOrdinal: 1,
          sources: ["named", "feeder"],
        }),
      ],
      histories: new Map([[id(1), smallHistory(1)]]),
      openness: new Map([[id(1), openness(1, 30)]]),
      study,
    });

  it("is the same for the same inputs and ranks the same", async () => {
    const first = await roleTargetInputsFingerprint(make());
    expect(first).toMatch(/^[0-9a-f]{64}$/u);
    expect(await roleTargetInputsFingerprint(make())).toBe(first);
    expect(rankRoleTargets(make())).toEqual(rankRoleTargets(make()));
  });

  it("changes with any one input", async () => {
    const base = make();
    const first = await roleTargetInputsFingerprint(base);
    const variants: RoleTargetRankingInputs[] = [
      { ...base, openness: new Map([[id(1), openness(1, 31)]]) },
      { ...base, settings: { ...settings, opennessWeight: 2001 } },
      { ...base, brief: { ...base.brief, fingerprint: "b".repeat(64) } },
      { ...base, study: { ...study, sampleSize: 61 } },
      { ...base, study: null },
      { ...base, counts: { ...base.counts, unresolvedNamed: 1 } },
      { ...base, untrackedFeederProviderIds: ["77"] },
      {
        ...base,
        outcomes: {
          byCompany: new Map(),
          kindBasis: "role_only",
          scope: "this_client",
        },
      },
      {
        ...base,
        candidates: [
          candidate(1, {
            companyName: "Renamed",
            feeder: feederOf(1),
            namedOrdinal: 1,
            sources: ["named", "feeder"],
          }),
        ],
      },
      {
        ...base,
        histories: new Map([
          [
            id(1),
            history(1, {
              rounds: [
                { amountUsd: 1, announcedOn: "2020-01-01", roundType: "seed" },
              ],
            }),
          ],
        ]),
      },
    ];
    for (const variant of variants) {
      expect(await roleTargetInputsFingerprint(variant)).not.toBe(first);
    }
  });

  it("does not depend on the order candidates arrive in or on the day alone", async () => {
    const two = inputs({
      candidates: [
        candidate(1, { namedOrdinal: 1 }),
        candidate(2, { namedOrdinal: 2 }),
      ],
      histories: new Map([
        [id(1), smallHistory(1)],
        [id(2), smallHistory(2)],
      ]),
    });
    const reversed = { ...two, candidates: [...two.candidates].reverse() };
    expect(await roleTargetInputsFingerprint(reversed)).toBe(
      await roleTargetInputsFingerprint(two),
    );
    expect(
      await roleTargetInputsFingerprint({ ...two, today: "2026-12-01" }),
    ).toBe(await roleTargetInputsFingerprint(two));
  });
});

describe("search hints", () => {
  const feeders = Array.from({ length: 12 }, (_, index) =>
    candidate(index + 1, {
      feeder: feederOf(12 - index),
      sources: ["feeder"],
    }),
  );
  const histories = new Map(
    feeders.map((entry) => [
      entry.marketCompanyId,
      history(Number(entry.marketCompanyId.slice(-3)), {
        rounds: [
          { amountUsd: 1, announcedOn: "2021-03-01", roundType: "series_a" },
          { amountUsd: 1, announcedOn: "2023-03-01", roundType: "series_c" },
        ],
      }),
    ]),
  );

  it("takes the study's titles, the top feeders in rank order and the usual time in the role", () => {
    const hints = roleTargetSearchHints(
      inputs({
        candidates: feeders,
        histories,
        study: {
          ...study,
          titles: Array.from({ length: 25 }, (_, index) => ({
            normalizedTitle: `t${index}`,
            peopleCount: 3,
            title: `Title ${index}`,
          })),
        },
      }),
      feeders,
    );
    expect(hints.titleVariants).toHaveLength(20);
    expect(hints.titleVariants[0]?.title).toBe("Title 0");
    expect(hints.feeders).toHaveLength(10);
    expect(
      hints.feeders.map((feeder) => feeder.companyName).slice(0, 2),
    ).toEqual(["Company 12", "Company 11"]);
    expect(hints.feeders[0]?.earlyJoin).toEqual({
      basis: "round",
      before: "2023-03-01",
      status: "known",
    });
    expect(hints.usualTimeInRole).toEqual({ medianMonths: 30, sampleSize: 24 });
    expect(hints.studyQuality).toBe("usable");
    expect(hints.earlyJoinRule).toEqual({
      beforeStage: "series_c",
      headcountUnder: 50,
    });
    expect(hints.schemaVersion).toBe(1);
  });

  it("tells no usual time below ten sampled tenures and no hint for an outdated study", () => {
    const thinTenure = roleTargetSearchHints(
      inputs({ study: { ...study, roleTenureSampleSize: 9 } }),
      [],
    );
    expect(thinTenure.usualTimeInRole).toBeNull();
    expect(
      roleTargetSearchHints(
        inputs({ study: { ...study, medianRoleTenureMonths: null } }),
        [],
      ).usualTimeInRole,
    ).toBeNull();
    const outdated = roleTargetSearchHints(
      inputs({
        candidates: feeders,
        histories,
        study: { ...study, currentForBrief: false },
      }),
      feeders,
    );
    expect(outdated).toMatchObject({
      feeders: [],
      studyId: null,
      studyQuality: null,
      titleVariants: [],
      usualTimeInRole: null,
    });
    expect(roleTargetSearchHints(inputs(), []).studyId).toBeNull();
  });

  it("flags a thin study's hints and leaves out excluded companies and an unknown cutoff", () => {
    const ranking = rankRoleTargets(
      inputs({
        candidates: [
          candidate(1, { feeder: feederOf(1), sources: ["feeder"] }),
          candidate(2, {
            exclusion: "role_exclusion",
            feeder: feederOf(2),
            sources: ["feeder"],
          }),
          candidate(3, { feeder: feederOf(3), sources: ["feeder"] }),
        ],
        histories: new Map([
          [id(1), smallHistory(1)],
          [id(2), smallHistory(2)],
          [
            id(3),
            history(3, { headcountPoints: smallHistory(3).headcountPoints }),
          ],
        ]),
        study: { ...study, quality: "thin" },
      }),
    );
    expect(ranking.hints.studyQuality).toBe("thin");
    expect(
      ranking.hints.feeders.map((feeder) => feeder.marketCompanyId),
    ).toEqual([id(1), id(3)]);
    expect(ranking.hints.feeders[0]?.earlyJoin).toEqual({ status: "unknown" });
    expect(ranking.entries).toEqual([]);
    expect(ranking.hints.feeders[0]).not.toHaveProperty("domain");
  });
});

describe("the early-join cutoff", () => {
  const rank = asOfSettings.earlyJoinerBeforeStageRank;
  const round = (announcedOn: string, roundType: string) => ({
    amountUsd: 1,
    announcedOn,
    roundType,
  });

  it("names the day before which joining is early by the round rule, and says which event decided it", () => {
    expect(
      roleTargetEarlyJoinCutoff(
        history(1, {
          rounds: [
            round("2020-05-01", "series_a"),
            round("2023-02-01", "series_d"),
          ],
        }),
        asOfSettings,
      ),
    ).toEqual({ basis: "round", before: "2020-05-01", status: "known" });
    // Series C is the policy's stage: the earlier of the first stage at or above it and the last at or below it.
    expect(
      roleTargetEarlyJoinCutoff(
        history(1, {
          rounds: [
            round("2020-05-01", "series_c"),
            round("2023-02-01", "series_a"),
          ],
        }),
        asOfSettings,
      ),
    ).toEqual({ basis: "round", before: "2020-05-01", status: "known" });
    expect(
      roleTargetEarlyJoinCutoff(
        history(1, {
          listedOn: "2024-01-15",
          rounds: [round("2021-02-01", "series_a")],
        }),
        asOfSettings,
      ),
    ).toEqual({ basis: "round", before: "2021-02-01", status: "known" });
    // A policy stage of public makes the listing the deciding event.
    expect(
      roleTargetEarlyJoinCutoff(
        history(1, {
          listedOn: "2024-01-15",
          rounds: [round("2021-02-01", "series_a")],
        }),
        { earlyJoinerBeforeStageRank: 11 },
      ),
    ).toEqual({ basis: "listing", before: "2024-01-15", status: "known" });
    expect(
      roleTargetEarlyJoinCutoff(
        history(1, { listedOn: "2024-01-15", rounds: [] }),
        asOfSettings,
      ),
    ).toEqual({ status: "unknown" });
    expect(
      roleTargetEarlyJoinCutoff(
        history(1, { rounds: [round("2022-01-01", "series_f")] }),
        asOfSettings,
      ),
    ).toEqual({ status: "unknown" });
    expect(
      roleTargetEarlyJoinCutoff(
        history(1, {
          rounds: [
            round("2022-01-01", "grant"),
            round("2022-02-01", "venture_round"),
          ],
        }),
        asOfSettings,
      ),
    ).toEqual({ status: "unknown" });
    expect(
      roleTargetEarlyJoinCutoff(
        history(1, { trackingStatus: "untracked" }),
        asOfSettings,
      ),
    ).toEqual({ status: "unknown" });
    expect(rank).toBe(5);
  });

  it("agrees with companyEarlyJoiner's round part for every start day over generated histories", () => {
    const stages = [
      "pre_seed",
      "seed",
      "series_a",
      "series_c",
      "series_e",
      "series_g",
    ] as const;
    const days = (from: string, to: string) => {
      const out: string[] = [];
      for (
        let time = Date.parse(`${from}T00:00:00Z`);
        time <= Date.parse(`${to}T00:00:00Z`);
        time += 86_400_000 * 23
      ) {
        out.push(new Date(time).toISOString().slice(0, 10));
      }
      return out;
    };
    const window = days("2018-12-20", "2024-12-31");
    // A small deterministic generator: every combination of up to three events around the policy's stage.
    const dates = [
      "2019-06-15",
      "2021-01-01",
      "2021-01-02",
      "2022-09-30",
      "2023-07-01",
    ];
    let checked = 0;
    const disagreements: string[] = [];
    for (const policyRank of [1, 5, 11]) {
      const ranked: CompanyAsOfSettings = {
        ...asOfSettings,
        earlyJoinerBeforeStageRank: policyRank,
      };
      for (const first of [null, ...stages]) {
        for (const second of [null, ...stages]) {
          for (const listed of [null, "2022-03-03", "2019-06-15"]) {
            for (const [firstDate, secondDate] of [
              [dates[0], dates[1]],
              [dates[1], dates[2]],
              [dates[3], dates[2]],
              [dates[2], dates[4]],
              [dates[0], dates[0]],
            ] as const) {
              const rounds = [
                ...(first === null ? [] : [round(firstDate!, first)]),
                ...(second === null ? [] : [round(secondDate!, second)]),
              ];
              const subject = history(1, { listedOn: listed, rounds });
              const cutoff = roleTargetEarlyJoinCutoff(subject, ranked);
              for (const start of window) {
                const answered = companyEarlyJoiner(
                  subject,
                  { precision: "day", value: start },
                  ranked,
                );
                if (answered.status !== "answered")
                  throw new Error("untracked");
                const yes = answered.roundPart.verdict === "yes";
                const expected =
                  cutoff.status === "known" ? start < cutoff.before : false;
                if (expected !== yes) {
                  disagreements.push(
                    `${policyRank} ${first} ${second} ${listed} ${firstDate} ${secondDate} ${start}`,
                  );
                }
                checked += 1;
              }
            }
          }
        }
      }
    }
    expect(disagreements).toEqual([]);
    expect(checked).toBeGreaterThan(10_000);
    expect(companyAsOfStages[rank - 1]).toBe("series_c");
  });
});
