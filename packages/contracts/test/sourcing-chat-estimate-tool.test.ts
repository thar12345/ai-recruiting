import { describe, expect, it } from "vitest";

import {
  estimateChecklistToolArgumentsSchema,
  estimateChecklistToolJsonSchema,
  estimateChecklistToolName,
  sourcingChatEstimateCeilingMilli,
  sourcingChatEstimateCompanySnapshotPriceMilli,
  sourcingChatEstimatePeoplePagePriceMilli,
  sourcingChatEstimateSampleSize,
  sourcingChatEstimatesPerTurn,
  sourcingChatTurnEstimateSchema,
} from "../src/index.js";

function checklistSpec() {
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
    requirements: [],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };
}

describe("estimate_checklist tool contract (S4, PRO-304)", () => {
  it("names the tool and its fixed budget constants", () => {
    expect(estimateChecklistToolName).toBe("estimate_checklist");
    expect(sourcingChatEstimateSampleSize).toBe(100);
    expect(sourcingChatEstimateCeilingMilli).toBe(12_000);
    expect(sourcingChatEstimatesPerTurn).toBe(1);
    expect(sourcingChatEstimatePeoplePagePriceMilli).toBe(3_000);
    expect(sourcingChatEstimateCompanySnapshotPriceMilli).toBe(30);
  });

  it("accepts a checklist spec and nothing else", () => {
    expect(
      estimateChecklistToolArgumentsSchema.safeParse({ spec: checklistSpec() })
        .success,
    ).toBe(true);
  });

  it("refuses a sample size argument -- the sample is fixed by code", () => {
    expect(
      estimateChecklistToolArgumentsSchema.safeParse({
        sample: 100,
        spec: checklistSpec(),
      }).success,
    ).toBe(false);
  });

  it("refuses a legacy (non-checklist) spec", () => {
    expect(
      estimateChecklistToolArgumentsSchema.safeParse({
        spec: { filters: [], ranking: [], sort: "stable" },
      }).success,
    ).toBe(false);
  });

  it("reuses the checklist $defs rather than duplicating them", () => {
    expect(estimateChecklistToolJsonSchema.$defs).toBeDefined();
    expect(estimateChecklistToolJsonSchema.properties.spec).toBeDefined();
    expect(estimateChecklistToolJsonSchema.required).toEqual(["spec"]);
    expect(JSON.stringify(estimateChecklistToolJsonSchema)).not.toContain(
      "uniqueItems",
    );
  });

  it("carries the PRO-308 predicate kinds and definition fields through the shared $defs", () => {
    const defs = estimateChecklistToolJsonSchema.$defs;
    expect(defs.checklistRulePredicate.properties.kind.enum).toEqual(
      expect.arrayContaining([
        "estimated_age",
        "years_since_graduation",
        "inferred_gender",
      ]),
    );
    expect(defs.checklistDefinition.properties.predicate.required).toEqual(
      expect.arrayContaining([
        "fundingStages",
        "minHeadcount",
        "maxHeadcount",
        "raisedWithinMonths",
      ]),
    );
  });
});

function estimate(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    companyCreditsMilli: 0,
    companyFacts: { cached: 0, fetched: 0, needed: 0, unfetched: 0 },
    matchCount: 24,
    nearMissCount: 6,
    peopleCreditsMilli: 3_000,
    projection: {
      creditsMilli: 1_500,
      exceedsPageCap: false,
      pages: 2,
      requestedMatchCount: 50,
    },
    requirementPassCounts: [{ id: "worked-at-ramp", passedCount: 24 }],
    sampleSize: 100,
    scannedCount: 100,
    totalCount: 18_500,
    totalCountRelation: null,
    ...overrides,
  };
}

describe("sourcingChatTurnEstimateSchema", () => {
  it("accepts a fully populated estimate", () => {
    expect(sourcingChatTurnEstimateSchema.safeParse(estimate()).success).toBe(
      true,
    );
  });

  it("accepts a null projection for zero matches", () => {
    expect(
      sourcingChatTurnEstimateSchema.safeParse(
        estimate({ matchCount: 0, nearMissCount: 0, projection: null }),
      ).success,
    ).toBe(true);
  });

  it("accepts a null pool total and relation when the provider reported neither", () => {
    expect(
      sourcingChatTurnEstimateSchema.safeParse(
        estimate({ totalCount: null, totalCountRelation: null }),
      ).success,
    ).toBe(true);
  });

  it("carries no profile or identity field", () => {
    const keys = Object.keys(estimate());
    for (const forbidden of [
      "samples",
      "profiles",
      "linkedinUrl",
      "fullName",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it("refuses an unknown extra key", () => {
    expect(
      sourcingChatTurnEstimateSchema.safeParse(estimate({ extra: true }))
        .success,
    ).toBe(false);
  });

  it("refuses a negative credits figure", () => {
    expect(
      sourcingChatTurnEstimateSchema.safeParse(
        estimate({ peopleCreditsMilli: -1 }),
      ).success,
    ).toBe(false);
  });
});
