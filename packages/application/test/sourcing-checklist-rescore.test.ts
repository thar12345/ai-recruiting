import { describe, expect, it, vi } from "vitest";

import {
  runSourcingChecklistRescoreBatch,
  type SourcingChecklistRescoreBatchRow,
  type SourcingChecklistRescorePort,
} from "../src/sourcing-checklist-rescore.ts";
import type {
  CompanyFactsStorePort,
  CompanyFactsView,
} from "../src/sourcing-company-facts.ts";

const ids = Object.freeze({
  claim: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  result1: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  result2: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  result3: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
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
        definitionId: "hg",
        kind: "employer_definition" as const,
        quantifier: "any" as const,
      }),
    }),
  ]),
});

// `load_sourcing_rescore_batch` returns `app.person_profile_snapshots.profile_json`
// directly -- already normalized schema-v3/v4 (`sourcing-run-normalizer.ts`),
// never the raw provider wire shape a fresh search response carries. Unlike
// `sourcing-run-scan.test.ts`'s `acceptedProfile` (a wire fixture that
// `normalizeSourcingSearchRows` converts before the evaluator ever sees it),
// this fixture is written directly in that stored, normalized shape.
function matchingProfile(title: string) {
  return Object.freeze({
    currentEmployment: Object.freeze([
      Object.freeze({
        companyId: 1,
        employerName: "Ramp",
        endDate: null,
        startDate: Object.freeze({
          precision: "day" as const,
          value: "2022-01-01",
        }),
        title,
      }),
    ]),
    pastEmployment: Object.freeze([]),
    schemaVersion: 3 as const,
    schools: Object.freeze([]),
  });
}

function batchRow(
  overrides: Partial<SourcingChecklistRescoreBatchRow> = {},
): SourcingChecklistRescoreBatchRow {
  return Object.freeze({
    personId: "11111111-1111-4111-8111-111111111111",
    profileJson: matchingProfile("Founding Account Executive"),
    profileSnapshotId: "22222222-2222-4222-8222-222222222222",
    providerRank: 1,
    redacted: false,
    sourcingRunResultId: ids.result1,
    ...overrides,
  });
}

function fakePort(
  overrides: Partial<SourcingChecklistRescorePort> = {},
): Pick<
  SourcingChecklistRescorePort,
  "loadSourcingChecklistRescoreBatch" | "persistSourcingChecklistRescoreChunk"
> {
  return {
    loadSourcingChecklistRescoreBatch: vi.fn().mockResolvedValue([]),
    persistSourcingChecklistRescoreChunk: vi.fn().mockResolvedValue({
      notRecheckedCount: 0,
      outcome: "persisted",
      persistedCount: 0,
    }),
    ...overrides,
  };
}

const asOfDateUtc = "2026-09-28";

describe("runSourcingChecklistRescoreBatch", () => {
  it("returns empty without persisting when the batch has no rows", async () => {
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi.fn().mockResolvedValue([]),
    });
    const result = await runSourcingChecklistRescoreBatch(
      port,
      undefined,
      ids.job,
      ids.claim,
      validSpec,
      0,
      { asOfDateUtc },
    );
    expect(result).toEqual({ outcome: "empty" });
    expect(port.persistSourcingChecklistRescoreChunk).not.toHaveBeenCalled();
  });

  it("throws for a spec that does not parse as a checklist spec", async () => {
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi
        .fn()
        .mockResolvedValue([batchRow()]),
    });
    await expect(
      runSourcingChecklistRescoreBatch(
        port,
        undefined,
        ids.job,
        ids.claim,
        { kind: "not_a_real_kind" },
        0,
        { asOfDateUtc },
      ),
    ).rejects.toThrow(/spec is invalid/);
    expect(port.persistSourcingChecklistRescoreChunk).not.toHaveBeenCalled();
  });

  it("evaluates a non-redacted row and persists its band, score and evidence", async () => {
    const persistSourcingChecklistRescoreChunk = vi.fn().mockResolvedValue({
      notRecheckedCount: 0,
      outcome: "persisted",
      persistedCount: 1,
    });
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi
        .fn()
        .mockResolvedValue([batchRow({ sourcingRunResultId: ids.result1 })]),
      persistSourcingChecklistRescoreChunk,
    });

    const result = await runSourcingChecklistRescoreBatch(
      port,
      undefined,
      ids.job,
      ids.claim,
      validSpec,
      2,
      { asOfDateUtc },
    );

    expect(result).toEqual({
      notRecheckedCount: 0,
      outcome: "persisted",
      persistedCount: 1,
    });
    expect(persistSourcingChecklistRescoreChunk).toHaveBeenCalledTimes(1);
    const call = persistSourcingChecklistRescoreChunk.mock.calls[0]![0];
    expect(call.batchIndex).toBe(2);
    expect(call.claimToken).toBe(ids.claim);
    expect(call.jobId).toBe(ids.job);
    expect(call.rows).toHaveLength(1);
    expect(call.rows[0].sourcingRunResultId).toBe(ids.result1);
    expect(call.rows[0].band).toBe("match");
    // The spec carries no ranking criterion, so matchScore is honestly null
    // (F7's own rule) even for a "match" band -- band and evidence are what
    // this asserts on.
    expect(call.rows[0].signalScores).not.toBeNull();
    expect(call.rows[0].checklistEvidence).not.toBeNull();
    expect(call.requirementPassCounts).toEqual([{ id: "r1", passedCount: 1 }]);
  });

  it("sends a redacted row through with no scoring fields and excludes it from requirement pass counts", async () => {
    const persistSourcingChecklistRescoreChunk = vi.fn().mockResolvedValue({
      notRecheckedCount: 1,
      outcome: "persisted",
      persistedCount: 2,
    });
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi.fn().mockResolvedValue([
        batchRow({ sourcingRunResultId: ids.result1 }),
        batchRow({
          profileJson: { redacted: true },
          redacted: true,
          sourcingRunResultId: ids.result2,
        }),
      ]),
      persistSourcingChecklistRescoreChunk,
    });

    const result = await runSourcingChecklistRescoreBatch(
      port,
      undefined,
      ids.job,
      ids.claim,
      validSpec,
      0,
      { asOfDateUtc },
    );

    expect(result).toEqual({
      notRecheckedCount: 1,
      outcome: "persisted",
      persistedCount: 2,
    });
    const call = persistSourcingChecklistRescoreChunk.mock.calls[0]![0];
    expect(call.rows).toHaveLength(2);
    const redactedRow = call.rows.find(
      (row: { sourcingRunResultId: string }) =>
        row.sourcingRunResultId === ids.result2,
    );
    expect(redactedRow).toEqual({
      band: null,
      checklistEvidence: null,
      matchScore: null,
      signalScores: null,
      sourcingRunResultId: ids.result2,
    });
    // Only the one non-redacted row's requirement evidence counts.
    expect(call.requirementPassCounts).toEqual([{ id: "r1", passedCount: 1 }]);
  });

  it("maps a stale persist outcome through without inventing counts", async () => {
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi
        .fn()
        .mockResolvedValue([batchRow()]),
      persistSourcingChecklistRescoreChunk: vi.fn().mockResolvedValue({
        notRecheckedCount: null,
        outcome: "stale",
        persistedCount: null,
      }),
    });
    const result = await runSourcingChecklistRescoreBatch(
      port,
      undefined,
      ids.job,
      ids.claim,
      validSpec,
      0,
      { asOfDateUtc },
    );
    expect(result).toEqual({ outcome: "stale" });
  });

  it("makes no company-facts call when none is supplied, even for a spec that needs one", async () => {
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi
        .fn()
        .mockResolvedValue([batchRow()]),
    });
    const result = await runSourcingChecklistRescoreBatch(
      port,
      undefined,
      ids.job,
      ids.claim,
      companyFactsSpec,
      0,
      { asOfDateUtc },
    );
    expect(result.outcome).toBe("persisted");
  });

  it("makes no company-facts call for a spec with no definition or employer_growth preference, even when supplied", async () => {
    const loadCompanyFacts = vi.fn();
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi
        .fn()
        .mockResolvedValue([batchRow()]),
    });
    await runSourcingChecklistRescoreBatch(
      port,
      { loadCompanyFacts },
      ids.job,
      ids.claim,
      validSpec,
      0,
      { asOfDateUtc },
    );
    expect(loadCompanyFacts).not.toHaveBeenCalled();
  });

  it("loads the cache only (never fetches) for a spec with an employer_definition requirement", async () => {
    const loaded: ReadonlyMap<string, CompanyFactsView> = new Map([
      [
        "1",
        Object.freeze({
          acquisitionStatus: null,
          description: null,
          descriptionObservedAt: null,
          fundingRounds: [],
          growthPctTwelveMonthToday: 25,
          headcountTotal: null,
          history: Object.freeze([]),
          historyStatus: "complete" as const,
          ipoOn: null,
          lastFundraiseOn: null,
          lastRoundType: null,
          provider: "crust" as const,
          providerCompanyId: "1",
          snapshotObservedAt: "2026-09-01T00:00:00.000Z",
          totalInvestmentUsd: null,
          yearFounded: 2015,
        }),
      ],
    ]);
    const loadCompanyFacts: CompanyFactsStorePort["loadCompanyFacts"] = vi
      .fn()
      .mockResolvedValue(loaded);
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi
        .fn()
        .mockResolvedValue([batchRow()]),
    });

    const result = await runSourcingChecklistRescoreBatch(
      port,
      { loadCompanyFacts },
      ids.job,
      ids.claim,
      companyFactsSpec,
      0,
      { asOfDateUtc },
    );

    expect(loadCompanyFacts).toHaveBeenCalledTimes(1);
    expect(loadCompanyFacts).toHaveBeenCalledWith("crust", ["1"]);
    expect(result.outcome).toBe("persisted");
  });

  it("decides a raised-within milestone from cached rounds through loadCompanyFacts only (PRO-317)", async () => {
    const milestoneSpec = Object.freeze({
      ...companyFactsSpec,
      definitions: Object.freeze([
        Object.freeze({
          ...companyFactsSpec.definitions[0]!,
          predicate: Object.freeze({
            ...companyFactsSpec.definitions[0]!.predicate,
            fundingStages: Object.freeze(["series_c" as const]),
            minHeadcountGrowthPctPerYear: 0,
            raisedWithinMonths: 12,
          }),
        }),
      ]),
    });
    const loaded: ReadonlyMap<string, CompanyFactsView> = new Map([
      [
        "1",
        Object.freeze({
          acquisitionStatus: null,
          description: null,
          descriptionObservedAt: null,
          fundingRounds: Object.freeze([
            {
              amountUsd: null,
              announcedOn: "2026-02-15",
              roundType: "series_c",
            },
            {
              amountUsd: null,
              announcedOn: "2026-05-15",
              roundType: "series_d",
            },
          ]),
          growthPctTwelveMonthToday: 25,
          headcountTotal: null,
          history: Object.freeze([]),
          historyStatus: "complete" as const,
          ipoOn: null,
          lastFundraiseOn: "2026-05-15",
          lastRoundType: "series_d",
          provider: "crust" as const,
          providerCompanyId: "1",
          snapshotObservedAt: "2026-09-01T00:00:00.000Z",
          totalInvestmentUsd: null,
          yearFounded: 2015,
        }),
      ],
    ]);
    const loadCompanyFacts: CompanyFactsStorePort["loadCompanyFacts"] = vi
      .fn()
      .mockResolvedValue(loaded);
    const persistSourcingChecklistRescoreChunk = vi.fn().mockResolvedValue({
      notRecheckedCount: 0,
      outcome: "persisted",
      persistedCount: 1,
    });
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi
        .fn()
        .mockResolvedValue([batchRow()]),
      persistSourcingChecklistRescoreChunk,
    });

    await runSourcingChecklistRescoreBatch(
      port,
      { loadCompanyFacts },
      ids.job,
      ids.claim,
      milestoneSpec,
      0,
      { asOfDateUtc },
    );

    expect(loadCompanyFacts).toHaveBeenCalledTimes(1);
    const row = persistSourcingChecklistRescoreChunk.mock.calls[0]![0].rows[0];
    expect(row.band).toBe("match");
    const evidence = row.checklistEvidence.requirements[0].evidence;
    expect(evidence.companyRoundOn).toBe("2026-02-15");
    expect(evidence.companyStage).toBe("series_c");
  });

  it("evaluates every non-redacted row across a multi-row batch, correlating by sourcingRunResultId even when order shifts", async () => {
    const persistSourcingChecklistRescoreChunk = vi.fn().mockResolvedValue({
      notRecheckedCount: 0,
      outcome: "persisted",
      persistedCount: 3,
    });
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi.fn().mockResolvedValue([
        batchRow({
          profileJson: matchingProfile("Founding Account Executive"),
          sourcingRunResultId: ids.result1,
        }),
        batchRow({
          profileJson: matchingProfile("Not a founding title"),
          sourcingRunResultId: ids.result2,
        }),
        batchRow({
          profileJson: { redacted: true },
          redacted: true,
          sourcingRunResultId: ids.result3,
        }),
      ]),
      persistSourcingChecklistRescoreChunk,
    });

    await runSourcingChecklistRescoreBatch(
      port,
      undefined,
      ids.job,
      ids.claim,
      validSpec,
      0,
      { asOfDateUtc },
    );

    const call = persistSourcingChecklistRescoreChunk.mock.calls[0]![0];
    const byId = new Map<string, { band: string | null }>(
      call.rows.map(
        (row: { band: string | null; sourcingRunResultId: string }) => [
          row.sourcingRunResultId,
          row,
        ],
      ),
    );
    expect(byId.get(ids.result1)!.band).toBe("match");
    expect(byId.get(ids.result2)!.band).toBe("hidden");
    expect(byId.get(ids.result3)).toEqual({
      band: null,
      checklistEvidence: null,
      matchScore: null,
      signalScores: null,
      sourcingRunResultId: ids.result3,
    });
  });
});

describe("runSourcingChecklistRescoreBatch for an Exa run", () => {
  const exaSpec = Object.freeze({
    definitions: [
      {
        id: "recently-funded",
        kind: "company_class" as const,
        name: "Raised in the last year",
        predicate: {
          foundedAfter: null,
          fundingStages: null,
          maxHeadcount: null,
          minHeadcount: null,
          minTotalRaisedUsd: 0,
          raisedWithinMonths: 12,
        },
      },
    ],
    kind: "checklist" as const,
    notes: { answers: [], assumptions: [] },
    queryPlan: {
      schemaVersion: 1 as const,
      variants: [{ numResults: 10, query: "sdr at funded startups" }],
    },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "funded",
        label: "Worked at a recently funded company",
        origin: "member" as const,
        rule: {
          definitionId: "recently-funded",
          kind: "employer_definition" as const,
          minMonths: null,
          quantifier: "current" as const,
        },
      },
    ],
    schemaVersion: 2 as const,
  });

  const exaProfile = Object.freeze({
    currentEmployment: [
      {
        employerName: "Northwind Synthetic",
        endDate: null,
        location: null,
        providerCompanyId: "synthetic-company-1",
        startDate: { precision: "month", value: "2025-01" },
        title: "SDR",
      },
    ],
    exaPersonId: "synthetic-person-1",
    fullName: "Avery Quillfeather",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
    pastEmployment: [],
    schemaVersion: 5,
    schools: [],
  });

  it("re-checks the rows of an Exa run against the cached Exa company facts", async () => {
    const loadCompanyFacts: CompanyFactsStorePort["loadCompanyFacts"] = vi
      .fn()
      .mockResolvedValue(
        new Map([
          [
            "synthetic-company-1",
            Object.freeze({
              acquisitionStatus: null,
              description: null,
              descriptionObservedAt: null,
              fundingRounds: [],
              growthPctTwelveMonthToday: null,
              headcountTotal: 120,
              history: [],
              historyStatus: "none" as const,
              ipoOn: null,
              lastFundraiseOn: "2026-06-01",
              lastRoundType: "series_b",
              provider: "exa" as const,
              providerCompanyId: "synthetic-company-1",
              snapshotObservedAt: "2026-09-01T00:00:00.000Z",
              totalInvestmentUsd: 4_717_125_000,
              yearFounded: 2018,
            }),
          ],
        ]),
      );
    const persistSourcingChecklistRescoreChunk = vi.fn().mockResolvedValue({
      notRecheckedCount: 0,
      outcome: "persisted",
      persistedCount: 1,
    });
    const port = fakePort({
      loadSourcingChecklistRescoreBatch: vi
        .fn()
        .mockResolvedValue([batchRow({ profileJson: exaProfile })]),
      persistSourcingChecklistRescoreChunk,
    });

    const result = await runSourcingChecklistRescoreBatch(
      port,
      { loadCompanyFacts },
      ids.job,
      ids.claim,
      exaSpec,
      0,
      { asOfDateUtc },
    );

    expect(result.outcome).toBe("persisted");
    expect(loadCompanyFacts).toHaveBeenCalledWith("exa", [
      "synthetic-company-1",
    ]);
    const row = persistSourcingChecklistRescoreChunk.mock.calls[0]![0].rows[0];
    expect(row.band).toBe("match");
    expect(row.checklistEvidence).toMatchObject({
      profileSchemaVersion: 5,
      provider: "exa",
      schemaVersion: 7,
    });
  });
});
