import { describe, expect, it, vi } from "vitest";

import { sourcingRunDefaultCreditCapMilli } from "@provena/contracts";

import {
  runSourcingScanPage,
  type SourcingRunScanCompanyFactsPorts,
  type SourcingRunScanPort,
} from "../src/sourcing-run-scan.ts";
import type {
  SourcingRunSearchOutcome,
  SourcingRunSearchPort,
} from "../src/sourcing-run-search-port.ts";
import type {
  CompanyFactsAdmitOutcome,
  CompanyFactsReserveOutcome,
  CompanyFactsView,
} from "../src/sourcing-company-facts.ts";

const ids = Object.freeze({
  claim: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  page: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  run: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
});

const validSpec = Object.freeze({
  definitions: [] as const,
  filters: [
    {
      companyIds: null,
      field: "current_title" as const,
      max: null,
      min: null,
      mode: "include" as const,
      radiusKm: null,
      values: ["Founding Account Executive"],
    },
  ],
  kind: "checklist" as const,
  notes: { answers: [], assumptions: [] },
  ranking: [],
  requirements: [
    {
      allowance: { max: null, min: null },
      id: "r1",
      label: "Held a founding title",
      origin: "member" as const,
      rule: {
        kind: "title_held" as const,
        scope: "any" as const,
        values: ["Founding Account Executive"],
      },
    },
  ],
  schemaVersion: 1 as const,
  sort: "stable" as const,
});

const pageClaim = Object.freeze({
  claimToken: ids.claim,
  companyId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  cursorIn: null,
  jobId: ids.job,
  outcome: "page" as const,
  pageId: ids.page,
  pageOrdinal: 3,
  pageSize: 100,
  remainingCostMicroUsd: null,
  remainingCreditMilli: 30_000 as number,
  roleId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  runId: ids.run,
  specJson: validSpec,
  variant: null,
});

function fakePort(
  overrides: Partial<SourcingRunScanPort> = {},
): SourcingRunScanPort {
  return {
    claimSourcingScanPage: vi.fn(),
    completeSourcingRun: vi.fn(),
    deadLetterSourcingScan: vi.fn(),
    markSourcingScanPageDispatched: vi.fn(),
    persistSourcingRunChunk: vi.fn(),
    recordCompanyCreditsUsed: vi.fn(),
    settleSourcingScanPage: vi.fn(),
    ...overrides,
  };
}

function fakeSearch(outcome: SourcingRunSearchOutcome): SourcingRunSearchPort {
  return {
    provider: "crust",
    search: vi.fn().mockResolvedValue(outcome),
  };
}

const acceptedProfile = Object.freeze({
  basic_profile: Object.freeze({
    current_title: "Founding Account Executive",
    headline: "Sales @ Ramp",
    name: "Jane Doe",
  }),
  crustdata_person_id: "crust-scan-1",
  education: Object.freeze({ schools: Object.freeze([]) }),
  experience: Object.freeze({
    employment_details: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          crustdata_company_id: 1,
          end_date: null,
          name: "Ramp",
          start_date: "2022-01-01T00:00:00",
          title: "Founding Account Executive",
        }),
      ]),
      past: Object.freeze([]),
    }),
  }),
  professional_network: Object.freeze({}),
  social_handles: Object.freeze({
    professional_network_identifier: Object.freeze({
      profile_url: "https://www.linkedin.com/in/jane-doe-scan",
    }),
  }),
});

const clock = { now: () => new Date("2026-09-26T00:00:00.000Z") };

describe("runSourcingScanPage", () => {
  it("returns a waiting outcome with only the timestamp, calling nothing else", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue({
        nextEligibleAt: "2026-09-26T00:00:02.000Z",
        outcome: "waiting",
      }),
    });
    const search = fakeSearch({
      dispatched: true,
      metadata: { creditsUsedMilli: null },
      outcome: "accepted",
      cursorState: "unreported",
      nextCursor: null,
      profiles: [],
      totalCount: null,
    });
    const result = await runSourcingScanPage(port, search, ids.job, 3, clock);
    expect(result).toEqual({
      nextEligibleAt: "2026-09-26T00:00:02.000Z",
      outcome: "waiting",
    });
    expect(search.search).not.toHaveBeenCalled();
    expect(port.settleSourcingScanPage).not.toHaveBeenCalled();
  });

  it.each([
    ["already_persisted", "continue"],
    ["ambiguous", "failed"],
  ] as const)(
    "maps claim outcome %s to %s without touching search",
    async (claimOutcome, expectedOutcome) => {
      const port = fakePort({
        claimSourcingScanPage: vi
          .fn()
          .mockResolvedValue({ outcome: claimOutcome }),
      });
      const search = fakeSearch({
        dispatched: true,
        metadata: { creditsUsedMilli: null },
        outcome: "accepted",
        cursorState: "unreported",
        nextCursor: null,
        profiles: [],
        totalCount: null,
      });
      const result = await runSourcingScanPage(port, search, ids.job, 3, clock);
      expect(result).toEqual({ outcome: expectedOutcome });
      expect(search.search).not.toHaveBeenCalled();
    },
  );

  it.each([
    "not_found",
    "already_settled",
    "role_inactive",
    "requester_inactive",
  ] as const)(
    "passes a claim-settled outcome %s straight through",
    async (outcome) => {
      const port = fakePort({
        claimSourcingScanPage: vi.fn().mockResolvedValue({ outcome }),
      });
      const search = fakeSearch({
        dispatched: true,
        metadata: { creditsUsedMilli: null },
        outcome: "accepted",
        cursorState: "unreported",
        nextCursor: null,
        profiles: [],
        totalCount: null,
      });
      const result = await runSourcingScanPage(port, search, ids.job, 1, clock);
      expect(result).toEqual({ outcome });
    },
  );

  it("completes the run when the claim itself decides to stop", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue({
        claimToken: ids.claim,
        jobId: ids.job,
        outcome: "stop",
        runId: ids.run,
        stopReason: "pool_exhausted",
      }),
      completeSourcingRun: vi.fn().mockResolvedValue({
        netNewCount: 3,
        outcome: "completed",
        runId: ids.run,
      }),
    });
    const search = fakeSearch({
      dispatched: true,
      metadata: { creditsUsedMilli: null },
      outcome: "accepted",
      cursorState: "unreported",
      nextCursor: null,
      profiles: [],
      totalCount: null,
    });
    const result = await runSourcingScanPage(port, search, ids.job, 3, clock);
    expect(result).toEqual({
      outcome: "completed",
      runId: ids.run,
      stopReason: "pool_exhausted",
    });
    expect(port.completeSourcingRun).toHaveBeenCalledWith({
      claimToken: ids.claim,
      creditsUsedMilli: null,
      jobId: ids.job,
      quarantinedCount: 0,
      returnedCount: 0,
      stopReason: "pool_exhausted",
    });
    expect(search.search).not.toHaveBeenCalled();
  });

  it("reports role_inactive when completion finds the Role has gone inactive", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue({
        claimToken: ids.claim,
        jobId: ids.job,
        outcome: "stop",
        runId: ids.run,
        stopReason: "target_reached",
      }),
      completeSourcingRun: vi.fn().mockResolvedValue({
        netNewCount: null,
        outcome: "role_inactive",
        runId: null,
      }),
    });
    const result = await runSourcingScanPage(
      port,
      fakeSearch({
        dispatched: true,
        metadata: { creditsUsedMilli: null },
        outcome: "accepted",
        cursorState: "unreported",
        nextCursor: null,
        profiles: [],
        totalCount: null,
      }),
      ids.job,
      3,
      clock,
    );
    expect(result).toEqual({ outcome: "role_inactive" });
  });

  it("settles a page failed when the pinned spec no longer compiles", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue({
        ...pageClaim,
        specJson: { not: "a valid spec" },
      }),
      settleSourcingScanPage: vi.fn().mockResolvedValue({
        hiddenCount: null,
        matchCount: null,
        nearMissCount: null,
        outcome: "failed",
        scannedCount: null,
      }),
    });
    const result = await runSourcingScanPage(
      port,
      fakeSearch({
        dispatched: true,
        metadata: { creditsUsedMilli: null },
        outcome: "accepted",
        cursorState: "unreported",
        nextCursor: null,
        profiles: [],
        totalCount: null,
      }),
      ids.job,
      3,
      clock,
    );
    expect(result).toEqual({ outcome: "failed" });
    expect(port.settleSourcingScanPage).toHaveBeenCalledWith(
      expect.objectContaining({
        failureCode: "sourcing_run_spec_invalid",
        outcome: "failed",
        pageId: ids.page,
      }),
    );
    expect(port.markSourcingScanPageDispatched).not.toHaveBeenCalled();
  });

  it("dispatches, searches with the offset providerRank/matchRank and settles persisted", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue(pageClaim),
      markSourcingScanPageDispatched: vi
        .fn()
        .mockResolvedValue({ outcome: "dispatched" }),
      persistSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: 1,
        runDuplicateCount: 0,
      }),
      settleSourcingScanPage: vi.fn().mockResolvedValue({
        hiddenCount: 0,
        matchCount: 1,
        nearMissCount: 0,
        outcome: "persisted",
        scannedCount: 1,
      }),
    });
    const search = fakeSearch({
      cursorState: "more_available",
      dispatched: true,
      metadata: { creditsUsedMilli: 1000 },
      nextCursor: "next-cursor",
      outcome: "accepted",
      profiles: [acceptedProfile],
      totalCount: 250,
    });

    const result = await runSourcingScanPage(port, search, ids.job, 3, clock);

    expect(result).toEqual({ outcome: "continue" });
    expect(port.markSourcingScanPageDispatched).toHaveBeenCalledWith({
      claimToken: ids.claim,
      jobId: ids.job,
      pageId: ids.page,
    });
    expect(search.search).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: null, limit: 100 }),
      expect.any(Object),
    );

    const chunkCall = vi.mocked(port.persistSourcingRunChunk).mock.calls[0]![0];
    expect(chunkCall.rows).toHaveLength(1);
    // ordinal 3, page size 100 -> firstProviderRank = 201, matchRank offset = 200.
    expect(chunkCall.rows[0]!.providerRank).toBe(201);
    expect(chunkCall.rows[0]!.matchRank).toBe(201);
    expect(chunkCall.rows[0]!.band).toBe("match");

    expect(port.settleSourcingScanPage).toHaveBeenCalledWith(
      expect.objectContaining({
        cursorOut: "next-cursor",
        cursorState: "more_available",
        outcome: "persisted",
        pageId: ids.page,
        poolTotalCount: 250,
        requirementPassCounts: [{ id: "r1", passedCount: 1 }],
        returnedCount: 1,
      }),
    );
  });

  // S5a (PRO-303): a continuation's claim pins pool_as_of_date -- the scan
  // worker must compile at that inherited date, not the clock's "today",
  // which would silently re-derive a different (and possibly narrower or
  // wider) date-dependent pool filter than the parent's own paged query.
  it("compiles at the claim's pinned poolAsOfDate rather than the clock's today", async () => {
    const pinnedSpec = Object.freeze({
      ...validSpec,
      filters: [
        {
          companyIds: null,
          field: "profile_updated_within" as const,
          max: 12,
          min: null,
          mode: "include" as const,
          radiusKm: null,
          values: null,
        },
      ],
    });
    const pinnedClaim = Object.freeze({
      ...pageClaim,
      poolAsOfDate: "2020-01-15",
      specJson: pinnedSpec,
    });
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue(pinnedClaim),
      markSourcingScanPageDispatched: vi
        .fn()
        .mockResolvedValue({ outcome: "dispatched" }),
      persistSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: 0,
        runDuplicateCount: 0,
      }),
      settleSourcingScanPage: vi.fn().mockResolvedValue({
        hiddenCount: 0,
        matchCount: 0,
        nearMissCount: 0,
        outcome: "persisted",
        scannedCount: 0,
      }),
    });
    const search = fakeSearch({
      cursorState: "provider_exhausted",
      dispatched: true,
      metadata: { creditsUsedMilli: 0 },
      nextCursor: null,
      outcome: "accepted",
      profiles: [],
      totalCount: 0,
    });
    // A "now" far from the pinned date: if the worker ever fell back to it,
    // the assertion below would see a wildly different computed date.
    const farFutureClock = {
      now: () => new Date("2030-06-01T00:00:00.000Z"),
    };

    await runSourcingScanPage(port, search, ids.job, 3, farFutureClock);

    const searchCall = vi.mocked(search.search).mock.calls[0]![0];
    // 12 months before 2020-01-15 is 2019-01-15 -- the pinned date's own
    // arithmetic, never the far-future clock's.
    expect(JSON.stringify(searchCall)).toContain("2019-01-15");
    expect(JSON.stringify(searchCall)).not.toContain("2029-");
    expect(JSON.stringify(searchCall)).not.toContain("2030-");
  });

  // S3 (PRO-302): `runSourcingScanPage` wires `ensureCompanyFacts` into the
  // page loop for a spec with an `employer_definition` requirement, threads
  // the loaded facts into the evaluator and records spent company credits
  // through the port's own separate door.
  describe("company facts (S3, PRO-302)", () => {
    const companyFactsSpec = Object.freeze({
      ...validSpec,
      definitions: Object.freeze([
        Object.freeze({
          id: "hg",
          kind: "company_class" as const,
          name: "High growth",
          predicate: Object.freeze({
            foundedAfter: null,
            measured: "today" as const,
            minHeadcountGrowthPctPerYear: 10,
            minTotalRaisedUsd: 0,
            notAcquired: false,
            notPublic: false,
          }),
        }),
      ]),
      requirements: Object.freeze([
        Object.freeze({
          allowance: { max: null, min: 10 },
          id: "high-growth",
          label: "Worked at a high-growth company",
          origin: "member" as const,
          rule: Object.freeze({
            kind: "employer_definition" as const,
            definitionId: "hg",
            quantifier: "any" as const,
          }),
        }),
      ]),
    });

    const companyFactsPageClaim = Object.freeze({
      ...pageClaim,
      specJson: companyFactsSpec,
    });

    function fakeCompanyFacts(
      overrides: Partial<{
        readonly loaded: CompanyFactsView;
        readonly searchCreditsUsedMilli: number | null;
      }> = {},
    ): SourcingRunScanCompanyFactsPorts & {
      readonly store: {
        readonly admitCompanyFactFetch: ReturnType<typeof vi.fn>;
        readonly loadCompanyFacts: ReturnType<typeof vi.fn>;
        readonly recordSnapshots: ReturnType<typeof vi.fn>;
        readonly reserveHistory: ReturnType<typeof vi.fn>;
        readonly reserveSnapshots: ReturnType<typeof vi.fn>;
      };
      readonly provider: {
        readonly enrich: ReturnType<typeof vi.fn>;
        readonly searchByIds: ReturnType<typeof vi.fn>;
      };
    } {
      const loaded: CompanyFactsView =
        overrides.loaded ??
        Object.freeze({
          acquisitionStatus: null,
          description: null,
          descriptionObservedAt: null,
          fundingRounds: [],
          growthPctTwelveMonthToday: 25,
          headcountTotal: null,
          history: Object.freeze([]),
          historyStatus: "none" as const,
          ipoOn: null,
          lastFundraiseOn: null,
          lastRoundType: null,
          provider: "crust" as const,
          providerCompanyId: "1",
          snapshotObservedAt: "2026-09-25T00:00:00.000Z",
          totalInvestmentUsd: null,
          yearFounded: null,
        });
      const admitOutcome: CompanyFactsAdmitOutcome = { outcome: "admitted" };
      // Every id the page asks for is reserved, loaded and fetched with the
      // same facts, at 30 milli-credits a snapshot unless the caller fixes the
      // search spend, so a test can see exactly which ids were requested.
      const store = {
        admitCompanyFactFetch: vi.fn().mockResolvedValue(admitOutcome),
        loadCompanyFacts: vi
          .fn()
          .mockImplementation(
            async (_provider: string, companyIds: readonly string[]) =>
              new Map(
                companyIds.map((id) => [
                  id,
                  Object.freeze({ ...loaded, providerCompanyId: id }),
                ]),
              ),
          ),
        recordHistory: vi.fn(),
        recordSnapshots: vi.fn().mockResolvedValue(undefined),
        reserveHistory: vi.fn().mockResolvedValue(new Map()),
        reserveSnapshots: vi
          .fn()
          .mockImplementation(
            async ({ companyIds }: { companyIds: readonly string[] }) =>
              new Map<string, CompanyFactsReserveOutcome>(
                companyIds.map((id) => [id, "reserve"]),
              ),
          ),
      };
      const provider = {
        enrich: vi.fn(),
        searchByIds: vi
          .fn()
          .mockImplementation(async (companyIds: readonly string[]) => ({
            creditsUsedMilli:
              overrides.searchCreditsUsedMilli === undefined
                ? 30 * companyIds.length
                : overrides.searchCreditsUsedMilli,
            results: companyIds.map((id) => ({
              acquisitionStatus: loaded.acquisitionStatus,
              description: null,
              descriptionObservedAt: null,
              growthPctTwelveMonthToday: loaded.growthPctTwelveMonthToday,
              headcountTotal: loaded.headcountTotal,
              ipoOn: loaded.ipoOn,
              lastFundraiseOn: loaded.lastFundraiseOn,
              lastRoundType: loaded.lastRoundType,
              name: null,
              provider: "crust" as const,
              providerCompanyId: id,
              totalInvestmentUsd: loaded.totalInvestmentUsd,
              yearFounded: loaded.yearFounded,
            })),
          })),
      };
      return {
        clock: {
          now: () => new Date("2026-09-26T00:00:00.000Z"),
          sleep: vi.fn(),
        },
        provider,
        store,
      };
    }

    it("fetches company facts, records credits and bands a passing definition", async () => {
      const companyFacts = fakeCompanyFacts();
      const port = fakePort({
        claimSourcingScanPage: vi.fn().mockResolvedValue(companyFactsPageClaim),
        markSourcingScanPageDispatched: vi
          .fn()
          .mockResolvedValue({ outcome: "dispatched" }),
        persistSourcingRunChunk: vi.fn().mockResolvedValue({
          identityConflictCount: 0,
          outcome: "persisted",
          persistedCount: 1,
          runDuplicateCount: 0,
        }),
        recordCompanyCreditsUsed: vi.fn().mockResolvedValue(true),
        settleSourcingScanPage: vi.fn().mockResolvedValue({
          hiddenCount: 0,
          matchCount: 1,
          nearMissCount: 0,
          outcome: "persisted",
          scannedCount: 1,
        }),
      });
      const search = fakeSearch({
        cursorState: "provider_exhausted",
        dispatched: true,
        metadata: { creditsUsedMilli: 1000 },
        nextCursor: null,
        outcome: "accepted",
        profiles: [acceptedProfile],
        totalCount: 1,
      });

      const result = await runSourcingScanPage(
        port,
        search,
        ids.job,
        3,
        clock,
        undefined,
        companyFacts,
      );

      expect(result).toEqual({ outcome: "continue" });
      expect(companyFacts.store.reserveSnapshots).toHaveBeenCalledWith({
        claimToken: ids.claim,
        companyIds: ["1"],
        jobId: ids.job,
        provider: "crust",
      });
      expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
      // The definition is measured "today", so no history is ever needed.
      expect(companyFacts.store.reserveHistory).not.toHaveBeenCalled();
      expect(companyFacts.provider.enrich).not.toHaveBeenCalled();
      expect(port.recordCompanyCreditsUsed).toHaveBeenCalledWith({
        claimToken: ids.claim,
        companyCreditsUsedMilli: 30,
        jobId: ids.job,
        pageId: ids.page,
      });

      const chunkCall = vi.mocked(port.persistSourcingRunChunk).mock
        .calls[0]![0];
      expect(chunkCall.rows[0]!.band).toBe("match");
      const requirement =
        chunkCall.rows[0]!.checklistEvidence!.requirements[0]!;
      expect(requirement.id).toBe("high-growth");
      expect(requirement.status).toBe("pass");
      expect(requirement.evidence).toMatchObject({
        definitionId: "hg",
        growthMeasured: "today",
        growthPctPerYear: 25,
      });
    });

    function persistedPagePort(claim: object) {
      return fakePort({
        claimSourcingScanPage: vi.fn().mockResolvedValue(claim),
        markSourcingScanPageDispatched: vi
          .fn()
          .mockResolvedValue({ outcome: "dispatched" }),
        persistSourcingRunChunk: vi.fn().mockResolvedValue({
          identityConflictCount: 0,
          outcome: "persisted",
          persistedCount: 1,
          runDuplicateCount: 0,
        }),
        recordCompanyCreditsUsed: vi.fn().mockResolvedValue(true),
        settleSourcingScanPage: vi.fn().mockResolvedValue({
          hiddenCount: 0,
          matchCount: 0,
          nearMissCount: 1,
          outcome: "persisted",
          scannedCount: 1,
        }),
      });
    }

    it("budgets company facts with the headroom left after this page's own search, never spending past it", async () => {
      const companyFacts = fakeCompanyFacts();
      // Nothing is fetched, so nothing is cached for the employer.
      companyFacts.store.loadCompanyFacts.mockResolvedValue(new Map());
      // 1,000 of search spend leaves 0 of the 1,000 headroom the claim
      // reported: one snapshot (worst case 30 milli) does not fit.
      const port = persistedPagePort({
        ...companyFactsPageClaim,
        remainingCreditMilli: 1_000,
      });
      const search = fakeSearch({
        cursorState: "more_available",
        dispatched: true,
        metadata: { creditsUsedMilli: 1_000 },
        nextCursor: "next-cursor",
        outcome: "accepted",
        profiles: [acceptedProfile],
        totalCount: 250,
      });

      const result = await runSourcingScanPage(
        port,
        search,
        ids.job,
        3,
        clock,
        undefined,
        companyFacts,
      );

      expect(result).toEqual({ outcome: "continue" });
      expect(companyFacts.provider.searchByIds).not.toHaveBeenCalled();
      expect(port.recordCompanyCreditsUsed).not.toHaveBeenCalled();
      // The unfetched employer stays unverified rather than failing the
      // page: the row is still evaluated and persisted, as a Near-miss.
      const chunkCall = vi.mocked(port.persistSourcingRunChunk).mock
        .calls[0]![0];
      expect(chunkCall.rows[0]!.band).toBe("near_miss");
      expect(
        chunkCall.rows[0]!.checklistEvidence!.requirements[0]!.status,
      ).toBe("unverified");
    });

    it("prices an unreported search at page size times 30 milli before budgeting company facts", async () => {
      const companyFacts = fakeCompanyFacts();
      // The provider never reported the 100-row search's cost, so 3,000
      // milli come off the 3,020 headroom: only 20 milli remain, below one
      // snapshot's 30 milli worst case.
      const port = persistedPagePort({
        ...companyFactsPageClaim,
        remainingCreditMilli: 3_020,
      });
      const search = fakeSearch({
        cursorState: "more_available",
        dispatched: true,
        metadata: { creditsUsedMilli: null },
        nextCursor: "next-cursor",
        outcome: "accepted",
        profiles: [acceptedProfile],
        totalCount: 250,
      });

      await runSourcingScanPage(
        port,
        search,
        ids.job,
        3,
        clock,
        undefined,
        companyFacts,
      );

      expect(companyFacts.provider.searchByIds).not.toHaveBeenCalled();
      expect(port.recordCompanyCreditsUsed).not.toHaveBeenCalled();
    });

    it("still fetches when the remaining headroom covers the worst case", async () => {
      const companyFacts = fakeCompanyFacts();
      const port = persistedPagePort({
        ...companyFactsPageClaim,
        remainingCreditMilli: 1_030,
      });
      const search = fakeSearch({
        cursorState: "more_available",
        dispatched: true,
        metadata: { creditsUsedMilli: 1_000 },
        nextCursor: "next-cursor",
        outcome: "accepted",
        profiles: [acceptedProfile],
        totalCount: 250,
      });

      await runSourcingScanPage(
        port,
        search,
        ids.job,
        3,
        clock,
        undefined,
        companyFacts,
      );

      expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
      expect(port.recordCompanyCreditsUsed).toHaveBeenCalledWith(
        expect.objectContaining({ companyCreditsUsedMilli: 30 }),
      );
    });

    function profileAt(
      personId: string,
      companyId: number,
      companyName: string,
      title: string,
      past: readonly Readonly<{ companyId: number; name: string }>[] = [],
    ) {
      return Object.freeze({
        ...acceptedProfile,
        basic_profile: Object.freeze({
          ...acceptedProfile.basic_profile,
          current_title: title,
        }),
        crustdata_person_id: personId,
        experience: Object.freeze({
          employment_details: Object.freeze({
            current: Object.freeze([
              Object.freeze({
                crustdata_company_id: companyId,
                end_date: null,
                name: companyName,
                start_date: "2022-01-01T00:00:00",
                title,
              }),
            ]),
            past: Object.freeze(
              past.map((employer) =>
                Object.freeze({
                  crustdata_company_id: employer.companyId,
                  end_date: "2021-12-01T00:00:00",
                  name: employer.name,
                  start_date: "2018-01-01T00:00:00",
                  title,
                }),
              ),
            ),
          }),
        }),
        social_handles: Object.freeze({
          professional_network_identifier: Object.freeze({
            profile_url: `https://www.linkedin.com/in/${personId}`,
          }),
        }),
      });
    }

    const definitionAndTitleSpec = Object.freeze({
      ...companyFactsSpec,
      requirements: Object.freeze([
        ...companyFactsSpec.requirements,
        Object.freeze({
          allowance: { max: null, min: null },
          id: "title",
          label: "Held a founding title",
          origin: "member" as const,
          rule: Object.freeze({
            kind: "title_held" as const,
            scope: "any" as const,
            values: Object.freeze(["Founding Account Executive"]),
          }),
        }),
      ]),
    });

    it("looks up company facts only for rows the definition can still decide", async () => {
      const companyFacts = fakeCompanyFacts();
      const port = persistedPagePort({
        ...companyFactsPageClaim,
        specJson: definitionAndTitleSpec,
      });
      const search = fakeSearch({
        cursorState: "provider_exhausted",
        dispatched: true,
        metadata: { creditsUsedMilli: 1_000 },
        nextCursor: null,
        outcome: "accepted",
        profiles: [
          // Passes the title, so the definition decides its band.
          profileAt("open", 1, "Ramp", "Founding Account Executive"),
          // Fails the title outright: hidden whatever its employer is worth.
          profileAt("hopeless", 2, "Beta", "Barista"),
        ],
        totalCount: 2,
      });

      await runSourcingScanPage(
        port,
        search,
        ids.job,
        3,
        clock,
        undefined,
        companyFacts,
      );

      expect(companyFacts.store.reserveSnapshots).toHaveBeenCalledWith({
        claimToken: ids.claim,
        companyIds: ["1"],
        jobId: ids.job,
        provider: "crust",
      });
      expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
      const bands = vi
        .mocked(port.persistSourcingRunChunk)
        .mock.calls[0]![0].rows.map((row) => row.band);
      expect(bands).toEqual(["match", "hidden"]);
    });

    it("looks up nothing when no row is left for the definition to decide", async () => {
      const companyFacts = fakeCompanyFacts();
      const port = persistedPagePort({
        ...companyFactsPageClaim,
        specJson: definitionAndTitleSpec,
      });
      const search = fakeSearch({
        cursorState: "provider_exhausted",
        dispatched: true,
        metadata: { creditsUsedMilli: 1_000 },
        nextCursor: null,
        outcome: "accepted",
        profiles: [profileAt("hopeless", 2, "Beta", "Barista")],
        totalCount: 1,
      });

      await runSourcingScanPage(
        port,
        search,
        ids.job,
        3,
        clock,
        undefined,
        companyFacts,
      );

      expect(companyFacts.store.reserveSnapshots).not.toHaveBeenCalled();
      expect(companyFacts.provider.searchByIds).not.toHaveBeenCalled();
      expect(port.recordCompanyCreditsUsed).not.toHaveBeenCalled();
    });

    describe("snapshots only for the employers the quantifier reads (PRO-324)", () => {
      const withQuantifier = (quantifier: "any" | "current" | "past") =>
        Object.freeze({
          ...companyFactsSpec,
          requirements: Object.freeze([
            Object.freeze({
              ...companyFactsSpec.requirements[0]!,
              rule: Object.freeze({
                kind: "employer_definition" as const,
                definitionId: "hg",
                quantifier,
              }),
            }),
          ]),
        });

      const twoPeople = Object.freeze([
        profileAt("p1", 1, "Ramp", "Founding Account Executive", [
          { companyId: 11, name: "Old One" },
        ]),
        profileAt("p2", 2, "Beta", "Founding Account Executive", [
          { companyId: 12, name: "Old Two" },
        ]),
      ]);

      async function runPage(
        spec: object,
        profiles: readonly object[] = twoPeople,
      ) {
        const companyFacts = fakeCompanyFacts();
        const port = persistedPagePort({
          ...companyFactsPageClaim,
          specJson: spec,
        });
        const search = fakeSearch({
          cursorState: "provider_exhausted",
          dispatched: true,
          metadata: { creditsUsedMilli: 1_000 },
          nextCursor: null,
          outcome: "accepted",
          profiles,
          totalCount: profiles.length,
        });
        await runSourcingScanPage(
          port,
          search,
          ids.job,
          3,
          clock,
          undefined,
          companyFacts,
        );
        return { companyFacts, port };
      }

      const bandsOf = (port: ReturnType<typeof persistedPagePort>) =>
        vi
          .mocked(port.persistSourcingRunChunk)
          .mock.calls[0]![0].rows.map((row) => row.band);

      it("fetches the current employers only under a current quantifier", async () => {
        const { companyFacts, port } = await runPage(withQuantifier("current"));

        expect(companyFacts.store.reserveSnapshots).toHaveBeenCalledWith({
          claimToken: ids.claim,
          companyIds: ["1", "2"],
          jobId: ids.job,
          provider: "crust",
        });
        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith([
          "1",
          "2",
        ]);
        expect(port.recordCompanyCreditsUsed).toHaveBeenCalledWith(
          expect.objectContaining({ companyCreditsUsedMilli: 60 }),
        );
        expect(bandsOf(port)).toEqual(["match", "match"]);
      });

      it("fetches the past employers only under a past quantifier", async () => {
        const { companyFacts, port } = await runPage(withQuantifier("past"));

        expect(companyFacts.store.reserveSnapshots).toHaveBeenCalledWith({
          claimToken: ids.claim,
          companyIds: ["11", "12"],
          jobId: ids.job,
          provider: "crust",
        });
        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith([
          "11",
          "12",
        ]);
        expect(bandsOf(port)).toEqual(["match", "match"]);
      });

      it("fetches every employer under an any quantifier", async () => {
        const { companyFacts } = await runPage(withQuantifier("any"));

        expect(companyFacts.store.reserveSnapshots).toHaveBeenCalledWith({
          claimToken: ids.claim,
          companyIds: ["1", "11", "12", "2"],
          jobId: ids.job,
          provider: "crust",
        });
        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith([
          "1",
          "11",
          "12",
          "2",
        ]);
      });

      it("fetches every employer under an employer_growth ranking, whatever the quantifier", async () => {
        const { companyFacts } = await runPage(
          Object.freeze({
            ...withQuantifier("current"),
            ranking: Object.freeze([
              Object.freeze({
                companyIds: null,
                kind: "signal" as const,
                max: null,
                min: null,
                signal: "employer_growth" as const,
                text: null,
                values: null,
                weight: "medium" as const,
              }),
            ]),
          }),
        );

        expect(companyFacts.store.reserveSnapshots).toHaveBeenCalledWith({
          claimToken: ids.claim,
          companyIds: ["1", "11", "12", "2"],
          jobId: ids.job,
          provider: "crust",
        });
      });

      it("fetches only the deciding row's current employer when another row fails the title", async () => {
        const { companyFacts, port } = await runPage(
          Object.freeze({
            ...definitionAndTitleSpec,
            requirements: Object.freeze([
              Object.freeze({
                ...definitionAndTitleSpec.requirements[0]!,
                rule: Object.freeze({
                  kind: "employer_definition" as const,
                  definitionId: "hg",
                  quantifier: "current" as const,
                }),
              }),
              definitionAndTitleSpec.requirements[1]!,
            ]),
          }),
          [
            profileAt("open", 1, "Ramp", "Founding Account Executive", [
              { companyId: 11, name: "Old One" },
            ]),
            profileAt("hopeless", 2, "Beta", "Barista", [
              { companyId: 12, name: "Old Two" },
            ]),
          ],
        );

        expect(companyFacts.store.reserveSnapshots).toHaveBeenCalledWith({
          claimToken: ids.claim,
          companyIds: ["1"],
          jobId: ids.job,
          provider: "crust",
        });
        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
        expect(bandsOf(port)).toEqual(["match", "hidden"]);
      });
    });

    describe("history budget", () => {
      const whileThereSpec = Object.freeze({
        ...companyFactsSpec,
        definitions: Object.freeze([
          Object.freeze({
            ...companyFactsSpec.definitions[0]!,
            predicate: Object.freeze({
              ...companyFactsSpec.definitions[0]!.predicate,
              measured: "while_there" as const,
            }),
          }),
        ]),
      });

      async function runAtOrdinal(
        pageOrdinal: number,
        remainingCreditMilli?: number,
      ) {
        const companyFacts = fakeCompanyFacts();
        const port = persistedPagePort({
          ...companyFactsPageClaim,
          pageOrdinal,
          ...(remainingCreditMilli === undefined
            ? {}
            : { remainingCreditMilli }),
          specJson: whileThereSpec,
        });
        const search = fakeSearch({
          cursorState: "more_available",
          dispatched: true,
          metadata: { creditsUsedMilli: 3_000 },
          nextCursor: "next-cursor",
          outcome: "accepted",
          profiles: [acceptedProfile],
          totalCount: 250,
        });
        await runSourcingScanPage(
          port,
          search,
          ids.job,
          pageOrdinal,
          clock,
          undefined,
          companyFacts,
        );
        return { companyFacts, port };
      }

      it("fetches snapshots but no history on the first page, which must keep the run's remaining searches funded", async () => {
        // 30,000 headroom - 3,000 search = 27,000, less than the 117,000 held
        // back for the thirty-nine further pages at 3,000 each.
        const { companyFacts, port } = await runAtOrdinal(1);

        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
        expect(companyFacts.store.reserveHistory).not.toHaveBeenCalled();
        expect(port.recordCompanyCreditsUsed).toHaveBeenCalledWith(
          expect.objectContaining({ companyCreditsUsedMilli: 30 }),
        );
      });

      it("keeps about 130 credits for history on the first page at the default cap", async () => {
        // 250,000 - 3,000 search - 30 snapshot - 117,000 reserve = 129,970.
        const { companyFacts } = await runAtOrdinal(
          1,
          sourcingRunDefaultCreditCapMilli,
        );

        expect(companyFacts.store.reserveHistory).toHaveBeenCalledWith(
          expect.objectContaining({ companyIds: ["1"] }),
        );
      });

      it("releases the surplus for history once fewer pages remain to fund", async () => {
        // On page 39 only one more page (3,000) must stay funded, leaving
        // 27,000 - 30 - 3,000 for history.
        const { companyFacts } = await runAtOrdinal(39);

        expect(companyFacts.store.reserveHistory).toHaveBeenCalledWith(
          expect.objectContaining({ companyIds: ["1"] }),
        );
      });
    });

    describe("stage and size definitions (PRO-311)", () => {
      function stageSpec(measured: "today" | "while_there") {
        return Object.freeze({
          ...companyFactsSpec,
          definitions: Object.freeze([
            Object.freeze({
              ...companyFactsSpec.definitions[0]!,
              predicate: Object.freeze({
                ...companyFactsSpec.definitions[0]!.predicate,
                fundingStages: Object.freeze(["series_c" as const]),
                measured,
                minHeadcountGrowthPctPerYear: 0,
              }),
            }),
          ]),
        });
      }

      // A last round dated after the stint began leaves the stage unreadable
      // without the round history.
      const laterRound: CompanyFactsView = Object.freeze({
        acquisitionStatus: null,
        description: null,
        descriptionObservedAt: null,
        fundingRounds: [],
        growthPctTwelveMonthToday: 25,
        headcountTotal: null,
        history: Object.freeze([]),
        historyStatus: "none" as const,
        ipoOn: null,
        lastFundraiseOn: "2025-02-15",
        lastRoundType: "series_e",
        provider: "crust" as const,
        providerCompanyId: "1",
        snapshotObservedAt: "2026-09-25T00:00:00.000Z",
        totalInvestmentUsd: null,
        yearFounded: null,
      });

      async function runStage(
        measured: "today" | "while_there",
        pageOrdinal: number,
      ) {
        const companyFacts = fakeCompanyFacts({ loaded: laterRound });
        const port = persistedPagePort({
          ...companyFactsPageClaim,
          pageOrdinal,
          specJson: stageSpec(measured),
        });
        const search = fakeSearch({
          cursorState: "more_available",
          dispatched: true,
          metadata: { creditsUsedMilli: 3_000 },
          nextCursor: "next-cursor",
          outcome: "accepted",
          profiles: [acceptedProfile],
          totalCount: 250,
        });
        await runSourcingScanPage(
          port,
          search,
          ids.job,
          pageOrdinal,
          clock,
          undefined,
          companyFacts,
        );
        return { companyFacts, port };
      }

      it("buys snapshots but no history when the reserve leaves no surplus, leaving the stage not known", async () => {
        const { companyFacts, port } = await runStage("while_there", 1);

        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
        expect(companyFacts.store.reserveHistory).not.toHaveBeenCalled();
        expect(companyFacts.provider.enrich).not.toHaveBeenCalled();
        expect(port.recordCompanyCreditsUsed).toHaveBeenCalledWith(
          expect.objectContaining({ companyCreditsUsedMilli: 30 }),
        );
        const row = vi.mocked(port.persistSourcingRunChunk).mock.calls[0]![0]
          .rows[0]!;
        expect(row.band).toBe("near_miss");
        expect(row.checklistEvidence!.requirements[0]!.status).toBe(
          "unverified",
        );
      });

      it("fetches a snapshot and never history for a today-measured definition", async () => {
        const { companyFacts } = await runStage("today", 39);

        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
        expect(companyFacts.store.reserveHistory).not.toHaveBeenCalled();
        expect(companyFacts.provider.enrich).not.toHaveBeenCalled();
      });

      it("never fetches more history than the claim's remaining credits leave room for", async () => {
        const companyIds = [1, 2, 3, 4, 5];
        const views = new Map(
          companyIds.map((id) => [
            String(id),
            { ...laterRound, providerCompanyId: String(id) },
          ]),
        );
        const store = {
          admitCompanyFactFetch: vi
            .fn()
            .mockResolvedValue({ outcome: "admitted" }),
          loadCompanyFacts: vi.fn().mockResolvedValue(views),
          recordHistory: vi.fn(),
          recordSnapshots: vi.fn().mockResolvedValue(undefined),
          reserveHistory: vi
            .fn()
            .mockImplementation(
              async (params: { companyIds: string[] }) =>
                new Map(
                  params.companyIds.map((id) => [id, "reserve" as const]),
                ),
            ),
          reserveSnapshots: vi
            .fn()
            .mockResolvedValue(
              new Map(companyIds.map((id) => [String(id), "reserve" as const])),
            ),
        };
        const provider = {
          enrich: vi.fn().mockImplementation(async (batch: string[]) => ({
            creditsUsedMilli: batch.length * 2_000,
            results: batch.map((id) => ({
              history: [],
              providerCompanyId: id,
              rounds: [],
            })),
          })),
          searchByIds: vi.fn().mockImplementation(async (batch: string[]) => ({
            creditsUsedMilli: batch.length * 30,
            results: [],
          })),
        };
        // 3,000 search + 150 snapshots + room for exactly two histories.
        const remainingCreditMilli = 3_000 + 150 + 2 * 2_000;
        const port = persistedPagePort({
          ...companyFactsPageClaim,
          pageOrdinal: 40,
          remainingCreditMilli,
          specJson: stageSpec("while_there"),
        });
        const search = fakeSearch({
          cursorState: "more_available",
          dispatched: true,
          metadata: { creditsUsedMilli: 3_000 },
          nextCursor: "next-cursor",
          outcome: "accepted",
          profiles: companyIds.map((id) =>
            profileAt(
              `person-${String(id)}`,
              id,
              `Employer ${String(id)}`,
              "Founding Account Executive",
            ),
          ),
          totalCount: 250,
        });

        await runSourcingScanPage(port, search, ids.job, 40, clock, undefined, {
          clock: {
            now: () => new Date("2026-09-26T00:00:00.000Z"),
            sleep: vi.fn(),
          },
          provider,
          store,
        });

        const enriched = provider.enrich.mock.calls.flatMap(
          (call) => call[0] as string[],
        );
        expect(enriched).toHaveLength(2);
        const recorded = vi
          .mocked(port.recordCompanyCreditsUsed)
          .mock.calls.reduce(
            (total, call) => total + call[0].companyCreditsUsedMilli,
            0,
          );
        expect(3_000 + recorded).toBeLessThanOrEqual(remainingCreditMilli);
      });
    });

    describe("raised-within definitions (PRO-317)", () => {
      // The clock is 2026-09-26: the window runs from 2025-09-26.
      const milestoneSpec = Object.freeze({
        ...companyFactsSpec,
        definitions: Object.freeze([
          Object.freeze({
            ...companyFactsSpec.definitions[0]!,
            predicate: Object.freeze({
              ...companyFactsSpec.definitions[0]!.predicate,
              fundingStages: Object.freeze(["series_c" as const]),
              measured: "today" as const,
              minHeadcountGrowthPctPerYear: 0,
              raisedWithinMonths: 12,
            }),
          }),
        ]),
      });

      const baseView: CompanyFactsView = Object.freeze({
        acquisitionStatus: null,
        description: null,
        descriptionObservedAt: null,
        fundingRounds: [],
        growthPctTwelveMonthToday: 25,
        headcountTotal: null,
        history: Object.freeze([]),
        historyStatus: "none" as const,
        ipoOn: null,
        lastFundraiseOn: null,
        lastRoundType: null,
        provider: "crust" as const,
        providerCompanyId: "1",
        snapshotObservedAt: "2026-09-25T00:00:00.000Z",
        totalInvestmentUsd: null,
        yearFounded: null,
      });
      // A later-stage last round: the snapshot cannot say whether a Series C
      // was raised in the window, so the round history is worth buying.
      const laterStage: CompanyFactsView = Object.freeze({
        ...baseView,
        lastFundraiseOn: "2026-06-15",
        lastRoundType: "series_e",
      });

      function claimAt(pageOrdinal: number) {
        return persistedPagePort({
          ...companyFactsPageClaim,
          pageOrdinal,
          specJson: milestoneSpec,
        });
      }

      function onePersonSearch() {
        return fakeSearch({
          cursorState: "more_available",
          dispatched: true,
          metadata: { creditsUsedMilli: 3_000 },
          nextCursor: "next-cursor",
          outcome: "accepted",
          profiles: [acceptedProfile],
          totalCount: 250,
        });
      }

      it("plans no history for an employer with no funding record", async () => {
        const companyFacts = fakeCompanyFacts();
        const port = claimAt(40);

        await runSourcingScanPage(
          port,
          onePersonSearch(),
          ids.job,
          40,
          clock,
          undefined,
          companyFacts,
        );

        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
        expect(companyFacts.store.reserveHistory).not.toHaveBeenCalled();
        expect(companyFacts.provider.enrich).not.toHaveBeenCalled();
        expect(port.recordCompanyCreditsUsed).toHaveBeenCalledWith(
          expect.objectContaining({ companyCreditsUsedMilli: 30 }),
        );
        const row = vi.mocked(port.persistSourcingRunChunk).mock.calls[0]![0]
          .rows[0]!;
        expect(row.band).toBe("near_miss");
        expect(row.checklistEvidence!.requirements[0]!.status).toBe(
          "unverified",
        );
      });

      it("buys history for a later-stage last round and decides on it", async () => {
        const companyFacts = fakeCompanyFacts({ loaded: laterStage });
        companyFacts.store.loadCompanyFacts
          .mockResolvedValueOnce(new Map([["1", laterStage]]))
          .mockResolvedValueOnce(
            new Map([
              [
                "1",
                {
                  ...laterStage,
                  fundingRounds: [
                    {
                      amountUsd: null,
                      announcedOn: "2026-02-15",
                      roundType: "series_c",
                    },
                    {
                      amountUsd: null,
                      announcedOn: "2026-06-15",
                      roundType: "series_e",
                    },
                  ],
                  historyStatus: "complete" as const,
                },
              ],
            ]),
          );
        companyFacts.store.reserveHistory.mockResolvedValue(
          new Map([["1", "reserve"]]),
        );
        companyFacts.provider.enrich.mockResolvedValue({
          creditsUsedMilli: 2_000,
          results: [{ history: [], providerCompanyId: "1", rounds: [] }],
        });
        const port = claimAt(40);

        await runSourcingScanPage(
          port,
          onePersonSearch(),
          ids.job,
          40,
          clock,
          undefined,
          companyFacts,
        );

        expect(companyFacts.provider.enrich).toHaveBeenCalledWith(["1"]);
        const row = vi.mocked(port.persistSourcingRunChunk).mock.calls[0]![0]
          .rows[0]!;
        expect(row.band).toBe("match");
        const evidence = row.checklistEvidence!.requirements[0]!.evidence;
        expect(evidence.companyRoundOn).toBe("2026-02-15");
        expect(evidence.companyStage).toBe("series_c");
        expect(evidence.stageMeasured).toBeNull();
      });

      it("keeps the reserve on a full first page", async () => {
        const companyFacts = fakeCompanyFacts({ loaded: laterStage });
        const port = claimAt(1);

        await runSourcingScanPage(
          port,
          onePersonSearch(),
          ids.job,
          1,
          clock,
          undefined,
          companyFacts,
        );

        expect(companyFacts.provider.searchByIds).toHaveBeenCalledWith(["1"]);
        expect(companyFacts.store.reserveHistory).not.toHaveBeenCalled();
        expect(companyFacts.provider.enrich).not.toHaveBeenCalled();
        const row = vi.mocked(port.persistSourcingRunChunk).mock.calls[0]![0]
          .rows[0]!;
        expect(row.checklistEvidence!.requirements[0]!.status).toBe(
          "unverified",
        );
      });

      it("the cap holds: a milestone never fetches more history than the remaining credits leave room for", async () => {
        const companyIds = [1, 2, 3, 4, 5];
        const views = new Map(
          companyIds.map((id) => [
            String(id),
            { ...laterStage, providerCompanyId: String(id) },
          ]),
        );
        const store = {
          admitCompanyFactFetch: vi
            .fn()
            .mockResolvedValue({ outcome: "admitted" }),
          loadCompanyFacts: vi.fn().mockResolvedValue(views),
          recordHistory: vi.fn(),
          recordSnapshots: vi.fn().mockResolvedValue(undefined),
          reserveHistory: vi
            .fn()
            .mockImplementation(
              async (params: { companyIds: string[] }) =>
                new Map(
                  params.companyIds.map((id) => [id, "reserve" as const]),
                ),
            ),
          reserveSnapshots: vi
            .fn()
            .mockResolvedValue(
              new Map(companyIds.map((id) => [String(id), "reserve" as const])),
            ),
        };
        const provider = {
          enrich: vi.fn().mockImplementation(async (batch: string[]) => ({
            creditsUsedMilli: batch.length * 2_000,
            results: batch.map((id) => ({
              history: [],
              providerCompanyId: id,
              rounds: [],
            })),
          })),
          searchByIds: vi.fn().mockImplementation(async (batch: string[]) => ({
            creditsUsedMilli: batch.length * 30,
            results: [],
          })),
        };
        // 3,000 search + 150 snapshots + room for exactly two histories.
        const remainingCreditMilli = 3_000 + 150 + 2 * 2_000;
        const port = persistedPagePort({
          ...companyFactsPageClaim,
          pageOrdinal: 40,
          remainingCreditMilli,
          specJson: milestoneSpec,
        });
        const search = fakeSearch({
          cursorState: "more_available",
          dispatched: true,
          metadata: { creditsUsedMilli: 3_000 },
          nextCursor: "next-cursor",
          outcome: "accepted",
          profiles: companyIds.map((id) =>
            profileAt(
              `person-${String(id)}`,
              id,
              `Employer ${String(id)}`,
              "Founding Account Executive",
            ),
          ),
          totalCount: 250,
        });

        await runSourcingScanPage(port, search, ids.job, 40, clock, undefined, {
          clock: {
            now: () => new Date("2026-09-26T00:00:00.000Z"),
            sleep: vi.fn(),
          },
          provider,
          store,
        });

        const enriched = provider.enrich.mock.calls.flatMap(
          (call) => call[0] as string[],
        );
        expect(enriched).toHaveLength(2);
        const recorded = vi
          .mocked(port.recordCompanyCreditsUsed)
          .mock.calls.reduce(
            (total, call) => total + call[0].companyCreditsUsedMilli,
            0,
          );
        expect(3_000 + recorded).toBeLessThanOrEqual(remainingCreditMilli);
      });
    });

    it("makes zero company-facts calls for a spec with no definition or employer_growth preference", async () => {
      const companyFacts = fakeCompanyFacts();
      const port = fakePort({
        claimSourcingScanPage: vi.fn().mockResolvedValue(pageClaim),
        markSourcingScanPageDispatched: vi
          .fn()
          .mockResolvedValue({ outcome: "dispatched" }),
        persistSourcingRunChunk: vi.fn().mockResolvedValue({
          identityConflictCount: 0,
          outcome: "persisted",
          persistedCount: 1,
          runDuplicateCount: 0,
        }),
        settleSourcingScanPage: vi.fn().mockResolvedValue({
          hiddenCount: 0,
          matchCount: 1,
          nearMissCount: 0,
          outcome: "persisted",
          scannedCount: 1,
        }),
      });
      const search = fakeSearch({
        cursorState: "more_available",
        dispatched: true,
        metadata: { creditsUsedMilli: 1000 },
        nextCursor: "next-cursor",
        outcome: "accepted",
        profiles: [acceptedProfile],
        totalCount: 250,
      });

      await runSourcingScanPage(
        port,
        search,
        ids.job,
        3,
        clock,
        undefined,
        companyFacts,
      );

      expect(companyFacts.store.reserveSnapshots).not.toHaveBeenCalled();
      expect(companyFacts.provider.searchByIds).not.toHaveBeenCalled();
      expect(port.recordCompanyCreditsUsed).not.toHaveBeenCalled();
    });
  });

  it("settles failed and never calls search twice when the dispatch mark is stale", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue(pageClaim),
      markSourcingScanPageDispatched: vi
        .fn()
        .mockResolvedValue({ outcome: "stale" }),
    });
    const search = fakeSearch({
      dispatched: true,
      metadata: { creditsUsedMilli: null },
      outcome: "accepted",
      cursorState: "unreported",
      nextCursor: null,
      profiles: [],
      totalCount: null,
    });
    const result = await runSourcingScanPage(port, search, ids.job, 3, clock);
    expect(result).toEqual({ outcome: "busy" });
    expect(search.search).not.toHaveBeenCalled();
  });

  it("settles the page failed with the mapped provider error code", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue(pageClaim),
      markSourcingScanPageDispatched: vi
        .fn()
        .mockResolvedValue({ outcome: "dispatched" }),
      settleSourcingScanPage: vi.fn().mockResolvedValue({
        hiddenCount: null,
        matchCount: null,
        nearMissCount: null,
        outcome: "failed",
        scannedCount: null,
      }),
    });
    const search = fakeSearch({
      dispatched: true,
      errorCode: "provider_credits_exhausted",
      metadata: { creditsUsedMilli: 500 },
      outcome: "failed",
    });
    const result = await runSourcingScanPage(port, search, ids.job, 3, clock);
    expect(result).toEqual({ outcome: "failed" });
    expect(port.settleSourcingScanPage).toHaveBeenCalledWith(
      expect.objectContaining({
        creditsUsedMilli: 500,
        failureCode: "provider_credits_exhausted",
        outcome: "failed",
      }),
    );
  });

  it("settles the page ambiguous when the search port itself throws", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue(pageClaim),
      markSourcingScanPageDispatched: vi
        .fn()
        .mockResolvedValue({ outcome: "dispatched" }),
      settleSourcingScanPage: vi.fn().mockResolvedValue({
        hiddenCount: null,
        matchCount: null,
        nearMissCount: null,
        outcome: "ambiguous",
        scannedCount: null,
      }),
    });
    const search: SourcingRunSearchPort = {
      provider: "crust",
      search: vi.fn().mockRejectedValue(new Error("network")),
    };
    const result = await runSourcingScanPage(port, search, ids.job, 3, clock);
    expect(result).toEqual({ outcome: "failed" });
    expect(port.settleSourcingScanPage).toHaveBeenCalledWith(
      expect.objectContaining({
        failureCode: "sourcing_search_outcome_unknown",
        outcome: "ambiguous",
      }),
    );
  });

  it("returns busy without settling when the chunk write finds a stale lease", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue(pageClaim),
      markSourcingScanPageDispatched: vi
        .fn()
        .mockResolvedValue({ outcome: "dispatched" }),
      persistSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "lease_expired",
        persistedCount: 0,
        runDuplicateCount: 0,
      }),
    });
    const search = fakeSearch({
      cursorState: "provider_exhausted",
      dispatched: true,
      metadata: { creditsUsedMilli: 100 },
      nextCursor: null,
      outcome: "accepted",
      profiles: [acceptedProfile],
      totalCount: 1,
    });
    const result = await runSourcingScanPage(port, search, ids.job, 1, clock);
    expect(result).toEqual({ outcome: "busy" });
    expect(port.settleSourcingScanPage).not.toHaveBeenCalled();
  });

  it("returns busy and still reports the page's credits when the run is stopped while the page is in flight", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue(pageClaim),
      markSourcingScanPageDispatched: vi
        .fn()
        .mockResolvedValue({ outcome: "dispatched" }),
      persistSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "stale",
        persistedCount: 0,
        runDuplicateCount: 0,
      }),
    });
    const search = fakeSearch({
      cursorState: "provider_exhausted",
      dispatched: true,
      metadata: { creditsUsedMilli: 100 },
      nextCursor: null,
      outcome: "accepted",
      profiles: [acceptedProfile],
      totalCount: 1,
    });
    const result = await runSourcingScanPage(port, search, ids.job, 1, clock);
    expect(result).toEqual({ outcome: "busy" });
    expect(search.search).toHaveBeenCalledOnce();
    expect(port.settleSourcingScanPage).toHaveBeenCalledOnce();
    expect(port.settleSourcingScanPage).toHaveBeenCalledWith(
      expect.objectContaining({
        creditsUsedMilli: 100,
        outcome: "persisted",
        pageId: pageClaim.pageId,
      }),
    );
    expect(port.completeSourcingRun).not.toHaveBeenCalled();
  });

  it("returns busy rather than continuing to the next page when the settle finds the run stopped", async () => {
    const port = fakePort({
      claimSourcingScanPage: vi.fn().mockResolvedValue(pageClaim),
      markSourcingScanPageDispatched: vi
        .fn()
        .mockResolvedValue({ outcome: "dispatched" }),
      persistSourcingRunChunk: vi.fn().mockResolvedValue({
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: 1,
        runDuplicateCount: 0,
      }),
      settleSourcingScanPage: vi.fn().mockResolvedValue({
        hiddenCount: null,
        matchCount: null,
        nearMissCount: null,
        outcome: "stale",
        scannedCount: null,
      }),
    });
    const search = fakeSearch({
      cursorState: "more_available",
      dispatched: true,
      metadata: { creditsUsedMilli: 100 },
      nextCursor: "next-cursor",
      outcome: "accepted",
      profiles: [acceptedProfile],
      totalCount: 500,
    });
    const result = await runSourcingScanPage(port, search, ids.job, 1, clock);
    expect(result).toEqual({ outcome: "busy" });
    expect(search.search).toHaveBeenCalledOnce();
    expect(port.completeSourcingRun).not.toHaveBeenCalled();
  });
});
