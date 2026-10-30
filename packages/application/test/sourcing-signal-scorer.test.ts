import { describe, expect, it } from "vitest";

import { sourcingCrustSearchSpecSchema } from "@provena/contracts";

import { scoreSourcingRunRows } from "../src/sourcing-signal-scorer.ts";
import vectors from "./sourcing-signal-scorer.vectors.json" with { type: "json" };

describe("golden sourcing signal scorer vectors", () => {
  it("has a closed, uniquely named vector format", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(new Set(vectors.cases.map((item) => item.name)).size).toBe(
      vectors.cases.length,
    );
  });

  it.each(vectors.cases)("scores: $name", ({ spec, rows, expected }) => {
    const parsedSpec = sourcingCrustSearchSpecSchema.parse(spec);
    const result = scoreSourcingRunRows(parsedSpec, rows, {
      asOfDateUtc: vectors.asOfDateUtc,
    });
    expect(result).toEqual(expected);
  });

  it("covers every one of the seven signals across the golden cases", () => {
    const covered = new Set<string>();
    for (const testCase of vectors.cases) {
      for (const criterion of testCase.spec.ranking) {
        if (criterion.kind === "signal" && criterion.signal !== null) {
          covered.add(criterion.signal);
        }
      }
    }
    expect([...covered].sort()).toEqual(
      [
        "company_set",
        "experience_fit",
        "job_change_recency",
        "promotion_velocity",
        "school_set",
        "tenure_stability",
        "title_match",
      ].sort(),
    );
  });

  it("is wall-clock independent: two calls with the same asOfDateUtc are identical", () => {
    const spec = sourcingCrustSearchSpecSchema.parse(vectors.cases[2]!.spec);
    const first = scoreSourcingRunRows(spec, vectors.cases[2]!.rows, {
      asOfDateUtc: vectors.asOfDateUtc,
    });
    const second = scoreSourcingRunRows(spec, vectors.cases[2]!.rows, {
      asOfDateUtc: vectors.asOfDateUtc,
    });
    expect(first).toEqual(second);
  });
});

function baseSpec(ranking: readonly unknown[]) {
  return sourcingCrustSearchSpecSchema.parse({
    filters: [],
    ranking,
    sort: "stable",
  });
}

describe("sourcing signal scorer, direct cases", () => {
  it("scores a past-only title match at 0.5, below a current match's 1.0", () => {
    const spec = baseSpec([
      {
        kind: "signal",
        signal: "title_match",
        text: null,
        values: ["Staff Engineer"],
        weight: "high",
      },
    ]);
    const result = scoreSourcingRunRows(
      spec,
      [
        {
          providerRank: 1,
          profileJson: {
            pastEmployment: [
              {
                companyId: 1,
                employerName: "Old Co",
                title: "Staff Engineer",
                startDate: { precision: "month", value: "2019-01" },
                endDate: { precision: "month", value: "2021-01" },
              },
            ],
          },
        },
      ],
      { asOfDateUtc: "2026-01-01" },
    );
    expect(result[0]!.signalScores.criteria[0]!.fulfilment).toBe(0.5);
    expect(result[0]!.signalScores.criteria[0]!.status).toBe("scored");
  });

  it("reads experience_fit as unknown with no employment dates, and decays outside the band once known", () => {
    const spec = baseSpec([
      {
        kind: "signal",
        signal: "experience_fit",
        text: null,
        min: 2,
        max: 5,
        weight: "high",
      },
    ]);

    const noDates = scoreSourcingRunRows(
      spec,
      [{ providerRank: 1, profileJson: {} }],
      { asOfDateUtc: "2026-01-01" },
    );
    expect(noDates[0]!.signalScores.criteria[0]!.status).toBe("unknown");
    expect(noDates[0]!.matchScore).toBe(0);

    const withinBand = scoreSourcingRunRows(
      spec,
      [
        {
          providerRank: 1,
          profileJson: {
            currentEmployment: [
              {
                companyId: 1,
                employerName: "Ramp",
                title: "AE",
                startDate: { precision: "month", value: "2023-01" },
                endDate: null,
              },
            ],
          },
        },
      ],
      { asOfDateUtc: "2026-01-01" },
    );
    // 35 known months (~2.9 years) sits inside [2, 5] years -- full credit.
    expect(withinBand[0]!.signalScores.criteria[0]!.fulfilment).toBe(1);

    const wellBelowBand = scoreSourcingRunRows(
      spec,
      [
        {
          providerRank: 1,
          profileJson: {
            currentEmployment: [
              {
                companyId: 1,
                employerName: "Ramp",
                title: "AE",
                startDate: { precision: "month", value: "2025-06" },
                endDate: null,
              },
            ],
          },
        },
      ],
      { asOfDateUtc: "2026-01-01" },
    );
    const fulfilment = wellBelowBand[0]!.signalScores.criteria[0]!.fulfilment;
    expect(fulfilment).toBeGreaterThanOrEqual(0);
    expect(fulfilment).toBeLessThan(1);
  });

  it("ranks a fully-unknown row after a scored row even when the unknown row has a lower provider rank", () => {
    const spec = baseSpec([
      {
        kind: "signal",
        signal: "company_set",
        text: null,
        values: ["Ramp"],
        weight: "high",
      },
    ]);
    const result = scoreSourcingRunRows(
      spec,
      [
        { providerRank: 1, profileJson: {} },
        {
          providerRank: 2,
          profileJson: {
            currentEmployment: [
              {
                companyId: 1,
                employerName: "Ramp",
                title: "AE",
                startDate: null,
                endDate: null,
              },
            ],
          },
        },
      ],
      { asOfDateUtc: "2026-01-01" },
    );
    const byProviderRank = new Map(
      result.map((row) => [row.providerRank, row]),
    );
    expect(byProviderRank.get(2)!.matchScore).toBe(100);
    expect(byProviderRank.get(2)!.matchRank).toBe(1);
    expect(byProviderRank.get(1)!.matchScore).toBe(0);
    expect(byProviderRank.get(1)!.matchRank).toBe(2);
  });

  it("keeps scores and ranks unchanged when v3 adds education display details", () => {
    const spec = baseSpec([
      {
        kind: "signal",
        signal: "school_set",
        text: null,
        values: ["Example University"],
        weight: "high",
      },
    ]);
    const structural = {
      schools: [
        {
          endDate: { precision: "year", value: "2020" },
          name: "Example University",
          startDate: { precision: "year", value: "2016" },
        },
      ],
    };
    const v2 = scoreSourcingRunRows(
      spec,
      [{ providerRank: 1, profileJson: { ...structural, schemaVersion: 2 } }],
      { asOfDateUtc: "2026-01-01" },
    );
    const v3 = scoreSourcingRunRows(
      spec,
      [
        {
          providerRank: 1,
          profileJson: {
            ...structural,
            schemaVersion: 3,
            schools: structural.schools.map((school) => ({
              ...school,
              degree: "Bachelor of Science",
              degreeTruncated: false,
              description: "Robotics lab",
              descriptionTruncated: false,
              location: "Toronto, Canada",
              locationTruncated: false,
            })),
          },
        },
      ],
      { asOfDateUtc: "2026-01-01" },
    );
    expect(v3).toEqual(v2);
  });
});
