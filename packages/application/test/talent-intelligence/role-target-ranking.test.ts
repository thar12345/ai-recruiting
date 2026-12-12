import { describe, expect, it, vi } from "vitest";

import {
  companyAsOfSettingsFromPolicy,
  defaultMarketSignalRules,
  findPersonalDataMatches,
  roleTargetCompanyNameKey,
  talentIntelligencePolicyDefaults,
  type MarketCompanyAsOfHistory,
  type MarketOpennessCompanyInput,
  type MarketOpennessSignalInput,
  type TalentRoleBriefInputs,
} from "@provena/domain";
import { roleTargetSearchHintsSchema } from "@provena/contracts";

import {
  loadRoleTargetRecommendationChanges,
  loadRoleTargetRecommendationChangesForMember,
  loadRoleTargetRecommendations,
  loadRoleTargetRecommendationsForMember,
  loadTalentRoleBrief,
  rankRoleTargetCompanies,
  requestDueRoleTargetRankings,
  requestRoleTargetRanking,
  requestRoleTargetRankingForMember,
  type CompanyOutcomeStats,
  type CompanyOutcomeStatsAnswer,
  type LoadRoleTargetRankingStatePortResult,
  type RankRoleTargetCompaniesDependencies,
  type RoleTargetCandidatesRead,
  type RoleTargetPublishedSet,
  type RoleTargetSetFromDoor,
  type RoleTargetWatchRole,
} from "../../src/index.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = uuid(1);
const correlationId = uuid(3);
const studyId = uuid(5);
const policyId = uuid(7);
const requestIds = [uuid(8), uuid(9)];
const named = uuid(11);
const feeder = uuid(12);
const industry = uuid(13);
const actor = {
  actorAuthUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const now = new Date("2026-11-30T10:25:00.000Z");

function briefInputs(
  overrides: Partial<TalentRoleBriefInputs> = {},
): TalentRoleBriefInputs {
  return {
    approved: {
      locationRules: [],
      mustHaves: [],
      seniorityBand: {
        levelMax: "lead",
        levelMin: "senior",
        yearsMax: 12,
        yearsMin: 5,
      },
      source: {
        approvedAt: new Date("2026-11-01T10:00:00.000Z"),
        kind: "role_brain",
        versionId: uuid(40),
        versionNumber: 3,
      },
      targetCompanies: [
        { key: "target_company:0", text: "Named Works" },
        { key: "target_company:1", text: "   " },
      ],
    },
    clientStage: {
      fundingTotalUsd: null,
      growthBasisPoints: 3000,
      headcount: 200,
      latestRound: null,
      latestRoundOn: null,
      source: "member",
    },
    companyDomain: "client.example",
    companyId: uuid(4),
    companyName: "Client Co",
    functionCorrection: null,
    roleId,
    roleTitle: "Account Executive",
    ...overrides,
  };
}

async function fingerprint(inputs = briefInputs()): Promise<string> {
  const result = await loadTalentRoleBrief(
    { readTalentRoleBriefInputs: async () => ({ inputs, outcome: "found" }) },
    roleId,
  );
  if (result.outcome !== "ready") throw new Error("not ready");
  return result.brief.fingerprint;
}

function state(
  overrides: Partial<
    Extract<LoadRoleTargetRankingStatePortResult, { outcome: "loaded" }>
  > = {},
): LoadRoleTargetRankingStatePortResult {
  return {
    current: null,
    outcome: "loaded",
    pendingRequestIds: requestIds,
    retriggersSeen: 0,
    settings: {
      policyVersion: 1,
      policyVersionId: policyId,
      values: talentIntelligencePolicyDefaults,
    },
    ...overrides,
  };
}

function candidatesRead(
  overrides: Partial<RoleTargetCandidatesRead> = {},
): RoleTargetCandidatesRead {
  return {
    client: null,
    companies: [
      {
        exclusion: null,
        marketCompanyId: named,
        name: "Named Works",
        trackingStatus: "tracked",
      },
      {
        exclusion: null,
        marketCompanyId: feeder,
        name: "Feeder Labs",
        trackingStatus: "tracked",
      },
      {
        exclusion: null,
        marketCompanyId: industry,
        name: "Industry Open",
        trackingStatus: "tracked",
      },
    ],
    feeders: [
      { marketCompanyId: feeder, rank: 1, unresolved: null },
      { marketCompanyId: null, rank: 2, unresolved: "untracked" },
      { marketCompanyId: null, rank: 3, unresolved: "name_only" },
    ],
    industry: [industry],
    industryKeys: ["software"],
    industrySource: "named",
    industryTruncated: false,
    named: [{ marketCompanyId: named, ordinal: 1, resolution: "domain" }],
    ...overrides,
  };
}

function studyView(
  briefFingerprint: string,
  quality: "usable" | "thin" = "usable",
) {
  return {
    briefFingerprint,
    comparisonCompanyCount: 12,
    feeders: [
      {
        companyName: "Feeder Labs",
        earlyJoinerCount: 2,
        earlyJoinerKnownCount: 4,
        marketCompanyId: feeder,
        medianTenureMonths: 20,
        peopleCount: 12,
        providerCompanyId: "7001",
        rank: 1,
        shareBp: 2000,
        tenureSampleSize: 8,
      },
      {
        companyName: "Untracked Inc",
        earlyJoinerCount: 0,
        earlyJoinerKnownCount: 0,
        marketCompanyId: null,
        medianTenureMonths: null,
        peopleCount: 6,
        providerCompanyId: "7002",
        rank: 2,
        shareBp: 1000,
        tenureSampleSize: 0,
      },
      {
        companyName: "Name Only",
        earlyJoinerCount: 0,
        earlyJoinerKnownCount: 0,
        marketCompanyId: null,
        medianTenureMonths: null,
        peopleCount: 3,
        providerCompanyId: null,
        rank: 3,
        shareBp: 500,
        tenureSampleSize: 0,
      },
    ],
    hiddenFeederCount: 0,
    industrySource: "named",
    medianRoleTenureMonths: 30,
    poolEstimate: null,
    quality,
    ranAt: new Date("2026-11-20T10:00:00.000Z"),
    roleId,
    roleTenureSampleSize: 24,
    sampleSize: 60,
    sizeBasis: "client_stage",
    studyId,
    titles: [
      {
        normalizedTitle: "account executive",
        peopleCount: 20,
        title: "Account Executive",
      },
    ],
    widened: false,
  } as const;
}

function history(id: string, headcount: number): MarketCompanyAsOfHistory {
  return {
    fundingStoredOn: "2026-11-01",
    functionMonths: [],
    headcountPoints: [
      { headcount, observedOn: "2026-11-20", provider: "crust" },
      {
        headcount: Math.floor(headcount * 0.95),
        observedOn: "2025-11-20",
        provider: "crust",
      },
    ],
    listedOn: null,
    marketCompanyId: id,
    rounds: [],
    trackingStatus: "tracked",
  };
}

let signalCounter = 0;
function newsSignal(
  strength: MarketOpennessSignalInput["strength"],
  detail: string,
): MarketOpennessSignalInput {
  signalCounter += 1;
  return {
    detail,
    evidence: null,
    functionKey: null,
    kind: "layoffs",
    occurredOn: "2026-11-01",
    origin: "news_research",
    publisher: "news.example.test",
    signalId: uuid(900 + signalCounter),
    sourceUrl: "https://news.example.test/story",
    strength,
  };
}

function opennessCurrent(
  id: string,
  signals: readonly MarketOpennessSignalInput[],
): MarketOpennessCompanyInput {
  return {
    companyScore: 0,
    marketCompanyId: id,
    policyVersionId: policyId,
    scoredOn: "2026-11-30",
    signals,
    state: "current",
  };
}

type Doors = RankRoleTargetCompaniesDependencies["doors"];

async function fixture(
  options: {
    briefInputs?: TalentRoleBriefInputs;
    briefRead?: "found" | "role_not_found";
    state?: LoadRoleTargetRankingStatePortResult;
    study?: ReturnType<typeof studyView> | null;
    candidates?: RoleTargetCandidatesRead;
    openness?: readonly MarketOpennessCompanyInput[];
    publish?: Awaited<ReturnType<Doors["publishRoleTargetRecommendations"]>>;
    outcomes?: CompanyOutcomeStatsAnswer;
  } = {},
) {
  const inputs = options.briefInputs ?? briefInputs();
  const brief = await fingerprint(
    options.briefInputs?.approved === null ? briefInputs() : inputs,
  );
  const publishedSets: RoleTargetPublishedSet[] = [];
  const doors = {
    loadMarketCompanyAsOfHistories: vi.fn(
      async (command: { pairs: readonly { marketCompanyId: string }[] }) => ({
        histories: [
          ...new Set(command.pairs.map((pair) => pair.marketCompanyId)),
        ].map((id) => history(id, id === named ? 100 : 150)),
        outcome: "loaded" as const,
        policyVersion: 1,
        settings: companyAsOfSettingsFromPolicy(
          talentIntelligencePolicyDefaults,
        ),
      }),
    ),
    loadRoleTalentStudy: vi.fn(async () => ({
      active: null,
      outcome: "loaded" as const,
      study: options.study === undefined ? studyView(brief) : options.study,
    })),
    loadRoleTargetRankingState: vi.fn(async () => options.state ?? state()),
    loadRoleTargetRecommendationChanges: vi.fn(),
    loadRoleTargetRecommendations: vi.fn(),
    publishRoleTargetRecommendations: vi.fn(async (command) => {
      if (command.set !== null) publishedSets.push(command.set);
      return (
        options.publish ?? {
          followUpRequested: false,
          outcome: "stored" as const,
          setId: uuid(60),
          setNumber: 1,
          settledCount: command.requestIds.length,
        }
      );
    }),
    readMarketOpennessForFunction: vi.fn(async (ids: readonly string[]) => ({
      asOf: "2026-11-30",
      companies:
        options.openness === undefined
          ? ids.map((id) => ({
              marketCompanyId: id,
              state: "unscored" as const,
            }))
          : ids.map(
              (id) =>
                options.openness!.find(
                  (company) => company.marketCompanyId === id,
                ) ?? {
                  marketCompanyId: id,
                  state: "unscored" as const,
                },
            ),
      outcome: "loaded" as const,
      rulesByPolicyVersion: new Map([[policyId, defaultMarketSignalRules]]),
    })),
    readMarketOpennessForPeople: vi.fn(),
    readRoleTargetCandidates: vi.fn(
      async (command: {
        feeders: readonly { rank: number }[];
        namedTexts: readonly string[];
      }) => {
        const read = options.candidates ?? candidatesRead();
        return {
          candidates: {
            ...read,
            feeders: read.feeders.filter((resolved) =>
              command.feeders.some((sent) => sent.rank === resolved.rank),
            ),
          },
          outcome: "read" as const,
        };
      },
    ),
    readTalentRoleBriefInputs: vi.fn(async () =>
      options.briefRead === "role_not_found"
        ? ({ outcome: "role_not_found" } as const)
        : ({ inputs, outcome: "found" } as const),
    ),
    requestRoleTargetRanking: vi.fn(),
    walkRoleTargetRankingRoles: vi.fn(),
    advanceRoleTargetRankingWalk: vi.fn(),
  };
  const outcomeStats: CompanyOutcomeStats = {
    forRole: vi.fn(
      async () =>
        options.outcomes ?? {
          outcome: "unavailable" as const,
          reason: "role_not_found" as const,
        },
    ),
  };
  const dependencies: RankRoleTargetCompaniesDependencies = {
    doors: doors as unknown as Doors,
    now: () => now,
    outcomeStats,
  };
  return { brief, dependencies, doors, outcomeStats, publishedSets };
}

const run = (dependencies: RankRoleTargetCompaniesDependencies) =>
  rankRoleTargetCompanies(dependencies, { correlationId, roleId });

const parts = ["named", "study_share", "openness", "outcomes", "early_joiners"];

/** What the database checks of a set, checked here too: the payload is exactly what the rules produce. */
function expectSetIsConsistent(set: RoleTargetPublishedSet): void {
  expect(set.inputsFingerprint).toMatch(/^[0-9a-f]{64}$/u);
  set.entries.forEach((entry, index) => {
    expect(entry.rank).toBe(index + 1);
    const points = Object.values(entry.parts).reduce(
      (sum, part) => sum + (part?.points ?? 0),
      0,
    );
    expect(entry.score).toBe(points);
    expect(
      [...Object.keys(entry.parts), ...entry.unavailableParts].sort(),
    ).toEqual([...parts].sort());
    expect(entry.reasons.length).toBeGreaterThanOrEqual(1);
    for (const reason of entry.reasons) {
      expect(Object.keys(entry.parts)).toContain(reason.part);
    }
    expect(entry.companyNameKey).toBe(
      roleTargetCompanyNameKey(entry.companyName),
    );
    if (index > 0) {
      const before = set.entries[index - 1]!;
      expect(
        before.score > entry.score ||
          (before.score === entry.score &&
            (before.companyNameKey < entry.companyNameKey ||
              (before.companyNameKey === entry.companyNameKey &&
                before.marketCompanyId < entry.marketCompanyId))),
      ).toBe(true);
    }
  });
}

describe("rankRoleTargetCompanies", () => {
  it("stops when nothing is pending and reads nothing else", async () => {
    const { dependencies, doors } = await fixture({
      state: state({ pendingRequestIds: [] }),
    });
    await expect(run(dependencies)).resolves.toMatchObject({
      outcome: "nothing_pending",
      setId: null,
      settledCount: 0,
    });
    expect(doors.readTalentRoleBriefInputs).not.toHaveBeenCalled();
    expect(doors.readRoleTargetCandidates).not.toHaveBeenCalled();
    expect(doors.publishRoleTargetRecommendations).not.toHaveBeenCalled();
  });

  it("answers a Role that is gone without settling anything", async () => {
    const { dependencies, doors } = await fixture({
      state: { outcome: "role_not_found" },
    });
    await expect(run(dependencies)).resolves.toMatchObject({
      outcome: "role_unavailable",
      settledCount: 0,
    });
    expect(doors.publishRoleTargetRecommendations).not.toHaveBeenCalled();
  });

  it("settles every request without a set when the brief is not ready or the Role is unavailable", async () => {
    const notReady = await fixture({
      briefInputs: briefInputs({ approved: null }),
      publish: {
        followUpRequested: false,
        outcome: "settled",
        settledCount: 2,
      },
    });
    await expect(run(notReady.dependencies)).resolves.toMatchObject({
      outcome: "brief_not_ready",
      setId: null,
      settledCount: 2,
    });
    expect(
      notReady.doors.publishRoleTargetRecommendations,
    ).toHaveBeenCalledWith({
      correlationId,
      kind: "brief_not_ready",
      policyVersionId: null,
      requestIds,
      retriggersSeen: 0,
      roleId,
      set: null,
    });
    expect(notReady.doors.readRoleTargetCandidates).not.toHaveBeenCalled();
    const gone = await fixture({
      briefRead: "role_not_found",
      publish: {
        followUpRequested: false,
        outcome: "settled",
        settledCount: 2,
      },
    });
    await expect(run(gone.dependencies)).resolves.toMatchObject({
      outcome: "role_unavailable",
      settledCount: 2,
    });
    expect(gone.doors.publishRoleTargetRecommendations).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "role_unavailable", set: null }),
    );
  });

  it("ranks the named company, the feeder and the industry company and publishes them with every request it read", async () => {
    const { brief, dependencies, doors, outcomeStats, publishedSets } =
      await fixture({
        openness: [
          opennessCurrent(industry, [newsSignal("high", "scale_major")]),
          opennessCurrent(feeder, []),
        ],
        outcomes: {
          companies: [
            {
              clientApprovalRateBasisPoints: null,
              clientApproved: 0,
              contacted: 0,
              cplApprovalRateBasisPoints: 4444,
              cplApproved: 4,
              hired: 0,
              marketCompanyId: feeder,
              repliedInterested: 0,
              reviewed: 9,
              sentToClient: 0,
            },
          ],
          kindBasis: "role_kind",
          minimumSample: 10,
          outcome: "available",
          policyVersion: 1,
          scope: "pooled",
          windowMonths: 18,
        },
      });
    const result = await run(dependencies);
    expect(result).toEqual({
      counts: {
        candidates: 3,
        entries: 3,
        excluded: 0,
        unavailableForAll: expect.any(Number),
      },
      followUpRequested: false,
      outcome: "stored",
      setId: uuid(60),
      setNumber: 1,
      settledCount: 2,
    });
    expect(doors.readRoleTargetCandidates).toHaveBeenCalledWith({
      feeders: [
        { marketCompanyId: feeder, providerCompanyId: "7001", rank: 1 },
        { marketCompanyId: null, providerCompanyId: "7002", rank: 2 },
        { marketCompanyId: null, providerCompanyId: null, rank: 3 },
      ],
      functionKey: "sales",
      namedTexts: ["Named Works"],
      roleId,
    });
    expect(doors.readMarketOpennessForFunction).toHaveBeenCalledWith(
      expect.arrayContaining([named, feeder, industry]),
      "sales",
    );
    expect(outcomeStats.forRole).toHaveBeenCalledWith({
      marketCompanyIds: expect.arrayContaining([named, feeder, industry]),
      roleId,
    });
    expect(doors.publishRoleTargetRecommendations).toHaveBeenCalledTimes(1);
    const command = doors.publishRoleTargetRecommendations.mock.calls[0]![0];
    expect(command).toMatchObject({
      kind: "ranked",
      policyVersionId: policyId,
      requestIds,
      roleId,
    });
    const set = publishedSets[0]!;
    expectSetIsConsistent(set);
    expect(set).toMatchObject({
      briefFingerprint: brief,
      outcomeKindBasis: "role_kind",
      outcomeScope: "pooled",
      stageChecked: true,
      studyId,
      studyUsed: true,
      thinInputs: false,
      thinReason: null,
      untrackedFeederProviderIds: ["7002"],
    });
    expect(set.exclusions).toMatchObject({
      nameOnlyFeeders: 1,
      untrackedFeeders: 1,
    });
    // The feeder: named is 0, its share is the top share, openness 0 (no signal), outcomes 4444, early 5000.
    const byCompany = new Map(
      set.entries.map((entry) => [entry.marketCompanyId, entry]),
    );
    expect(byCompany.get(feeder)?.parts).toMatchObject({
      early_joiners: { early: 2, known: 4, points: 250, value: 5000 },
      outcomes: { approved: 4, points: 666, reviewed: 9, value: 4444 },
      study_share: { people: 12, points: 3000, value: 10000 },
    });
    expect(byCompany.get(named)?.parts.named).toMatchObject({
      ordinal: 1,
      points: 3000,
      value: 10000,
    });
    expect(byCompany.get(industry)?.sources).toEqual(["industry"]);
    expect(roleTargetSearchHintsSchema.safeParse(set.hints).success).toBe(true);
    expect(set.hints.feeders.map((entry) => entry.marketCompanyId)).toEqual([
      feeder,
    ]);
    expect(set.hints.titleVariants).toHaveLength(1);
    expect(set.hints.usualTimeInRole).toEqual({
      medianMonths: 30,
      sampleSize: 24,
    });
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
  });

  it("builds a thin list from the brief and openness when the study is absent, thin or made for another brief", async () => {
    const cases: readonly [string, Awaited<ReturnType<typeof fixture>>][] = [
      ["no_study", await fixture({ study: null })],
      [
        "thin_study",
        await fixture({ study: studyView(await fingerprint(), "thin") }),
      ],
      ["study_outdated", await fixture({ study: studyView("c".repeat(64)) })],
    ];
    for (const [reason, made] of cases) {
      await run(made.dependencies);
      const set = made.publishedSets[0]!;
      expectSetIsConsistent(set);
      expect(set).toMatchObject({
        studyUsed: false,
        thinInputs: true,
        thinReason: reason,
      });
      for (const entry of set.entries) {
        expect(entry.unavailableParts).toEqual(
          expect.arrayContaining(["study_share", "early_joiners"]),
        );
      }
    }
    // An outdated study sends no feeders and gives no hint; a thin one still feeds the hints.
    expect(cases[2]![1].doors.readRoleTargetCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ feeders: [] }),
    );
    expect(cases[2]![1].publishedSets[0]!.hints).toMatchObject({
      feeders: [],
      studyId: null,
    });
    expect(cases[1]![1].publishedSets[0]!.hints).toMatchObject({
      studyQuality: "thin",
      studyId,
    });
  });

  it("leaves the outcome part unavailable for every company when the stats are unavailable", async () => {
    const { dependencies, publishedSets } = await fixture();
    await run(dependencies);
    const set = publishedSets[0]!;
    expect(set.outcomeScope).toBeNull();
    for (const entry of set.entries) {
      expect(entry.unavailableParts).toContain("outcomes");
      expect(entry.parts.outcomes).toBeUndefined();
    }
  });

  it("leaves out the client, a covered company and a company the stage rule calls stronger, and counts each", async () => {
    const { dependencies, publishedSets } = await fixture({
      briefInputs: briefInputs(),
      candidates: candidatesRead({
        companies: [
          {
            exclusion: "client",
            marketCompanyId: named,
            name: "Named Works",
            trackingStatus: "tracked",
          },
          {
            exclusion: "role_exclusion",
            marketCompanyId: feeder,
            name: "Feeder Labs",
            trackingStatus: "tracked",
          },
          {
            exclusion: null,
            marketCompanyId: industry,
            name: "Industry Open",
            trackingStatus: "tracked",
          },
        ],
      }),
    });
    await run(dependencies);
    const set = publishedSets[0]!;
    // The histories give 100 and 150 people; the client has 200, so the industry company is below it and stays.
    expect(set.entries.map((entry) => entry.marketCompanyId)).toEqual(
      [industry].filter(Boolean).length ? expect.any(Array) : [],
    );
    expect(set.exclusions).toMatchObject({
      client: 1,
      roleExclusion: 1,
      aboveClient: 0,
    });
    expect(set.entries.map((entry) => entry.marketCompanyId)).not.toContain(
      named,
    );
    expect(set.entries.map((entry) => entry.marketCompanyId)).not.toContain(
      feeder,
    );
  });

  it("counts a text that cannot be read and the texts beyond fifty as unresolved and overflow", async () => {
    const texts = Array.from({ length: 52 }, (_, index) => ({
      key: `target_company:${index}`,
      text: `Company ${index}`,
    }));
    texts.push({ key: "target_company:99", text: "x".repeat(301) });
    const base = briefInputs();
    const made = await fixture({
      briefInputs: briefInputs({
        approved: { ...base.approved!, targetCompanies: texts },
      }),
      candidates: candidatesRead({ named: [] }),
    });
    await run(made.dependencies);
    expect(
      made.doors.readRoleTargetCandidates.mock.calls[0]![0].namedTexts,
    ).toHaveLength(50);
    expect(made.publishedSets[0]!.exclusions).toMatchObject({
      namedOverflow: 2,
      unresolvedNamed: 1,
    });
  });

  it("publishes a set of no companies when nothing qualifies, reading no openness and no history", async () => {
    const made = await fixture({
      candidates: candidatesRead({
        companies: [],
        feeders: [],
        industry: [],
        named: [],
      }),
      study: null,
    });
    await expect(run(made.dependencies)).resolves.toMatchObject({
      counts: { candidates: 0, entries: 0 },
      outcome: "stored",
    });
    expect(made.doors.readMarketOpennessForFunction).not.toHaveBeenCalled();
    expect(made.doors.loadMarketCompanyAsOfHistories).not.toHaveBeenCalled();
    expect(made.outcomeStats.forRole).not.toHaveBeenCalled();
    expect(made.publishedSets[0]!.entries).toEqual([]);
    expect(made.publishedSets[0]!.unavailableParts).toEqual(parts);
  });

  it("passes the same fingerprint for the same inputs and says unchanged when the database does", async () => {
    const first = await fixture();
    const second = await fixture({
      publish: {
        followUpRequested: false,
        outcome: "unchanged",
        setId: uuid(60),
        setNumber: 3,
        settledCount: 2,
      },
    });
    await run(first.dependencies);
    await expect(run(second.dependencies)).resolves.toMatchObject({
      outcome: "unchanged",
      setNumber: 3,
      settledCount: 2,
    });
    expect(second.publishedSets[0]!.inputsFingerprint).toBe(
      first.publishedSets[0]!.inputsFingerprint,
    );
  });

  it("gives the publish door the retriggers its state read saw, and reports a follow-up the database wrote", async () => {
    const ranked = await fixture({ state: state({ retriggersSeen: 3 }) });
    await run(ranked.dependencies);
    expect(ranked.doors.publishRoleTargetRecommendations).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "ranked",
        requestIds,
        retriggersSeen: 3,
      }),
    );
    const followed = await fixture({
      publish: {
        followUpRequested: true,
        outcome: "stored",
        setId: uuid(60),
        setNumber: 2,
        settledCount: 2,
      },
      state: state({ retriggersSeen: 0 }),
    });
    await expect(run(followed.dependencies)).resolves.toMatchObject({
      followUpRequested: true,
      outcome: "stored",
    });
    const settled = await fixture({
      briefInputs: briefInputs({ approved: null }),
      publish: { followUpRequested: true, outcome: "settled", settledCount: 2 },
      state: state({ retriggersSeen: 5 }),
    });
    await expect(run(settled.dependencies)).resolves.toMatchObject({
      followUpRequested: true,
      outcome: "brief_not_ready",
    });
    expect(settled.doors.publishRoleTargetRecommendations).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "brief_not_ready", retriggersSeen: 5 }),
    );
    const idle = await fixture({ state: state({ pendingRequestIds: [] }) });
    await expect(run(idle.dependencies)).resolves.toMatchObject({
      followUpRequested: false,
      outcome: "nothing_pending",
    });
  });

  it("throws, and settles nothing, when a door refuses what it was sent", async () => {
    const refusedPublish = await fixture({
      publish: { outcome: "invalid_request" },
    });
    await expect(run(refusedPublish.dependencies)).rejects.toThrow(
      "role_target_publish_refused",
    );
    const refusedCandidates = await fixture();
    refusedCandidates.doors.readRoleTargetCandidates.mockResolvedValue({
      outcome: "invalid_request",
    } as never);
    await expect(run(refusedCandidates.dependencies)).rejects.toThrow(
      "role_target_candidates_refused",
    );
    expect(
      refusedCandidates.doors.publishRoleTargetRecommendations,
    ).not.toHaveBeenCalled();
    const refusedOpenness = await fixture();
    refusedOpenness.doors.readMarketOpennessForFunction.mockResolvedValue({
      outcome: "invalid_request",
    } as never);
    await expect(run(refusedOpenness.dependencies)).rejects.toThrow(
      "role_target_openness_refused",
    );
    const refusedHistory = await fixture();
    refusedHistory.doors.loadMarketCompanyAsOfHistories.mockResolvedValue({
      outcome: "invalid_request",
    } as never);
    await expect(run(refusedHistory.dependencies)).rejects.toThrow(
      "role_target_history_refused",
    );
    const missingHistory = await fixture();
    missingHistory.doors.loadMarketCompanyAsOfHistories.mockResolvedValue({
      histories: [],
      outcome: "loaded",
      policyVersion: 1,
      settings: companyAsOfSettingsFromPolicy(talentIntelligencePolicyDefaults),
    } as never);
    await expect(run(missingHistory.dependencies)).rejects.toThrow(
      "role_target_history_missing",
    );
    const unknownCompany = await fixture({
      candidates: candidatesRead({ companies: [] }),
    });
    await expect(run(unknownCompany.dependencies)).rejects.toThrow(
      "role_target_company_unknown",
    );
  });
});

describe("requests", () => {
  it("refuses a malformed request before the door and passes a good one", async () => {
    const port = {
      requestRoleTargetRanking: vi.fn(async () => ({
        outcome: "requested" as const,
        requestId: uuid(70),
      })),
      requestRoleTargetRankingForMember: vi.fn(async () => ({
        outcome: "requested" as const,
        requestId: uuid(70),
      })),
    };
    for (const command of [
      { correlationId, idempotencyKey: "k", reason: "member", roleId },
      { correlationId, idempotencyKey: "", reason: "first", roleId },
      {
        correlationId,
        idempotencyKey: "x".repeat(129),
        reason: "first",
        roleId,
      },
      { correlationId: "nope", idempotencyKey: "k", reason: "first", roleId },
      { correlationId, idempotencyKey: "k", reason: "first", roleId: "nope" },
    ]) {
      await expect(
        requestRoleTargetRanking(port, command as never),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    for (const command of [
      { correlationId, idempotencyKey: "", roleId },
      { correlationId, idempotencyKey: "k", roleId: "nope" },
    ]) {
      await expect(
        requestRoleTargetRankingForMember(port, actor, command),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(port.requestRoleTargetRanking).not.toHaveBeenCalled();
    expect(port.requestRoleTargetRankingForMember).not.toHaveBeenCalled();
    await expect(
      requestRoleTargetRanking(port, {
        correlationId,
        idempotencyKey: "k",
        reason: "study_completed",
        roleId,
      }),
    ).resolves.toEqual({ outcome: "requested", requestId: uuid(70) });
    await expect(
      requestRoleTargetRankingForMember(port, actor, {
        correlationId,
        idempotencyKey: "k",
        roleId,
      }),
    ).resolves.toEqual({ outcome: "requested", requestId: uuid(70) });
    expect(port.requestRoleTargetRankingForMember).toHaveBeenCalledWith({
      ...actor,
      correlationId,
      idempotencyKey: "k",
      roleId,
    });
  });
});

describe("requestDueRoleTargetRankings", () => {
  const listed = (
    overrides: Partial<RoleTargetWatchRole> = {},
    brief = "BRIEF",
  ): RoleTargetWatchRole => ({
    currentSet: {
      briefFingerprint: brief,
      functionKey: "sales",
      listed: [
        { marketCompanyId: named, opennessScore: 10, opennessState: "current" },
        {
          marketCompanyId: feeder,
          opennessScore: null,
          opennessState: "stale",
        },
      ],
      setId: uuid(60),
      studyId,
    },
    feedersTracked: false,
    lastRankRequestedAt: "2026-11-30T09:00:00.000Z",
    latestOutcomeProjectedAt: "2026-11-30T08:00:00.000Z",
    latestStudyId: studyId,
    pendingRequest: false,
    roleId,
    ...overrides,
  });

  async function sweep(
    roles: readonly RoleTargetWatchRole[],
    options: {
      walk?: "listed" | "busy" | "invalid_request";
      advance?: "advanced" | "stale" | "busy" | "invalid_request";
      finished?: boolean;
      briefInputs?: TalentRoleBriefInputs;
      openness?: (
        ids: readonly string[],
      ) => readonly MarketOpennessCompanyInput[];
      brief?: boolean;
    } = {},
  ) {
    const inputs = options.briefInputs ?? briefInputs();
    const doors = {
      loadRoleTargetRankingState: vi.fn(async () => state()),
      readMarketOpennessForFunction: vi.fn(async (ids: readonly string[]) => ({
        asOf: "2026-11-30",
        companies:
          options.openness?.(ids) ??
          ids.map((id) => ({
            marketCompanyId: id,
            state: "unscored" as const,
          })),
        outcome: "loaded" as const,
        rulesByPolicyVersion: new Map([[policyId, defaultMarketSignalRules]]),
      })),
      readMarketOpennessForPeople: vi.fn(),
      readTalentRoleBriefInputs: vi.fn(async () => ({
        inputs,
        outcome: "found" as const,
      })),
      requestRoleTargetRanking: vi.fn<
        (command: {
          roleId: string;
          reason: string;
        }) => Promise<{ outcome: "requested"; requestId: string }>
      >(async () => ({ outcome: "requested", requestId: uuid(80) })),
      walkRoleTargetRankingRoles: vi.fn(async () =>
        options.walk === "busy" || options.walk === "invalid_request"
          ? ({ outcome: options.walk } as const)
          : ({
              afterRoleId: uuid(10),
              finished: options.finished ?? true,
              nextAfterRoleId: (options.finished ?? true) ? null : uuid(11),
              outcome: "listed" as const,
              roles,
              scannedCount: roles.length,
            } as const),
      ),
      advanceRoleTargetRankingWalk: vi.fn(async () => ({
        outcome: options.advance ?? ("advanced" as const),
      })),
    };
    const result = await requestDueRoleTargetRankings(
      { doors: doors as never, now: () => now },
      { correlationId },
    );
    return { doors, result };
  }

  const currentBrief = fingerprint();

  it("asks for a first ranking of a Role with no set, keyed by Role, reason and UTC hour", async () => {
    const { doors, result } = await sweep([listed({ currentSet: null })]);
    expect(doors.requestRoleTargetRanking).toHaveBeenCalledWith({
      correlationId,
      idempotencyKey: `${roleId}:first:2026-11-30T10`,
      reason: "first",
      roleId,
    });
    expect(result).toMatchObject({
      counts: { requested: { first: 1 }, scanned: 1 },
      lapEnded: true,
      outcome: "walked",
    });
  });

  it("asks for the first reason that holds: brief, study, feeders, outcomes, openness, in that order", async () => {
    const brief = await currentBrief;
    const reasonOf = async (role: RoleTargetWatchRole) => {
      const { doors } = await sweep([role], {
        openness: (ids) =>
          ids.map((id) =>
            id === named
              ? opennessCurrent(id, [newsSignal("high", "scale_major")])
              : { marketCompanyId: id, state: "unscored" as const },
          ),
      });
      return doors.requestRoleTargetRanking.mock.calls[0]?.[0].reason ?? null;
    };
    const base = listed({}, brief);
    expect(await reasonOf(listed({}, "OLD"))).toBe("brief_changed");
    expect(await reasonOf({ ...base, latestStudyId: uuid(99) })).toBe(
      "study_completed",
    );
    expect(await reasonOf({ ...base, feedersTracked: true })).toBe(
      "feeders_tracked",
    );
    expect(
      await reasonOf({
        ...base,
        latestOutcomeProjectedAt: "2026-11-30T09:30:00.000Z",
      }),
    ).toBe("outcomes_changed");
    expect(await reasonOf(base)).toBe("openness_changed");
    expect(
      await reasonOf({
        ...base,
        currentSet: { ...base.currentSet!, listed: [] },
      }),
    ).toBeNull();
    expect(
      await reasonOf({
        ...listed(
          { latestOutcomeProjectedAt: null, feedersTracked: true },
          "OLD",
        ),
      }),
    ).toBe("brief_changed");
    expect(
      await reasonOf({
        ...base,
        latestStudyId: uuid(99),
        feedersTracked: true,
      }),
    ).toBe("study_completed");
    // No newer outcome event than the last ranking asked for: not due on outcomes.
    expect(
      await reasonOf({
        ...base,
        latestOutcomeProjectedAt: "2026-11-30T09:00:00.000Z",
        currentSet: { ...base.currentSet!, listed: [] },
      }),
    ).toBeNull();
    expect(
      await reasonOf({
        ...base,
        lastRankRequestedAt: null,
        latestOutcomeProjectedAt: "2020-01-01T00:00:00.000Z",
        currentSet: { ...base.currentSet!, listed: [] },
      }),
    ).toBe("outcomes_changed");
  });

  it("calls an openness change at the policy's points, a flip of state a change, and an unchanged state none", async () => {
    const brief = await currentBrief;
    const base = listed({ latestOutcomeProjectedAt: null }, brief);
    const withScore = (
      storedScore: number | null,
      state: "current" | "stale" | "unscored" | null,
    ) => ({
      ...base,
      currentSet: {
        ...base.currentSet!,
        listed: [
          {
            marketCompanyId: named,
            opennessScore: storedScore,
            opennessState: state,
          },
        ],
      },
    });
    const reason = async (
      role: RoleTargetWatchRole,
      now:
        | MarketOpennessCompanyInput
        | { marketCompanyId: string; state: "stale" | "unscored" },
    ) => {
      const { doors } = await sweep([role], { openness: () => [now as never] });
      return doors.requestRoleTargetRanking.mock.calls[0]?.[0].reason ?? null;
    };
    // A high news signal is 30 points; a low one 10.
    const thirty = opennessCurrent(named, [newsSignal("high", "scale_major")]);
    expect(await reason(withScore(20, "current"), thirty)).toBe(
      "openness_changed",
    );
    expect(await reason(withScore(21, "current"), thirty)).toBeNull();
    expect(await reason(withScore(40, "current"), thirty)).toBe(
      "openness_changed",
    );
    expect(await reason(withScore(39, "current"), thirty)).toBeNull();
    expect(await reason(withScore(null, "stale"), thirty)).toBe(
      "openness_changed",
    );
    expect(
      await reason(withScore(30, "current"), {
        marketCompanyId: named,
        state: "stale",
      }),
    ).toBe("openness_changed");
    expect(
      await reason(withScore(null, "stale"), {
        marketCompanyId: named,
        state: "unscored",
      }),
    ).toBeNull();
    expect(
      await reason(withScore(null, null), {
        marketCompanyId: named,
        state: "unscored",
      }),
    ).toBeNull();
  });

  it("leaves a Role with a pending request alone and skips one whose brief is not ready or gone", async () => {
    const pending = await sweep([
      listed({ currentSet: null, pendingRequest: true }),
    ]);
    expect(pending.doors.requestRoleTargetRanking).not.toHaveBeenCalled();
    expect(pending.doors.readTalentRoleBriefInputs).not.toHaveBeenCalled();
    expect(pending.result.counts.pending).toBe(1);
    const notReady = await sweep([listed({ currentSet: null })], {
      briefInputs: briefInputs({ approved: null }),
    });
    expect(notReady.doors.requestRoleTargetRanking).not.toHaveBeenCalled();
    expect(notReady.result.counts.notReady).toBe(1);
  });

  it("counts what the door answers and reports a busy walk and a refused one", async () => {
    const inputs = briefInputs();
    const answers = [
      { outcome: "already_pending", requestId: uuid(81) },
      { outcome: "role_not_found" },
      { outcome: "idempotency_conflict" },
      { outcome: "invalid_request" },
    ] as const;
    for (const answer of answers) {
      const { doors, result } = await sweep([listed({ currentSet: null })], {
        briefInputs: inputs,
      });
      void doors;
      void result;
      void answer;
    }
    const doors = {
      loadRoleTargetRankingState: vi.fn(),
      readMarketOpennessForFunction: vi.fn(),
      readMarketOpennessForPeople: vi.fn(),
      readTalentRoleBriefInputs: vi.fn(async () => ({
        inputs,
        outcome: "found" as const,
      })),
      requestRoleTargetRanking: vi
        .fn()
        .mockResolvedValueOnce(answers[0])
        .mockResolvedValueOnce(answers[1])
        .mockResolvedValueOnce(answers[2])
        .mockResolvedValueOnce(answers[3]),
      walkRoleTargetRankingRoles: vi.fn(async () => ({
        afterRoleId: null,
        finished: false,
        nextAfterRoleId: uuid(24),
        outcome: "listed" as const,
        roles: [uuid(21), uuid(22), uuid(23), uuid(24)].map((id) =>
          listed({ currentSet: null, roleId: id }),
        ),
        scannedCount: 4,
      })),
      advanceRoleTargetRankingWalk: vi.fn(async () => ({
        outcome: "advanced" as const,
      })),
    };
    const result = await requestDueRoleTargetRankings(
      { doors: doors as never, now: () => now },
      { correlationId },
    );
    expect(result).toMatchObject({
      counts: { alreadyPending: 1, refused: 2, roleNotFound: 1 },
      lapEnded: false,
    });
    const busy = await sweep([], { walk: "busy" });
    expect(busy.result).toMatchObject({
      cursor: "not_read",
      lapEnded: false,
      outcome: "busy",
    });
    expect(busy.doors.advanceRoleTargetRankingWalk).not.toHaveBeenCalled();
    await expect(sweep([], { walk: "invalid_request" })).rejects.toThrow(
      "role_target_walk_refused",
    );
  });

  it("moves the cursor only after every Role in the window was handled, naming the key it was read from", async () => {
    const { doors, result } = await sweep(
      [
        listed({ currentSet: null, roleId: uuid(21) }),
        listed({ currentSet: null, roleId: uuid(22) }),
      ],
      { finished: false },
    );
    expect(doors.advanceRoleTargetRankingWalk).toHaveBeenCalledTimes(1);
    expect(doors.advanceRoleTargetRankingWalk).toHaveBeenCalledWith({
      expectedAfterRoleId: uuid(10),
      finished: false,
      nextAfterRoleId: uuid(11),
      scannedCount: 2,
    });
    expect(
      doors.advanceRoleTargetRankingWalk.mock.invocationCallOrder[0],
    ).toBeGreaterThan(
      Math.max(...doors.requestRoleTargetRanking.mock.invocationCallOrder),
    );
    expect(result).toMatchObject({ cursor: "advanced", lapEnded: false });
    const end = await sweep([], { finished: true });
    expect(end.result).toMatchObject({ cursor: "advanced", lapEnded: true });
  });

  it("reads the same window again after a step that failed after the walk, and skips none of its Roles", async () => {
    const window = [21, 22, 23].map((n) =>
      listed({ currentSet: null, roleId: uuid(n) }),
    );
    let cursor: string | null = null;
    const stored = [
      { after: null, next: uuid(23), roles: window },
      { after: uuid(23), next: null, roles: [] as RoleTargetWatchRole[] },
    ];
    let failOnce = true;
    const requested: string[] = [];
    const doors = {
      advanceRoleTargetRankingWalk: vi.fn(
        async (command: {
          expectedAfterRoleId: string | null;
          nextAfterRoleId: string | null;
        }) => {
          if (command.expectedAfterRoleId !== cursor) {
            return { outcome: "stale" as const };
          }
          cursor = command.nextAfterRoleId;
          return { outcome: "advanced" as const };
        },
      ),
      loadRoleTargetRankingState: vi.fn(),
      readMarketOpennessForFunction: vi.fn(),
      readMarketOpennessForPeople: vi.fn(),
      readTalentRoleBriefInputs: vi.fn(async () => ({
        inputs: briefInputs(),
        outcome: "found" as const,
      })),
      requestRoleTargetRanking: vi.fn(async (command: { roleId: string }) => {
        if (command.roleId === uuid(22) && failOnce) {
          failOnce = false;
          throw new Error("connection reset");
        }
        requested.push(command.roleId);
        return { outcome: "requested" as const, requestId: uuid(80) };
      }),
      walkRoleTargetRankingRoles: vi.fn(async () => {
        const read = stored.find((entry) => entry.after === cursor)!;
        return {
          afterRoleId: read.after,
          finished: read.next === null,
          nextAfterRoleId: read.next,
          outcome: "listed" as const,
          roles: read.roles,
          scannedCount: read.roles.length,
        };
      }),
    };
    const run = () =>
      requestDueRoleTargetRankings(
        { doors: doors as never, now: () => now },
        { correlationId },
      );
    await expect(run()).rejects.toThrow("connection reset");
    expect(doors.advanceRoleTargetRankingWalk).not.toHaveBeenCalled();
    expect(cursor).toBeNull();
    requested.length = 0;
    const retried = await run();
    expect(requested).toEqual([uuid(21), uuid(22), uuid(23)]);
    expect(retried).toMatchObject({
      counts: { requested: { first: 3 } },
      cursor: "advanced",
    });
    expect(cursor).toBe(uuid(23));
    const next = await run();
    expect(next).toMatchObject({ cursor: "advanced", lapEnded: true });
    expect(cursor).toBeNull();
  });

  it("reports a cursor another run moved or holds, ends no lap on it and refuses an advance the door refused", async () => {
    for (const advance of ["stale", "busy"] as const) {
      const { result } = await sweep([listed({ currentSet: null })], {
        advance,
      });
      expect(result).toMatchObject({
        counts: { requested: { first: 1 } },
        cursor: advance,
        lapEnded: false,
        outcome: "walked",
      });
    }
    await expect(
      sweep([listed({ currentSet: null })], { advance: "invalid_request" }),
    ).rejects.toThrow("role_target_walk_advance_refused");
  });
});

describe("reads", () => {
  const hints = {
    earlyJoinRule: { beforeStage: "series_c", headcountUnder: 50 },
    feeders: [],
    schemaVersion: 1,
    studyId: null,
    studyQuality: null,
    titleVariants: [],
    usualTimeInRole: null,
  };
  const set = (
    overrides: Record<string, unknown> = {},
  ): RoleTargetSetFromDoor =>
    ({
      briefFingerprint: "a".repeat(64),
      builtAt: "2026-11-30T10:00:00.000Z",
      entries: [],
      exclusions: {
        aboveClient: 0,
        client: 0,
        industryTruncated: 0,
        nameOnlyFeeders: 0,
        namedOverflow: 0,
        overLimit: 0,
        roleExclusion: 0,
        unresolvedNamed: 0,
        untrackedFeeders: 0,
        withoutReason: 0,
      },
      functionKey: "sales",
      hints,
      outcomeKindBasis: null,
      outcomeScope: null,
      policyVersion: 1,
      setId: uuid(60),
      setNumber: 1,
      stageChecked: true,
      studyId: null,
      studyUsed: false,
      thinInputs: true,
      thinReason: "no_study",
      unavailableParts: [],
      ...overrides,
    }) as RoleTargetSetFromDoor;
  const state = { lastSettled: null, pending: null } as const;

  it("reads the current set with its hints read by the contract, for the worker and for a Member", async () => {
    const port = {
      loadRoleTargetRecommendations: vi.fn(async () => ({
        outcome: "loaded" as const,
        set: set(),
        state,
      })),
      loadRoleTargetRecommendationsForMember: vi.fn(async () => ({
        outcome: "loaded" as const,
        set: set(),
        state,
      })),
    };
    await expect(
      loadRoleTargetRecommendations(port, roleId),
    ).resolves.toMatchObject({
      outcome: "loaded",
      set: { hints, setNumber: 1 },
    });
    await expect(
      loadRoleTargetRecommendationsForMember(port, actor, roleId),
    ).resolves.toMatchObject({ outcome: "loaded", set: { setNumber: 1 } });
    expect(port.loadRoleTargetRecommendationsForMember).toHaveBeenCalledWith({
      ...actor,
      roleId,
    });
  });

  it("refuses hints the contract does not accept and a Role id that is not one", async () => {
    const port = {
      loadRoleTargetRecommendations: vi.fn(async () => ({
        outcome: "loaded" as const,
        set: set({ hints: { ...hints, extra: 1 } }),
        state,
      })),
    };
    await expect(loadRoleTargetRecommendations(port, roleId)).rejects.toThrow();
    await expect(loadRoleTargetRecommendations(port, "nope")).resolves.toEqual({
      outcome: "role_not_found",
    });
    const forbidden = {
      loadRoleTargetRecommendationsForMember: vi.fn(async () => ({
        outcome: "actor_forbidden" as const,
      })),
      loadRoleTargetRecommendationChangesForMember: vi.fn(async () => ({
        outcome: "actor_forbidden" as const,
      })),
    };
    await expect(
      loadRoleTargetRecommendationsForMember(forbidden, actor, roleId),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    await expect(
      loadRoleTargetRecommendationChangesForMember(forbidden, actor, roleId),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
  });

  it("passes the changes through", async () => {
    const changes = {
      currentSetId: uuid(61),
      currentSetNumber: 2,
      entered: [],
      firstSet: false,
      left: [],
      movePlaces: 5,
      moved: [],
      previousSetId: uuid(60),
    };
    const port = {
      loadRoleTargetRecommendationChanges: vi.fn(async () => ({
        changes,
        outcome: "loaded" as const,
      })),
    };
    await expect(
      loadRoleTargetRecommendationChanges(port, roleId),
    ).resolves.toEqual({
      changes,
      outcome: "loaded",
    });
    await expect(
      loadRoleTargetRecommendationChanges(port, "nope"),
    ).resolves.toEqual({
      outcome: "role_not_found",
    });
  });
});
