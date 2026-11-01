import { describe, expect, it, vi } from "vitest";

import type {
  SourcingChecklistRequirement,
  SourcingChecklistSpec,
} from "@provena/contracts";

import {
  projectSourcingChecklistScan,
  runSourcingChecklistEstimate,
  sourcingChecklistScanPageCap,
} from "../src/sourcing-chat-estimate.ts";
import type {
  CompanyFactsProviderPort,
  CompanyFactsView,
} from "../src/sourcing-company-facts.ts";
import type { SourcingPeoplePreviewPort } from "../src/sourcing-people-preview-port.ts";
import type { SourcingRunScanCompanyFactsStore } from "../src/sourcing-run-scan.ts";
import { compileSourcingSearch } from "../src/sourcing-search-compiler.ts";

const asOfDateUtc = "2026-01-01";

function requirement(
  overrides: Partial<SourcingChecklistRequirement> & { id: string },
): SourcingChecklistRequirement {
  return {
    label: "Requirement",
    rule: { kind: "promotion_count", min: 1, max: null },
    allowance: { min: null, max: null },
    origin: "agent",
    ...overrides,
  } as SourcingChecklistRequirement;
}

function checklistSpec(
  requirements: readonly SourcingChecklistRequirement[] = [],
  definitions: SourcingChecklistSpec["definitions"] = [],
): SourcingChecklistSpec {
  return {
    kind: "checklist",
    schemaVersion: 1,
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
    ranking: [],
    sort: "stable",
    requirements: [...requirements],
    definitions: [...definitions],
    notes: { assumptions: [], answers: [] },
  };
}

function compiledOf(spec: SourcingChecklistSpec) {
  const compiled = compileSourcingSearch(spec, { asOfDateUtc });
  if (!compiled.ok) throw new Error("expected a compilable spec");
  return compiled.value;
}

function rawProfile(
  employers: readonly Readonly<{ companyId: number; name: string }>[],
  personId: string,
  title = "Engineer",
  past: readonly Readonly<{ companyId: number; name: string }>[] = [],
) {
  return Object.freeze({
    basic_profile: Object.freeze({
      current_title: title,
      headline: "Engineer",
      location: "New York, NY",
      name: `Person ${personId}`,
    }),
    crustdata_person_id: personId,
    education: Object.freeze({ schools: Object.freeze([]) }),
    experience: Object.freeze({
      employment_details: Object.freeze({
        current: Object.freeze(
          employers.map((employer) =>
            Object.freeze({
              crustdata_company_id: employer.companyId,
              name: employer.name,
              start_date: "2024-01",
              title,
            }),
          ),
        ),
        past: Object.freeze(
          past.map((employer) =>
            Object.freeze({
              crustdata_company_id: employer.companyId,
              end_date: "2021-12",
              name: employer.name,
              start_date: "2018-01",
              title,
            }),
          ),
        ),
      }),
    }),
    professional_network: Object.freeze({}),
    social_handles: Object.freeze({
      professional_network_identifier: Object.freeze({
        profile_url: `https://www.linkedin.com/in/synthetic-${personId}`,
      }),
    }),
  });
}

function previewingPort(
  overrides: Partial<SourcingPeoplePreviewPort> = {},
): SourcingPeoplePreviewPort {
  return Object.freeze({
    provider: "crust" as const,
    previewPeople: vi.fn().mockResolvedValue({
      creditsUsedMilli: 3_000,
      dispatched: true,
      outcome: "accepted" as const,
      profiles: [rawProfile([{ companyId: 1, name: "Ramp" }], "p1")],
      remarks: [],
      totalCount: 18_500,
      totalCountRelation: null,
    }),
    ...overrides,
  });
}

function fakeCompanyFactsStore(
  initial: ReadonlyMap<string, CompanyFactsView> = new Map(),
): SourcingRunScanCompanyFactsStore & { snapshotCalls: number } {
  const cache = new Map(initial);
  const store = {
    admitCompanyFactFetch: async () => ({ outcome: "admitted" as const }),
    loadCompanyFacts: async (_provider: string, ids: readonly string[]) => {
      const result = new Map<string, CompanyFactsView>();
      for (const id of ids) {
        const value = cache.get(id);
        if (value !== undefined) result.set(id, value);
      }
      return result;
    },
    recordHistory: async () => undefined,
    recordSnapshots: async (params: {
      snapshots: readonly Readonly<{ providerCompanyId: string }>[];
    }) => {
      for (const snapshot of params.snapshots) {
        cache.set(snapshot.providerCompanyId, {
          acquisitionStatus: null,
          description: null,
          descriptionObservedAt: null,
          fundingRounds: [],
          growthPctTwelveMonthToday: 25,
          headcountTotal: null,
          history: [],
          historyStatus: "none",
          ipoOn: null,
          lastFundraiseOn: null,
          lastRoundType: null,
          provider: "crust",
          providerCompanyId: snapshot.providerCompanyId,
          snapshotObservedAt: "2026-01-01T00:00:00.000Z",
          totalInvestmentUsd: null,
          yearFounded: null,
        });
      }
      store.snapshotCalls += 1;
    },
    reserveHistory: async () => new Map(),
    reserveSnapshots: async (params: { companyIds: readonly string[] }) => {
      const outcomes = new Map<
        string,
        "fresh" | "pending_elsewhere" | "reserve"
      >();
      for (const id of params.companyIds) {
        outcomes.set(id, cache.has(id) ? "fresh" : "reserve");
      }
      return outcomes;
    },
    snapshotCalls: 0,
  };
  return store;
}

function fakeCompanyFactsProvider(): CompanyFactsProviderPort & {
  searchCalls: number;
  searchedIds: string[][];
} {
  const port = {
    enrich: async () => ({ creditsUsedMilli: 0, results: [] }),
    searchCalls: 0,
    async searchByIds(companyIds: readonly string[]) {
      port.searchCalls += 1;
      port.searchedIds.push([...companyIds]);
      return {
        creditsUsedMilli: companyIds.length * 30,
        results: companyIds.map((id) => ({
          acquisitionStatus: null,
          description: null,
          descriptionObservedAt: null,
          growthPctTwelveMonthToday: 25,
          headcountTotal: null,
          ipoOn: null,
          lastFundraiseOn: null,
          lastRoundType: null,
          name: null,
          provider: "crust" as const,
          providerCompanyId: id,
          totalInvestmentUsd: null,
          yearFounded: null,
        })),
      };
    },
    searchedIds: [] as string[][],
  };
  return port;
}

function fakeClock() {
  return {
    now: () => new Date("2026-01-01T00:00:00.000Z"),
    sleep: async () => undefined,
  };
}

describe("projectSourcingChecklistScan", () => {
  it("returns null for a zero rate", () => {
    expect(
      projectSourcingChecklistScan({
        companyCreditsPerPageMilli: 0,
        matchesPer100: 0,
        pageCreditsMilli: 3_000,
        requestedMatchCount: 50,
      }),
    ).toBeNull();
  });

  it("projects pages and credits from an observed rate", () => {
    const projection = projectSourcingChecklistScan({
      companyCreditsPerPageMilli: 0,
      matchesPer100: 24,
      pageCreditsMilli: 3_000,
      requestedMatchCount: 50,
    });
    expect(projection).toEqual({
      creditsMilli: 9_000,
      exceedsPageCap: false,
      pages: 3,
      requestedMatchCount: 50,
    });
  });

  it("caps at the S2 page cap and reports exceedsPageCap", () => {
    const projection = projectSourcingChecklistScan({
      companyCreditsPerPageMilli: 0,
      matchesPer100: 1,
      pageCreditsMilli: 3_000,
      requestedMatchCount: 200,
    });
    expect(sourcingChecklistScanPageCap).toBe(40);
    expect(projection?.pages).toBe(sourcingChecklistScanPageCap);
    expect(projection?.exceedsPageCap).toBe(true);
    expect(projection?.creditsMilli).toBe(sourcingChecklistScanPageCap * 3_000);
  });

  it("projects a 5% rate for 100 matches at twenty pages", () => {
    expect(
      projectSourcingChecklistScan({
        companyCreditsPerPageMilli: 0,
        matchesPer100: 5,
        pageCreditsMilli: 3_000,
        requestedMatchCount: 100,
      }),
    ).toEqual({
      creditsMilli: 60_000,
      exceedsPageCap: false,
      pages: 20,
      requestedMatchCount: 100,
    });
  });

  it("projects a 5% rate for 200 matches at forty pages without exceeding the page cap", () => {
    expect(
      projectSourcingChecklistScan({
        companyCreditsPerPageMilli: 0,
        matchesPer100: 5,
        pageCreditsMilli: 3_000,
        requestedMatchCount: 200,
      }),
    ).toEqual({
      creditsMilli: 120_000,
      exceedsPageCap: false,
      pages: 40,
      requestedMatchCount: 200,
    });
  });

  it("adds the company-facts per-page estimate into the projected spend", () => {
    const projection = projectSourcingChecklistScan({
      companyCreditsPerPageMilli: 500,
      matchesPer100: 50,
      pageCreditsMilli: 3_000,
      requestedMatchCount: 50,
    });
    expect(projection).toEqual({
      creditsMilli: 3_500,
      exceedsPageCap: false,
      pages: 1,
      requestedMatchCount: 50,
    });
  });
});

describe("runSourcingChecklistEstimate -- refusals", () => {
  it("refuses when the fixed people-page price already exceeds the ceiling", async () => {
    const spec = checklistSpec();
    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: 1_000,
      claimToken: "claim-1",
      clock: fakeClock(),
      compiled: compiledOf(spec),
      deadline: new Date("2026-01-01T00:05:00.000Z"),
      jobId: "11111111-1111-4111-8111-111111111111",
      ports: {
        companyFactsProvider: fakeCompanyFactsProvider(),
        companyFactsStore: fakeCompanyFactsStore(),
        preview: previewingPort(),
      },
      previewContext: {
        correlationId: "11111111-1111-4111-8111-111111111111",
        deadline: new Date("2026-01-01T00:05:00.000Z"),
      },
      spec,
    });
    expect(result.outcome).toBe("ceiling_too_small");
  });

  it("reports unavailable when the preview call itself fails", async () => {
    const spec = checklistSpec();
    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: 12_000,
      claimToken: "claim-1",
      clock: fakeClock(),
      compiled: compiledOf(spec),
      deadline: new Date("2026-01-01T00:05:00.000Z"),
      jobId: "11111111-1111-4111-8111-111111111111",
      ports: {
        companyFactsProvider: fakeCompanyFactsProvider(),
        companyFactsStore: fakeCompanyFactsStore(),
        preview: previewingPort({
          previewPeople: vi.fn().mockResolvedValue({
            creditsUsedMilli: null,
            dispatched: true,
            errorCode: "provider_unavailable",
            outcome: "failed",
          }),
        }),
      },
      previewContext: {
        correlationId: "11111111-1111-4111-8111-111111111111",
        deadline: new Date("2026-01-01T00:05:00.000Z"),
      },
      spec,
    });
    expect(result.outcome).toBe("unavailable");
  });
});

describe("runSourcingChecklistEstimate -- happy path", () => {
  it("evaluates the sample and reports match/near-miss/requirement counts with no company facts needed", async () => {
    const spec = checklistSpec([
      requirement({
        id: "worked-at-ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
      }),
    ]);
    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: 12_000,
      claimToken: "claim-1",
      clock: fakeClock(),
      compiled: compiledOf(spec),
      deadline: new Date("2026-01-01T00:05:00.000Z"),
      jobId: "11111111-1111-4111-8111-111111111111",
      ports: {
        companyFactsProvider: fakeCompanyFactsProvider(),
        companyFactsStore: fakeCompanyFactsStore(),
        preview: previewingPort(),
      },
      previewContext: {
        correlationId: "11111111-1111-4111-8111-111111111111",
        deadline: new Date("2026-01-01T00:05:00.000Z"),
      },
      spec,
    });
    expect(result.outcome).toBe("estimated");
    if (result.outcome !== "estimated") return;
    expect(result.estimate.matchCount).toBe(1);
    expect(result.estimate.nearMissCount).toBe(0);
    expect(result.estimate.sampleSize).toBe(1);
    expect(result.estimate.peopleCreditsMilli).toBe(3_000);
    expect(result.estimate.companyFacts).toEqual({
      cached: 0,
      fetched: 0,
      needed: 0,
      unfetched: 0,
    });
    expect(result.estimate.companyCreditsMilli).toBe(0);
    expect(result.estimate.requirementPassCounts).toEqual([
      { id: "worked-at-ramp", passedCount: 1 },
    ]);
    expect(result.estimate.totalCount).toBe(18_500);
    expect(result.estimate.projection).toEqual({
      creditsMilli: 3_000,
      exceedsPageCap: false,
      pages: 1,
      requestedMatchCount: 50,
    });
  });

  it("falls back to the conservative price when the provider reports no credits figure", async () => {
    const spec = checklistSpec();
    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: 12_000,
      claimToken: "claim-1",
      clock: fakeClock(),
      compiled: compiledOf(spec),
      deadline: new Date("2026-01-01T00:05:00.000Z"),
      jobId: "11111111-1111-4111-8111-111111111111",
      ports: {
        companyFactsProvider: fakeCompanyFactsProvider(),
        companyFactsStore: fakeCompanyFactsStore(),
        preview: previewingPort({
          previewPeople: vi.fn().mockResolvedValue({
            creditsUsedMilli: null,
            dispatched: true,
            outcome: "accepted" as const,
            // Empty, not just requirement-less: a checklist with zero
            // requirements would otherwise vacuously band every person a
            // Match, defeating the "zero matches -> no projection" case
            // this test exercises.
            profiles: [],
            remarks: [],
            totalCount: 0,
            totalCountRelation: null,
          }),
        }),
      },
      previewContext: {
        correlationId: "11111111-1111-4111-8111-111111111111",
        deadline: new Date("2026-01-01T00:05:00.000Z"),
      },
      spec,
    });
    expect(result.outcome).toBe("estimated");
    if (result.outcome !== "estimated") return;
    expect(result.estimate.peopleCreditsMilli).toBe(3_000);
    // Zero matches -> no projection.
    expect(result.estimate.projection).toBeNull();
  });
});

describe("runSourcingChecklistEstimate -- company-facts trimming", () => {
  function definitionSpec() {
    return checklistSpec(
      [
        requirement({
          id: "high-growth",
          rule: {
            kind: "employer_definition",
            minMonths: null,
            quantifier: "any",
            definitionId: "high-growth-def",
          },
          allowance: { min: null, max: null },
        }),
      ],
      [
        {
          id: "high-growth-def",
          kind: "company_class",
          name: "High growth",
          predicate: {
            foundedAfter: null,
            measured: "today",
            minHeadcountGrowthPctPerYear: 20,
            minTotalRaisedUsd: 20_000_000,
            notAcquired: true,
            notPublic: true,
            fundingStages: null,
            minHeadcount: null,
            maxHeadcount: null,
            raisedWithinMonths: null,
          },
        },
      ],
    );
  }

  it("fetches the most-frequent uncached employers first and never exceeds the ceiling", async () => {
    const spec = definitionSpec();
    // Five distinct employers across five sample people; employer 1 appears
    // in three profiles, employer 2 in two, the rest once each -- so the
    // trim, given a tight ceiling, should keep 1 and 2 first.
    const profiles = [
      rawProfile([{ companyId: 1, name: "A" }], "p1"),
      rawProfile([{ companyId: 1, name: "A" }], "p2"),
      rawProfile(
        [
          { companyId: 1, name: "A" },
          { companyId: 2, name: "B" },
        ],
        "p3",
      ),
      rawProfile([{ companyId: 2, name: "B" }], "p4"),
      rawProfile([{ companyId: 3, name: "C" }], "p5"),
      rawProfile([{ companyId: 4, name: "D" }], "p6"),
      rawProfile([{ companyId: 5, name: "E" }], "p7"),
    ];
    const provider = fakeCompanyFactsProvider();
    // Ceiling leaves only 2,000 milli-credits for company facts after the
    // people sample's own 3,000 -- at 30 milli-credits per snapshot, that
    // affords at most 66 companies, but the batching test below uses a
    // tighter ceiling to actually exercise the trim.
    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: 3_000 + 2 * 30,
      claimToken: "claim-1",
      clock: fakeClock(),
      compiled: compiledOf(spec),
      deadline: new Date("2026-01-01T00:05:00.000Z"),
      jobId: "11111111-1111-4111-8111-111111111111",
      ports: {
        companyFactsProvider: provider,
        companyFactsStore: fakeCompanyFactsStore(),
        preview: previewingPort({
          previewPeople: vi.fn().mockResolvedValue({
            creditsUsedMilli: 3_000,
            dispatched: true,
            outcome: "accepted" as const,
            profiles,
            remarks: [],
            totalCount: 500,
            totalCountRelation: null,
          }),
        }),
      },
      previewContext: {
        correlationId: "11111111-1111-4111-8111-111111111111",
        deadline: new Date("2026-01-01T00:05:00.000Z"),
      },
      spec,
    });
    expect(result.outcome).toBe("estimated");
    if (result.outcome !== "estimated") return;
    expect(result.estimate.companyFacts.needed).toBe(5);
    expect(result.estimate.companyFacts.cached).toBe(0);
    expect(result.estimate.companyFacts.fetched).toBe(2);
    expect(result.estimate.companyFacts.unfetched).toBe(3);
    expect(result.estimate.companyCreditsMilli).toBe(60);
    expect(
      result.estimate.peopleCreditsMilli + result.estimate.companyCreditsMilli,
    ).toBeLessThanOrEqual(3_000 + 2 * 30);
    // The two most frequent employers (1 and 2) were the ones fetched.
    const fetchedIds = provider.searchedIds.flat();
    expect(new Set(fetchedIds)).toEqual(new Set(["1", "2"]));
  });

  it("prices only the current employers under a current-quantifier definition", async () => {
    const anySpec = definitionSpec();
    const spec: SourcingChecklistSpec = {
      ...anySpec,
      requirements: anySpec.requirements.map((item) =>
        item.rule.kind === "employer_definition"
          ? { ...item, rule: { ...item.rule, quantifier: "current" as const } }
          : item,
      ),
    };
    // Three people, each with one current and two past employers: only the
    // three current ones are ever read, so only they are priced and fetched.
    const profiles = [
      rawProfile([{ companyId: 1, name: "A" }], "p1", "Engineer", [
        { companyId: 11, name: "A past one" },
        { companyId: 12, name: "A past two" },
      ]),
      rawProfile([{ companyId: 2, name: "B" }], "p2", "Engineer", [
        { companyId: 21, name: "B past one" },
        { companyId: 22, name: "B past two" },
      ]),
      rawProfile([{ companyId: 3, name: "C" }], "p3", "Engineer", [
        { companyId: 31, name: "C past one" },
        { companyId: 32, name: "C past two" },
      ]),
    ];
    const provider = fakeCompanyFactsProvider();
    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: 12_000,
      claimToken: "claim-1",
      clock: fakeClock(),
      compiled: compiledOf(spec),
      deadline: new Date("2026-01-01T00:05:00.000Z"),
      jobId: "11111111-1111-4111-8111-111111111111",
      ports: {
        companyFactsProvider: provider,
        companyFactsStore: fakeCompanyFactsStore(),
        preview: previewingPort({
          previewPeople: vi.fn().mockResolvedValue({
            creditsUsedMilli: 3_000,
            dispatched: true,
            outcome: "accepted" as const,
            profiles,
            remarks: [],
            totalCount: 300,
            totalCountRelation: null,
          }),
        }),
      },
      previewContext: {
        correlationId: "11111111-1111-4111-8111-111111111111",
        deadline: new Date("2026-01-01T00:05:00.000Z"),
      },
      spec,
    });
    expect(result.outcome).toBe("estimated");
    if (result.outcome !== "estimated") return;
    expect(result.estimate.companyFacts).toEqual({
      cached: 0,
      fetched: 3,
      needed: 3,
      unfetched: 0,
    });
    expect(provider.searchedIds.flat().sort()).toEqual(["1", "2", "3"]);
    expect(result.estimate.companyCreditsMilli).toBe(90);
  });

  it("prices only the employers of rows the definition can still decide", async () => {
    const spec = {
      ...definitionSpec(),
      requirements: [
        ...definitionSpec().requirements,
        requirement({
          id: "director",
          rule: { kind: "title_held", scope: "any", values: ["Director"] },
        }),
      ],
    } as SourcingChecklistSpec;
    // Only the director can still be rescued by the definition; the two
    // engineers already fail the title, so their employers cost nothing.
    const profiles = [
      rawProfile([{ companyId: 1, name: "A" }], "p1", "Director"),
      rawProfile([{ companyId: 2, name: "B" }], "p2"),
      rawProfile([{ companyId: 3, name: "C" }], "p3"),
    ];
    const provider = fakeCompanyFactsProvider();
    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: 12_000,
      claimToken: "claim-1",
      clock: fakeClock(),
      compiled: compiledOf(spec),
      deadline: new Date("2026-01-01T00:05:00.000Z"),
      jobId: "11111111-1111-4111-8111-111111111111",
      ports: {
        companyFactsProvider: provider,
        companyFactsStore: fakeCompanyFactsStore(),
        preview: previewingPort({
          previewPeople: vi.fn().mockResolvedValue({
            creditsUsedMilli: 3_000,
            dispatched: true,
            outcome: "accepted" as const,
            profiles,
            remarks: [],
            totalCount: 300,
            totalCountRelation: null,
          }),
        }),
      },
      previewContext: {
        correlationId: "11111111-1111-4111-8111-111111111111",
        deadline: new Date("2026-01-01T00:05:00.000Z"),
      },
      spec,
    });
    expect(result.outcome).toBe("estimated");
    if (result.outcome !== "estimated") return;
    expect(result.estimate.companyFacts).toEqual({
      cached: 0,
      fetched: 1,
      needed: 1,
      unfetched: 0,
    });
    expect(provider.searchedIds.flat()).toEqual(["1"]);
    expect(result.estimate.companyCreditsMilli).toBe(30);
  });

  it("counts an already-cached employer without spending a credit on it", async () => {
    const spec = definitionSpec();
    const store = fakeCompanyFactsStore(
      new Map([
        [
          "1",
          {
            acquisitionStatus: null,
            description: null,
            descriptionObservedAt: null,
            fundingRounds: [],
            growthPctTwelveMonthToday: 25,
            headcountTotal: null,
            history: [],
            historyStatus: "none",
            ipoOn: null,
            lastFundraiseOn: null,
            lastRoundType: null,
            provider: "crust" as const,
            providerCompanyId: "1",
            snapshotObservedAt: "2025-12-01T00:00:00.000Z",
            totalInvestmentUsd: null,
            yearFounded: null,
          },
        ],
      ]),
    );
    const provider = fakeCompanyFactsProvider();
    const result = await runSourcingChecklistEstimate({
      asOfDateUtc,
      ceilingMilli: 12_000,
      claimToken: "claim-1",
      clock: fakeClock(),
      compiled: compiledOf(spec),
      deadline: new Date("2026-01-01T00:05:00.000Z"),
      jobId: "11111111-1111-4111-8111-111111111111",
      ports: {
        companyFactsProvider: provider,
        companyFactsStore: store,
        preview: previewingPort({
          previewPeople: vi.fn().mockResolvedValue({
            creditsUsedMilli: 3_000,
            dispatched: true,
            outcome: "accepted" as const,
            profiles: [rawProfile([{ companyId: 1, name: "Ramp" }], "p1")],
            remarks: [],
            totalCount: 100,
            totalCountRelation: null,
          }),
        }),
      },
      previewContext: {
        correlationId: "11111111-1111-4111-8111-111111111111",
        deadline: new Date("2026-01-01T00:05:00.000Z"),
      },
      spec,
    });
    expect(result.outcome).toBe("estimated");
    if (result.outcome !== "estimated") return;
    expect(result.estimate.companyFacts).toEqual({
      cached: 1,
      fetched: 0,
      needed: 1,
      unfetched: 0,
    });
    expect(result.estimate.companyCreditsMilli).toBe(0);
    expect(provider.searchCalls).toBe(0);
  });

  describe("a raised-within milestone (PRO-317)", () => {
    function milestoneSpec() {
      const base = definitionSpec();
      return {
        ...base,
        definitions: [
          {
            ...base.definitions[0]!,
            predicate: {
              ...base.definitions[0]!.predicate,
              fundingStages: ["series_c" as const],
              minHeadcountGrowthPctPerYear: 0,
              minTotalRaisedUsd: 0,
              raisedWithinMonths: 12,
            },
          },
        ],
      } as SourcingChecklistSpec;
    }

    async function estimateWith(view: CompanyFactsView) {
      const spec = milestoneSpec();
      const enrich = vi.fn(async () => ({ creditsUsedMilli: 0, results: [] }));
      const provider = { ...fakeCompanyFactsProvider(), enrich };
      const result = await runSourcingChecklistEstimate({
        asOfDateUtc,
        ceilingMilli: 12_000,
        claimToken: "claim-1",
        clock: fakeClock(),
        compiled: compiledOf(spec),
        deadline: new Date("2026-01-01T00:05:00.000Z"),
        jobId: "11111111-1111-4111-8111-111111111111",
        ports: {
          companyFactsProvider: provider,
          companyFactsStore: fakeCompanyFactsStore(new Map([["1", view]])),
          preview: previewingPort({
            previewPeople: vi.fn().mockResolvedValue({
              creditsUsedMilli: 3_000,
              dispatched: true,
              outcome: "accepted" as const,
              profiles: [rawProfile([{ companyId: 1, name: "Ramp" }], "p1")],
              remarks: [],
              totalCount: 100,
              totalCountRelation: null,
            }),
          }),
        },
        previewContext: {
          correlationId: "11111111-1111-4111-8111-111111111111",
          deadline: new Date("2026-01-01T00:05:00.000Z"),
        },
        spec,
      });
      return { enrich, result };
    }

    const snapshot = (
      overrides: Partial<CompanyFactsView>,
    ): CompanyFactsView => ({
      acquisitionStatus: null,
      description: null,
      descriptionObservedAt: null,
      fundingRounds: [],
      growthPctTwelveMonthToday: 25,
      headcountTotal: null,
      history: [],
      historyStatus: "none",
      ipoOn: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      provider: "crust",
      providerCompanyId: "1",
      snapshotObservedAt: "2025-12-01T00:00:00.000Z",
      totalInvestmentUsd: null,
      yearFounded: null,
      ...overrides,
    });

    it("counts a snapshot the cache cannot settle as a near miss and buys no history", async () => {
      const { enrich, result } = await estimateWith(
        snapshot({ lastFundraiseOn: "2025-06-15", lastRoundType: "series_d" }),
      );
      expect(result.outcome).toBe("estimated");
      if (result.outcome !== "estimated") return;
      expect(enrich).not.toHaveBeenCalled();
      expect(result.estimate.matchCount).toBe(0);
      expect(result.estimate.nearMissCount).toBe(1);
    });

    it("counts a wanted round in the window as a match", async () => {
      const { enrich, result } = await estimateWith(
        snapshot({ lastFundraiseOn: "2025-06-15", lastRoundType: "series_c" }),
      );
      expect(result.outcome).toBe("estimated");
      if (result.outcome !== "estimated") return;
      expect(enrich).not.toHaveBeenCalled();
      expect(result.estimate.matchCount).toBe(1);
    });
  });
});
