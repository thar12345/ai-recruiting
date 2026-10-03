import { describe, expect, it } from "vitest";

import {
  sourcingSearchSpecSchema,
  type SourcingChecklistSpec,
} from "@provena/contracts";

import { estimateAge } from "../src/sourcing-age-estimate.ts";
import { evaluateSourcingChecklist } from "../src/sourcing-checklist-evaluator.ts";
import {
  buildEmployerStints,
  careerSpanMonths,
  readProfile,
} from "../src/sourcing-profile-facts.ts";
import { deriveSafeNarrowing } from "../src/sourcing-safe-narrowing.ts";

// T5 (PRO-312). The derived years-of-experience ceiling is only recall-safe
// if no row the evaluator bands Match or Near-miss, and whose age is
// estimable, has a career span the ceiling would cut. This runs T2's real
// evaluator and age estimate over generated people and age requirements and
// fails loudly if the generator stops reaching the assertion.

const asOfDateUtc = "2026-10-01";
const asOf = { precision: "day", value: asOfDateUtc } as const;
const asOfYear = 2026;
const seeds = [101, 202, 303, 404, 505] as const;
const profilesPerSeed = 500;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Random = () => number;
const int = (random: Random, min: number, max: number) =>
  min + Math.floor(random() * (max - min + 1));
const pick = <T>(random: Random, values: readonly T[]): T =>
  values[Math.floor(random() * values.length)]!;

const year = (value: number) => ({ precision: "year", value: String(value) });
const month = (y: number, m: number) => ({
  precision: "month",
  value: `${String(y)}-${String(m).padStart(2, "0")}`,
});

type SchoolKind =
  | "none"
  | "high_school"
  | "bachelors"
  | "bachelors_end_only"
  | "no_degree"
  | "masters_only"
  | "bachelors_then_masters";

const schoolKinds: readonly SchoolKind[] = [
  "none",
  "high_school",
  "bachelors",
  "bachelors_end_only",
  "no_degree",
  "masters_only",
  "bachelors_then_masters",
];

type Generated = Readonly<{ matureStudent: boolean; profileJson: unknown }>;

function generateProfile(random: Random): Generated {
  const birthYear = int(random, 1960, 2008);
  const kind = pick(random, schoolKinds);
  const mature = random() < 1 / 8;
  const delay = mature ? int(random, 5, 20) : int(random, 0, 3);
  const firstDegreeStart = birthYear + 18 + delay;
  const schools: unknown[] = [];

  if (kind === "high_school") {
    schools.push({
      degree: null,
      endDate: year(birthYear + 18),
      name: "Lincoln High School",
      startDate: null,
    });
  }
  if (kind === "bachelors" || kind === "bachelors_then_masters") {
    schools.push({
      degree: "BS",
      endDate: year(firstDegreeStart + 4),
      name: "Example State University",
      startDate: year(firstDegreeStart),
    });
  }
  if (kind === "bachelors_end_only") {
    schools.push({
      degree: "Bachelor of Arts",
      endDate: year(firstDegreeStart + 4),
      name: "Example State University",
      startDate: null,
    });
  }
  if (kind === "no_degree") {
    schools.push({
      degree: null,
      endDate: year(firstDegreeStart + 3),
      name: "Example University",
      startDate: year(firstDegreeStart),
    });
  }
  if (kind === "masters_only") {
    schools.push({
      degree: "MS",
      endDate: year(firstDegreeStart + 6),
      name: "Example State University",
      startDate: year(firstDegreeStart + 4),
    });
  }
  if (kind === "bachelors_then_masters") {
    schools.push({
      degree: "MS",
      endDate: year(firstDegreeStart + 6),
      name: "Example State University",
      startDate: year(firstDegreeStart + 4),
    });
  }

  const jobCount = int(random, 0, 6);
  const current: unknown[] = [];
  const past: unknown[] = [];
  let startYear = birthYear + int(random, 14, 30);
  for (let index = 0; index < jobCount; index += 1) {
    if (index > 0) startYear += int(random, 0, 5);
    if (startYear > asOfYear - 1) break;
    const undated = random() < 0.1;
    const openEnded = random() < 0.4;
    const startMonth = int(random, 1, 12);
    const entry = {
      companyId: 1000 + index,
      employerName: `Employer ${String(index)}`,
      endDate: openEnded
        ? null
        : month(Math.min(asOfYear - 1, startYear + int(random, 0, 4)), 12),
      startDate: undated ? null : month(startYear, startMonth),
      title: "Engineer",
    };
    (openEnded ? current : past).push(entry);
  }

  const truncation = pick(random, [false, true, undefined] as const);
  return {
    matureStudent: mature && kind !== "none" && kind !== "high_school",
    profileJson: {
      ...(truncation === undefined
        ? {}
        : { collectionEvidence: { employmentTruncated: truncation } }),
      currentEmployment: current,
      pastEmployment: past,
      schools,
    },
  };
}

type Shape = "top" | "and" | "or";

type GeneratedSpec = Readonly<{
  shape: Shape;
  spec: SourcingChecklistSpec;
}>;

function generateSpec(random: Random): GeneratedSpec {
  const max = int(random, 18, 45);
  const min = random() < 0.4 ? int(random, 16, max) : null;
  const allowanceMax = pick(random, [null, 0, 1, 2, 5] as const);
  const draw = random();
  const shape: Shape = draw < 0.125 ? "or" : draw < 0.375 ? "and" : "top";
  const age = { kind: "estimated_age", max, min };
  const rule =
    shape === "top"
      ? age
      : shape === "and"
        ? {
            kind: "group",
            op: "and",
            rules: [
              age,
              // Unverified whenever no graduation year can be read, so the
              // group can be a Near-miss with the age leaf anywhere above zero.
              { kind: "years_since_graduation", max: 60, min: null },
            ],
          }
        : {
            kind: "group",
            op: "or",
            rules: [
              age,
              {
                companyIds: [1000],
                kind: "employer",
                quantifier: "any",
                values: ["Employer 0"],
              },
            ],
          };
  const spec = sourcingSearchSpecSchema.parse({
    definitions: [],
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        origin: "agent",
        radiusKm: null,
        values: ["Engineer"],
      },
    ],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [
      {
        allowance: { max: allowanceMax, min: null },
        id: "age",
        label: "Age",
        origin: "agent",
        rule,
      },
    ],
    schemaVersion: 1,
    sort: "stable",
  }) as SourcingChecklistSpec;
  return { shape, spec };
}

describe("deriveSafeNarrowing -- the experience ceiling against T2's evaluator", () => {
  it("never cuts a Match or Near-miss whose age is estimable", () => {
    let rows = 0;
    let asserted = 0;
    let assertedThroughAnd = 0;
    let matureStudents = 0;
    const bases = new Map<string, number>();

    for (const seed of seeds) {
      const random = mulberry32(seed);
      for (let index = 0; index < profilesPerSeed; index += 1) {
        const generated = generateProfile(random);
        const { shape, spec } = generateSpec(random);
        rows += 1;
        if (generated.matureStudent) matureStudents += 1;

        const derived = deriveSafeNarrowing(spec);
        const filter = derived.filters.find(
          (candidate) => candidate.field === "years_of_experience",
        );
        if (shape === "or") {
          expect(filter).toBeUndefined();
          continue;
        }

        const [result] = evaluateSourcingChecklist(
          spec,
          [{ profileJson: generated.profileJson, providerRank: 1 }],
          { asOfDateUtc },
        );
        if (result!.band !== "match" && result!.band !== "near_miss") continue;

        const profile = readProfile(generated.profileJson);
        const estimate = estimateAge(profile, asOf);
        const spanMonths = careerSpanMonths(
          buildEmployerStints(profile, asOf),
          asOf,
        );
        if (estimate === null || spanMonths === null) continue;
        expect(filter).toBeDefined();
        if (filter === undefined || filter.max === null) continue;

        asserted += 1;
        if (shape === "and") assertedThroughAnd += 1;
        bases.set(estimate.basis, (bases.get(estimate.basis) ?? 0) + 1);
        expect(
          spanMonths / 12 + 1,
          `seed ${String(seed)}, profile ${String(index)}: span ${String(spanMonths)} months, age ${String(estimate.age)} (${estimate.basis}), ceiling ${String(filter.max)}`,
        ).toBeLessThanOrEqual(filter.max);
      }
    }

    // Vacuity guards: a generator that stops reaching the assertion must fail.
    expect(rows).toBe(seeds.length * profilesPerSeed);
    expect(asserted).toBeGreaterThanOrEqual(rows * 0.15);
    for (const basis of [
      "degree_start",
      "degree_end",
      "high_school",
      "first_job",
    ]) {
      expect(bases.get(basis) ?? 0, `basis ${basis}`).toBeGreaterThanOrEqual(
        20,
      );
    }
    expect(matureStudents).toBeGreaterThanOrEqual(20);
    expect(assertedThroughAnd).toBeGreaterThanOrEqual(20);
  });

  it("bands a person who worked from 2005 as Hidden for under 26 (the work-history floor)", () => {
    // Without T2's floor the 2020 bachelor's would read as age 24 and band
    // Match, while the ceiling would cut a 21-year career span.
    const spec = sourcingSearchSpecSchema.parse({
      definitions: [],
      filters: [
        {
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          origin: "agent",
          radiusKm: null,
          values: ["Engineer"],
        },
      ],
      kind: "checklist",
      notes: { answers: [], assumptions: [] },
      ranking: [],
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "under-26",
          label: "Under 26",
          origin: "agent",
          rule: { kind: "estimated_age", max: 25, min: null },
        },
      ],
      schemaVersion: 1,
      sort: "stable",
    }) as SourcingChecklistSpec;
    const [result] = evaluateSourcingChecklist(
      spec,
      [
        {
          profileJson: {
            currentEmployment: [],
            pastEmployment: [
              {
                companyId: 7,
                employerName: "Early Employer",
                endDate: null,
                startDate: month(2005, 6),
                title: "Engineer",
              },
            ],
            schools: [
              {
                degree: "BS",
                endDate: year(2024),
                name: "Example State University",
                startDate: year(2020),
              },
            ],
          },
          providerRank: 1,
        },
      ],
      { asOfDateUtc },
    );
    expect(
      result!.band,
      "T2's work-history floor is missing: the estimate ignores the 2005 job",
    ).toBe("hidden");
  });
});
