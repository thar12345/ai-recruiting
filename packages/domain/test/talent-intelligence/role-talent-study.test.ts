import { describe, expect, it } from "vitest";

import {
  buildRoleTalentStudyResult,
  decideRoleTalentComparisonSet,
  roleTalentEarlyJoinerQuestions,
  roleTalentEarlyJoinerVerdict,
  roleTalentIndustryKey,
  roleTalentStudyMedian,
  roleTalentStudySettingsFromPolicy,
  roleTalentStudySeniorityLabels,
  roleTalentStudyStatusFor,
  roleBrainSeniorityLevels,
  selectRoleTalentEligiblePeople,
  talentIntelligencePolicyDefaults,
  talentSeniorityCrustdataLabels,
  visibleRoleTalentFeeders,
  type RoleTalentCompanyCandidate,
  type RoleTalentEarlyJoinerVerdict,
  type RoleTalentEligiblePerson,
  type RoleTalentSampleJob,
  type RoleTalentSampleProfile,
  type RoleTalentStudySettings,
} from "../../src/index.js";

const settings: RoleTalentStudySettings = roleTalentStudySettingsFromPolicy(
  talentIntelligencePolicyDefaults,
);

const marketId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function company(
  n: number,
  overrides: Partial<RoleTalentCompanyCandidate> = {},
): RoleTalentCompanyCandidate {
  return {
    marketCompanyId: marketId(n),
    crustCompanyId: String(1000 + n),
    headcount: 100,
    industryKeys: ["software"],
    trackingStatus: "tracked",
    ...overrides,
  };
}

const emptyRead = {
  client: null,
  named: [],
  unresolvedNamedCount: 0,
  candidates: [],
  candidatesTruncated: false,
} as const;

describe("role study settings", () => {
  it("reads the ten policy settings and refuses a missing or non-integer one", () => {
    expect(settings).toEqual({
      maxAgeDays: 60,
      sampleLimit: 300,
      minimumSample: 30,
      feederMinimumPeople: 3,
      titleMinimumPeople: 3,
      minimumCompanies: 10,
      sizeRangePercent: 300,
      reserveMicroUsdPerResult: 9_000,
      dailyLimitMicroUsd: 15_000_000,
      peerTrackingCount: 5,
    });
    expect(Object.isFrozen(settings)).toBe(true);
    const missing: Record<string, unknown> = {
      ...talentIntelligencePolicyDefaults,
    };
    delete missing.role_study_minimum_companies;
    expect(() => roleTalentStudySettingsFromPolicy(missing)).toThrow(
      "role_study_minimum_companies",
    );
    expect(() =>
      roleTalentStudySettingsFromPolicy({
        ...talentIntelligencePolicyDefaults,
        role_study_sample_limit: 1.5,
      }),
    ).toThrow("role_study_sample_limit");
  });
});

describe("role study seniority labels", () => {
  it("gives every level its labels", () => {
    expect(talentSeniorityCrustdataLabels).toEqual({
      junior: ["In Training", "Entry Level"],
      mid: ["Entry Level", "Senior"],
      senior: ["Senior"],
      lead: ["Senior", "Entry Level Manager"],
      manager: ["Entry Level Manager", "Experienced Manager"],
      director: ["Director"],
      executive: ["Vice President", "CXO", "Owner / Partner"],
    });
    for (const level of roleBrainSeniorityLevels) {
      expect(roleTalentStudySeniorityLabels(level, level)).toEqual(
        [...talentSeniorityCrustdataLabels[level]].sort(),
      );
    }
  });

  it("joins a range once each, in the provider vocabulary's order", () => {
    expect(roleTalentStudySeniorityLabels("junior", "senior")).toEqual([
      "Entry Level",
      "In Training",
      "Senior",
    ]);
    expect(roleTalentStudySeniorityLabels("senior", "executive")).toEqual([
      "CXO",
      "Director",
      "Entry Level Manager",
      "Experienced Manager",
      "Owner / Partner",
      "Senior",
      "Vice President",
    ]);
  });
});

describe("role study comparison set", () => {
  const brief = { clientHeadcount: 100 };

  it("takes the client's industries before the named companies' and keeps the named first, in the brief's order", () => {
    const client = company(1, {
      industryKeys: ["Software "],
      headcount: 100,
      crustCompanyId: "9001",
    });
    const named = [
      company(40, { industryKeys: ["fintech"], headcount: 5 }),
      company(41, { industryKeys: ["fintech"], headcount: 5000 }),
    ];
    const candidates = [
      company(20, { headcount: 120 }),
      company(21, { headcount: 100 }),
      company(22, { headcount: 300 }),
      company(23, { headcount: 400, industryKeys: ["software"] }),
      company(24, { headcount: 100, industryKeys: ["fintech"] }),
    ];
    const set = decideRoleTalentComparisonSet(
      brief,
      { ...emptyRead, client, named, candidates },
      { ...settings, minimumCompanies: 1 },
    );
    expect(set.industrySource).toBe("client");
    expect(set.companies.map((entry) => entry.marketCompanyId)).toEqual([
      marketId(40),
      marketId(41),
      marketId(21),
      marketId(20),
      marketId(22),
    ]);
    expect(set.namedCount).toBe(2);
    expect(set.widened).toBe(false);
    expect(set.sizeBasis).toBe("client_stage");
  });

  it("says whether the read cut the candidates it chose from", () => {
    const candidates = [company(20, { headcount: 100 })];
    const client = company(1, { industryKeys: ["software"] });
    for (const candidatesTruncated of [false, true]) {
      const set = decideRoleTalentComparisonSet(
        brief,
        { ...emptyRead, client, candidates, candidatesTruncated },
        { ...settings, minimumCompanies: 1 },
      );
      expect(set.candidatesTruncated).toBe(candidatesTruncated);
    }
  });

  it("uses the named companies' industries when the client has no row", () => {
    const set = decideRoleTalentComparisonSet(
      brief,
      {
        ...emptyRead,
        named: [company(40, { industryKeys: ["Fintech"] })],
        candidates: [
          company(20, { industryKeys: ["fintech"] }),
          company(21, { industryKeys: ["software"] }),
        ],
      },
      { ...settings, minimumCompanies: 1 },
    );
    expect(set.industrySource).toBe("named");
    expect(set.companies.map((entry) => entry.marketCompanyId)).toEqual([
      marketId(40),
      marketId(20),
    ]);
  });

  it("reads no industry when neither the client nor a named company has one", () => {
    const set = decideRoleTalentComparisonSet(
      brief,
      { ...emptyRead, candidates: [company(20)] },
      settings,
    );
    expect(set.industrySource).toBe("none");
    expect(set.companies).toEqual([]);
  });

  it("includes both edges of the size range: 100 people with 300 percent gives 34 to 300", () => {
    const client = company(1, { crustCompanyId: null });
    const candidates = [
      company(20, { headcount: 33 }),
      company(21, { headcount: 34 }),
      company(22, { headcount: 300 }),
      company(23, { headcount: 301 }),
    ];
    const set = decideRoleTalentComparisonSet(
      brief,
      { ...emptyRead, client, candidates },
      { ...settings, minimumCompanies: 1 },
    );
    expect(
      new Set(set.companies.map((entry) => entry.marketCompanyId)),
    ).toEqual(new Set([marketId(21), marketId(22)]));
  });

  it("widens once when fewer companies than the minimum qualify, and records it", () => {
    const client = company(1);
    const candidates = [
      company(20, { headcount: 50 }),
      company(21, { headcount: 17 }),
      company(22, { headcount: 600 }),
      company(23, { headcount: 601 }),
      company(24, { headcount: 16 }),
    ];
    const set = decideRoleTalentComparisonSet(
      brief,
      { ...emptyRead, client, candidates },
      settings,
    );
    expect(set.widened).toBe(true);
    expect(set.companies.map((entry) => entry.marketCompanyId).sort()).toEqual([
      marketId(20),
      marketId(21),
      marketId(22),
    ]);
  });

  it("does not widen twice, when enough qualify, or when the size is unknown", () => {
    const client = company(1, { headcount: null });
    const candidates = [company(20, { headcount: 100000 })];
    const unknown = decideRoleTalentComparisonSet(
      { clientHeadcount: null },
      { ...emptyRead, client, candidates },
      settings,
    );
    expect(unknown.widened).toBe(false);
    expect(unknown.sizeBasis).toBe("unknown");
    expect(unknown.clientHeadcount).toBeNull();
    expect(unknown.companies).toHaveLength(1);

    const enough = decideRoleTalentComparisonSet(
      brief,
      {
        ...emptyRead,
        client: company(1),
        candidates: [company(20), company(21)],
      },
      { ...settings, minimumCompanies: 2 },
    );
    expect(enough.widened).toBe(false);

    const stillShort = decideRoleTalentComparisonSet(
      brief,
      {
        ...emptyRead,
        client: company(1),
        candidates: [company(20, { headcount: 50_000 })],
      },
      settings,
    );
    expect(stillShort.widened).toBe(true);
    expect(stillShort.companies).toEqual([]);
  });

  it("takes the client's size from its market row when the brief has none", () => {
    const set = decideRoleTalentComparisonSet(
      { clientHeadcount: null },
      {
        ...emptyRead,
        client: company(1, { headcount: 100 }),
        candidates: [
          company(20, { headcount: 34 }),
          company(21, { headcount: 33 }),
        ],
      },
      { ...settings, minimumCompanies: 1 },
    );
    expect(set.sizeBasis).toBe("client_market");
    expect(set.clientHeadcount).toBe(100);
    expect(set.companies.map((entry) => entry.marketCompanyId)).toEqual([
      marketId(20),
    ]);
  });

  it("orders by closeness in size, then by id, and by headcount when the size is unknown", () => {
    const candidates = [
      company(23, { headcount: 200 }),
      company(22, { headcount: 50 }),
      company(21, { headcount: 100 }),
      company(20, { headcount: 100 }),
    ];
    const known = decideRoleTalentComparisonSet(
      brief,
      { ...emptyRead, client: company(1), candidates },
      { ...settings, minimumCompanies: 1 },
    );
    expect(known.companies.map((entry) => entry.marketCompanyId)).toEqual([
      marketId(20),
      marketId(21),
      marketId(22),
      marketId(23),
    ]);
    const unknown = decideRoleTalentComparisonSet(
      { clientHeadcount: null },
      { ...emptyRead, client: company(1, { headcount: null }), candidates },
      { ...settings, minimumCompanies: 1 },
    );
    expect(unknown.companies.map((entry) => entry.marketCompanyId)).toEqual([
      marketId(23),
      marketId(20),
      marketId(21),
      marketId(22),
    ]);
  });

  it("cuts the set at 50 companies, the named ones first", () => {
    const candidates = Array.from({ length: 60 }, (_, index) =>
      company(100 + index, { headcount: 100 }),
    );
    const named = [company(40, { headcount: 5 })];
    const set = decideRoleTalentComparisonSet(
      brief,
      { ...emptyRead, client: company(1), named, candidates },
      settings,
    );
    expect(set.companies).toHaveLength(50);
    expect(set.companies[0]?.marketCompanyId).toBe(marketId(40));
    expect(set.namedCount).toBe(1);
  });

  it("never samples the client's own row and counts companies without a usable Crustdata id", () => {
    const client = company(1);
    const set = decideRoleTalentComparisonSet(
      brief,
      {
        ...emptyRead,
        client,
        named: [
          client,
          company(40, { crustCompanyId: null }),
          company(41, { crustCompanyId: "9007199254740993" }),
          company(42),
        ],
        candidates: [
          company(20, { crustCompanyId: "0" }),
          company(21),
          company(22),
        ],
      },
      { ...settings, minimumCompanies: 1 },
    );
    expect(set.companies.map((entry) => entry.marketCompanyId)).toEqual([
      marketId(42),
      marketId(21),
      marketId(22),
    ]);
    expect(set.excludedWithoutCrustId).toBe(3);
  });

  it("samples only tracked companies as industry peers and names a dormant company only when the brief does", () => {
    const set = decideRoleTalentComparisonSet(
      brief,
      {
        ...emptyRead,
        client: company(1),
        named: [company(40, { trackingStatus: "dormant" })],
        candidates: [
          company(20, { trackingStatus: "dormant" }),
          company(21, { headcount: null }),
          company(22),
        ],
      },
      { ...settings, minimumCompanies: 1 },
    );
    expect(set.companies.map((entry) => entry.marketCompanyId)).toEqual([
      marketId(40),
      marketId(22),
    ]);
  });

  it("returns an empty set when nothing qualifies", () => {
    expect(
      decideRoleTalentComparisonSet(brief, emptyRead, settings).companies,
    ).toEqual([]);
  });

  it("keys an industry by its trimmed lower-case label and drops an empty one", () => {
    expect(roleTalentIndustryKey("  Computer Software ")).toBe(
      "computer software",
    );
    expect(roleTalentIndustryKey("   ")).toBeNull();
  });
});

const date = (value: string) =>
  ({
    precision:
      value.length === 4 ? "year" : value.length === 7 ? "month" : "day",
    value,
  }) as const;

function job(
  overrides: Partial<RoleTalentSampleJob> = {},
): RoleTalentSampleJob {
  return {
    crustCompanyId: "1001",
    companyName: "Alpha Works",
    title: "Account Executive",
    start: date("2024-03"),
    end: null,
    seniorityLabel: "Senior",
    functionLabel: "Sales",
    ...overrides,
  };
}

function profile(
  overrides: Partial<RoleTalentSampleProfile> = {},
): RoleTalentSampleProfile {
  return { current: [job()], past: [], normalizedTitle: null, ...overrides };
}

const set = {
  companies: [
    { marketCompanyId: marketId(1), crustCompanyId: "1001" },
    { marketCompanyId: marketId(2), crustCompanyId: "1002" },
  ],
};
const labels = ["Senior", "Entry Level Manager"];

describe("role study eligibility", () => {
  it("counts a person only when one current job matches company, function and seniority together", () => {
    const split = profile({
      current: [
        job({ functionLabel: "Engineering", seniorityLabel: "Senior" }),
        job({
          crustCompanyId: "9999",
          functionLabel: "Sales",
          seniorityLabel: "Senior",
        }),
      ],
    });
    const whole = profile({
      current: [
        job({ crustCompanyId: "9999" }),
        job({ crustCompanyId: "1002", companyName: "Beta" }),
      ],
    });
    const result = selectRoleTalentEligiblePeople(
      [split, whole, profile()],
      set,
      "Sales",
      labels,
    );
    expect(result.droppedCount).toBe(1);
    expect(result.eligible).toHaveLength(2);
    expect(result.eligible[0]?.matching.crustCompanyId).toBe("1002");
  });

  it("drops a person whose labels are unknown or missing", () => {
    const result = selectRoleTalentEligiblePeople(
      [
        profile({ current: [job({ functionLabel: null })] }),
        profile({ current: [job({ seniorityLabel: null })] }),
        profile({ current: [job({ seniorityLabel: "Director" })] }),
        profile({ current: [job({ functionLabel: "Mystery Team" })] }),
        profile({ current: [] }),
        profile({ current: [job({ crustCompanyId: null })] }),
      ],
      set,
      "Sales",
      labels,
    );
    expect(result.eligible).toEqual([]);
    expect(result.droppedCount).toBe(6);
  });

  it("reads a function and a seniority label without regard to case and spacing", () => {
    const result = selectRoleTalentEligiblePeople(
      [
        profile({
          current: [
            job({ functionLabel: "sales", seniorityLabel: " SENIOR " }),
          ],
        }),
      ],
      set,
      "Sales",
      labels,
    );
    expect(result.eligible).toHaveLength(1);
  });

  it("never matches a function that has no label", () => {
    const result = selectRoleTalentEligiblePeople(
      [profile({ current: [job({ functionLabel: "Unknown thing" })] })],
      set,
      "Unknown thing",
      labels,
    );
    expect(result.eligible).toEqual([]);
  });
});

function person(
  past: RoleTalentSampleJob[],
  overrides: Partial<RoleTalentEligiblePerson> = {},
): RoleTalentEligiblePerson {
  return { matching: job(), past, normalizedTitle: null, ...overrides };
}

function past(
  id: string | null,
  name: string | null,
  start: string | null,
  end: string | null,
): RoleTalentSampleJob {
  return job({
    crustCompanyId: id,
    companyName: name,
    start: start === null ? null : date(start),
    end: end === null ? null : date(end),
    title: "Earlier title",
  });
}

/** `count` people with the same past jobs: an employer needs three of them to be kept. */
function crowd(
  count: number,
  jobs: () => RoleTalentSampleJob[],
): RoleTalentEligiblePerson[] {
  return Array.from({ length: count }, () => person(jobs()));
}

const noVerdicts = new Map<number, RoleTalentEarlyJoinerVerdict>();
const context = {
  providerRowCount: 0,
  poolEstimate: null,
  droppedCount: 0,
};

function build(
  eligible: readonly RoleTalentEligiblePerson[],
  verdicts: ReadonlyMap<number, RoleTalentEarlyJoinerVerdict> = noVerdicts,
  overrides: Partial<RoleTalentStudySettings> = {},
) {
  return buildRoleTalentStudyResult(
    eligible,
    verdicts,
    "2026-11-01",
    { ...settings, ...overrides },
    context,
  );
}

describe("role study feeders", () => {
  it("counts a person with three previous employers once for each", () => {
    const result = build(
      crowd(3, () => [
        past("2001", "Gamma", null, null),
        past("2002", "Delta", null, null),
        past(null, "Epsilon Labs", null, null),
      ]),
    );
    expect(result.feeders.map((feeder) => feeder.employerKey)).toEqual([
      "crust:2001",
      "crust:2002",
      "name:epsilon labs",
    ]);
    expect(result.feeders.every((feeder) => feeder.peopleCount === 3)).toBe(
      true,
    );
    expect(result.feeders.map((feeder) => feeder.shareBp)).toEqual([
      10_000, 10_000, 10_000,
    ]);
  });

  it("counts two stints at one employer once and sums the months", () => {
    const result = build(
      crowd(3, () => [
        past("2001", "Gamma", "2018-01", "2019-01"),
        past("2001", "Gamma", "2020-01", "2020-07"),
      ]),
    );
    expect(result.feeders).toHaveLength(1);
    expect(result.feeders[0]).toMatchObject({
      peopleCount: 3,
      medianTenureMonths: 18,
      tenureSampleSize: 3,
    });
  });

  it("skips past jobs at the company the person holds the matching job in", () => {
    const result = build(
      crowd(3, () => [
        past("1001", "Alpha Works", "2020-01", "2024-02"),
        past(null, "  ALPHA   works ", "2019-01", "2019-12"),
        past("2001", "Gamma", null, null),
      ]),
    );
    expect(result.feeders.map((feeder) => feeder.employerKey)).toEqual([
      "crust:2001",
    ]);
  });

  it("keys a name-only employer by its folded name and shows its most frequent written form", () => {
    const result = build([
      person([past(null, "Epsilon Labs", null, null)]),
      person([past(null, "epsilon  labs", null, null)]),
      person([past(null, "Epsilon Labs", null, null)]),
    ]);
    expect(result.feeders).toHaveLength(1);
    expect(result.feeders[0]).toMatchObject({
      employerKey: "name:epsilon labs",
      providerCompanyId: null,
      companyName: "Epsilon Labs",
      peopleCount: 3,
    });
  });

  it("falls back to the key as the name of an employer the provider sent without one", () => {
    const result = build(crowd(3, () => [past("2001", null, null, null)]));
    expect(result.feeders[0]?.companyName).toBe("crust:2001");
    expect(result.feeders[0]?.providerCompanyId).toBe("2001");
  });

  it("skips a past job with neither an id nor a name", () => {
    const result = build([person([past(null, null, null, null)])]);
    expect(result.feeders).toEqual([]);
  });

  it("takes the floor of the share in basis points", () => {
    const result = build([
      ...crowd(3, () => [past("2001", "Gamma", null, null)]),
      ...crowd(6, () => []),
    ]);
    expect(result.feeders[0]?.shareBp).toBe(3_333);
  });

  it("takes the median months over the people with a figure and their count", () => {
    const odd = build([
      person([past("2001", "Gamma", "2020-01", "2021-01")]),
      person([past("2001", "Gamma", "2020-01", "2020-07")]),
      person([past("2001", "Gamma", "2018-01", "2022-01")]),
      person([past("2001", "Gamma", null, "2022-01")]),
    ]);
    expect(odd.feeders[0]).toMatchObject({
      peopleCount: 4,
      medianTenureMonths: 12,
      tenureSampleSize: 3,
    });
    const even = build([
      person([past("2001", "Gamma", "2020-01", "2020-04")]),
      person([past("2001", "Gamma", "2020-01", "2020-06")]),
      person([past("2001", "Gamma", "2020-01", "2020-04")]),
      person([past("2001", "Gamma", "2020-01", "2020-06")]),
    ]);
    expect(even.feeders[0]?.medianTenureMonths).toBe(4);
  });

  it("leaves a stint with a year-only date, a reversed span or one missing date out of the months", () => {
    const result = build([
      person([past("2001", "Gamma", "2018", "2020-01")]),
      person([past("2001", "Gamma", "2021-01", "2020-01")]),
      person([past("2001", "Gamma", "2021-01", null)]),
    ]);
    expect(result.feeders[0]).toMatchObject({
      peopleCount: 3,
      medianTenureMonths: null,
      tenureSampleSize: 0,
    });
  });

  it("counts an early joiner only for a yes and a known answer for a yes or a no", () => {
    const result = build(
      [
        person([past("2001", "Gamma", null, null)]),
        person([past("2001", "Gamma", null, null)]),
        person([past("2001", "Gamma", null, null)]),
        person([past("2001", "Gamma", null, null)]),
      ],
      new Map<number, RoleTalentEarlyJoinerVerdict>([
        [0, "yes"],
        [1, "no"],
        [2, "unknown"],
      ]),
    );
    expect(result.feeders[0]).toMatchObject({
      earlyJoinerCount: 1,
      earlyJoinerKnownCount: 2,
    });
  });

  it("orders by people then key and numbers the ranks from one", () => {
    const result = build([
      ...crowd(4, () => [past("2001", "Gamma", null, null)]),
      ...crowd(3, () => [past("2003", "Zeta", null, null)]),
      ...crowd(3, () => [past("2002", "Delta", null, null)]),
    ]);
    expect(
      result.feeders.map((feeder) => [feeder.rank, feeder.employerKey]),
    ).toEqual([
      [1, "crust:2001"],
      [2, "crust:2002"],
      [3, "crust:2003"],
    ]);
  });

  it("keeps at most 500 feeders and counts the rest", () => {
    const jobs = (count: number) => () =>
      Array.from({ length: count }, (_, jobIndex) =>
        past(String(10_000 + jobIndex), "Gamma", null, null),
      );
    const result = build(crowd(3, jobs(60)));
    expect(result.feeders).toHaveLength(60);
    expect(result.feedersOmitted).toBe(0);
    const many = build(crowd(3, jobs(600)));
    expect(many.feeders).toHaveLength(500);
    expect(many.feedersOmitted).toBe(100);
    expect(many.feeders[499]?.rank).toBe(500);
  });

  it("does not keep an employer of fewer than three people and counts it as omitted", () => {
    const result = build([
      ...crowd(3, () => [past("2001", "Gamma", "2020-01", "2021-01")]),
      ...crowd(2, () => [past("2002", "Delta", "2020-01", "2021-01")]),
      ...crowd(1, () => [past(null, "One Off", "2020-01", "2021-01")]),
    ]);
    expect(result.feeders.map((feeder) => feeder.employerKey)).toEqual([
      "crust:2001",
    ]);
    expect(result.feeders[0]?.rank).toBe(1);
    expect(result.feedersOmitted).toBe(2);
    expect(JSON.stringify(result)).not.toContain("Delta");
    expect(JSON.stringify(result)).not.toContain("One Off");
  });

  it("counts both the employers under the floor and those past the maximum as omitted", () => {
    const wide = Array.from({ length: 502 }, (_, index) =>
      past(String(20_000 + index), "Gamma", null, null),
    );
    const result = build([
      ...crowd(3, () => wide),
      ...crowd(2, () => [past("2999", "Small", null, null)]),
    ]);
    expect(result.feeders).toHaveLength(500);
    expect(result.feedersOmitted).toBe(3);
  });
});

describe("role study titles", () => {
  const titled = (title: string | null, normalized: string | null = null) =>
    person([], {
      matching: job({ title }),
      normalizedTitle: normalized,
    });

  it("groups case and spacing variants and shows the most frequent written form", () => {
    const result = build([
      titled("Account Executive"),
      titled("account  executive"),
      titled("Account Executive "),
      titled("ACCOUNT EXECUTIVE"),
    ]);
    expect(result.titles).toEqual([
      { normalizedTitle: null, title: "Account Executive", peopleCount: 4 },
    ]);
  });

  it("breaks a tie of written forms by the smaller text", () => {
    const result = build([
      titled("account executive"),
      titled("Account Executive"),
      titled("account executive"),
      titled("Account Executive"),
    ]);
    expect(result.titles[0]?.title).toBe("Account Executive");
  });

  it("groups under the normalised title and keeps titles apart across it", () => {
    const result = build([
      titled("AE", "Account Executive"),
      titled("AE", "Account Executive"),
      titled("AE", "Account Executive"),
      titled("AE", null),
      titled("AE", null),
      titled("AE", null),
    ]);
    expect(result.titles).toEqual([
      { normalizedTitle: null, title: "AE", peopleCount: 3 },
      { normalizedTitle: "Account Executive", title: "AE", peopleCount: 3 },
    ]);
  });

  it("drops a family below the minimum and a person without a title", () => {
    const result = build([
      titled("Rep"),
      titled("Rep"),
      titled("Manager"),
      titled("Manager"),
      titled("Manager"),
      titled(null),
      titled("   "),
    ]);
    expect(result.titles).toEqual([
      { normalizedTitle: null, title: "Manager", peopleCount: 3 },
    ]);
    const lower = build([titled("Rep"), titled("Rep")], noVerdicts, {
      titleMinimumPeople: 2,
    });
    expect(lower.titles).toEqual([
      { normalizedTitle: null, title: "Rep", peopleCount: 2 },
    ]);
  });

  it("orders by people, then normalised title, then title", () => {
    const result = build([
      ...Array.from({ length: 3 }, () => titled("B title")),
      ...Array.from({ length: 3 }, () => titled("A title")),
      ...Array.from({ length: 4 }, () => titled("C title")),
    ]);
    expect(result.titles.map((family) => family.title)).toEqual([
      "C title",
      "A title",
      "B title",
    ]);
  });

  it("keeps at most 200 families and counts the rest", () => {
    const result = build(
      Array.from({ length: 203 * 3 }, (_, index) =>
        titled(`Title ${String(Math.floor(index / 3)).padStart(3, "0")}`),
      ),
    );
    expect(result.titles).toHaveLength(200);
    expect(result.titlesOmitted).toBe(3);
  });

  it("merges two groups that differ only past the length the table holds", () => {
    const long = "x".repeat(200);
    const result = build([
      titled(`${long}a`),
      titled(`${long}b`),
      titled(`${long}b`),
    ]);
    expect(result.titles).toEqual([
      { normalizedTitle: null, title: long, peopleCount: 3 },
    ]);
  });

  it("leaves out months above the table's bound", () => {
    const result = build(
      Array.from({ length: 3 }, () =>
        person([past("2001", "Gamma", "1000-01", "2000-01")], {
          matching: job({ start: date("1900-01") }),
        }),
      ),
    );
    expect(result.feeders[0]).toMatchObject({
      medianTenureMonths: null,
      tenureSampleSize: 0,
    });
    expect(result.roleTenureSampleSize).toBe(0);
    expect(result.medianRoleTenureMonths).toBeNull();
  });
});

describe("role study small counts, thin rule and tenure in the role", () => {
  it("hides a feeder of one or two people at the minimum of three, whatever a setting says", () => {
    const feeders = [
      { peopleCount: 5 },
      { peopleCount: 3 },
      { peopleCount: 2 },
      { peopleCount: 1 },
    ];
    expect(visibleRoleTalentFeeders(feeders, 3)).toEqual([
      { peopleCount: 5 },
      { peopleCount: 3 },
    ]);
    expect(visibleRoleTalentFeeders(feeders, 1)).toEqual([
      { peopleCount: 5 },
      { peopleCount: 3 },
    ]);
    expect(visibleRoleTalentFeeders(feeders, 5)).toEqual([{ peopleCount: 5 }]);
  });

  it("is thin below the minimum sample and complete at it", () => {
    expect(roleTalentStudyStatusFor(29, 30)).toBe("thin");
    expect(roleTalentStudyStatusFor(30, 30)).toBe("completed");
    expect(roleTalentStudyStatusFor(0, 30)).toBe("thin");
    const thin = build(Array.from({ length: 29 }, () => person([])));
    expect(thin.status).toBe("thin");
    expect(build(Array.from({ length: 30 }, () => person([]))).status).toBe(
      "completed",
    );
  });

  it("builds an empty study with sample zero, thin and no figures", () => {
    const result = buildRoleTalentStudyResult(
      [],
      noVerdicts,
      "2026-11-01",
      settings,
      { providerRowCount: 0, poolEstimate: 0, droppedCount: 0 },
    );
    expect(result).toEqual({
      sampleSize: 0,
      droppedCount: 0,
      providerRowCount: 0,
      poolEstimate: 0,
      medianRoleTenureMonths: null,
      roleTenureSampleSize: 0,
      feeders: [],
      feedersOmitted: 0,
      titles: [],
      titlesOmitted: 0,
      status: "thin",
    });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("carries the provider's counts and total", () => {
    const result = buildRoleTalentStudyResult(
      [person([])],
      noVerdicts,
      "2026-11-01",
      settings,
      { providerRowCount: 7, poolEstimate: 1234, droppedCount: 6 },
    );
    expect(result).toMatchObject({
      sampleSize: 1,
      providerRowCount: 7,
      droppedCount: 6,
      poolEstimate: 1234,
    });
  });

  it("measures months in the role from the start month to the first of the current month", () => {
    const at = (start: string | null) =>
      person([], {
        matching: job({ start: start === null ? null : date(start) }),
      });
    const result = build([
      at("2026-11"),
      at("2026-10"),
      at("2025-11-20"),
      at("2026-12"),
      at("2024"),
      at(null),
    ]);
    expect(result.roleTenureSampleSize).toBe(3);
    expect(result.medianRoleTenureMonths).toBe(1);
  });

  it("refuses a figures date that is not a day", () => {
    expect(() =>
      buildRoleTalentStudyResult([], noVerdicts, "2026-11", settings, context),
    ).toThrow(RangeError);
  });
});

describe("role study early joiner questions", () => {
  const today = "2026-11-30";
  const crustToMarket = new Map([
    ["1001", marketId(1)],
    ["1002", marketId(2)],
  ]);

  it("asks for each person with a start at a company that is a market company, with their index", () => {
    const eligible = [
      person([], { matching: job({ start: date("2024-03") }) }),
      person([], { matching: job({ start: null }) }),
      person([], {
        matching: job({ crustCompanyId: "1002", start: date("2020-05-17") }),
      }),
      person([], { matching: job({ crustCompanyId: "7777" }) }),
    ];
    expect(
      roleTalentEarlyJoinerQuestions(eligible, crustToMarket, today),
    ).toEqual([
      { personIndex: 0, marketCompanyId: marketId(1), start: date("2024-03") },
      {
        personIndex: 2,
        marketCompanyId: marketId(2),
        start: date("2020-05-17"),
      },
    ]);
  });

  it("does not ask when the start is after today, before 1900 or not a date", () => {
    const eligible = [
      person([], { matching: job({ start: date("2026-12") }) }),
      person([], { matching: job({ start: date("1899-12") }) }),
      person([], {
        matching: job({ start: { precision: "month", value: "2024-13" } }),
      }),
      person([], { matching: job({ start: date("2026-11") }) }),
      person([], { matching: job({ start: date("2024") }) }),
    ];
    expect(
      roleTalentEarlyJoinerQuestions(eligible, crustToMarket, today).map(
        (question) => question.personIndex,
      ),
    ).toEqual([3, 4]);
  });

  it("never asks more than the as of door answers in one batch", () => {
    const eligible = Array.from({ length: 600 }, () => person([]));
    expect(
      roleTalentEarlyJoinerQuestions(eligible, crustToMarket, today),
    ).toHaveLength(500);
  });

  it("reads only an answered yes or no as known", () => {
    expect(roleTalentEarlyJoinerVerdict({ status: "untracked" })).toBe(
      "unknown",
    );
    expect(
      roleTalentEarlyJoinerVerdict({
        status: "answered",
        trackingStatus: "tracked",
        start: date("2024-03"),
        answer: "yes",
        headcountPart: { verdict: "yes", reason: "x" } as never,
        roundPart: { verdict: "unknown" } as never,
      }),
    ).toBe("yes");
  });
});

describe("role study median", () => {
  it("is the middle value, the floor of the two middle values for an even count, and null when empty", () => {
    expect(roleTalentStudyMedian([])).toBeNull();
    expect(roleTalentStudyMedian([5])).toBe(5);
    expect(roleTalentStudyMedian([9, 1, 5])).toBe(5);
    expect(roleTalentStudyMedian([1, 2])).toBe(1);
    expect(roleTalentStudyMedian([4, 1, 2, 9])).toBe(3);
  });
});
