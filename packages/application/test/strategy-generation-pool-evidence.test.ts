import { describe, expect, it } from "vitest";

import {
  loadStrategyGenerationPoolEvidence,
  type StrategyGenerationRefinementStore,
} from "../src/index.ts";

const companyQuery = Object.freeze({
  acquisitionStatus: null,
  companyDomains: [],
  companyLimit: 2,
  companyNames: ["Northwind Ledger", "Tailspin Payments"],
  headcountGrowth: null,
  headcountTotal: { maximum: 500, minimum: 11 },
  industries: [],
  lastFundraiseBeforeMonths: null,
});

const titleSet = (id: string, values: readonly string[]) => ({
  field: "current_title",
  id,
  kind: "set",
  polarity: "include",
  values,
});

/** A candidate whose Filters V3 content has filtered, ranked and cohort routes. */
const candidateOutput = Object.freeze({
  content: {
    criteria: {
      items: [
        {
          description:
            "Current seniority level is Senior, Staff or Principal individual contributor.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "senior_ic_level",
          label: "Senior individual contributor level",
          magnitude: 3,
          ordinal: 0,
          weightLabel: "high",
        },
        {
          description: "Outside the New York City metro area.",
          effect: "hard_exclude",
          hardConstraintFilterIds: ["nyc_region"],
          id: "outside_nyc_metro",
          label: "Outside New York City metro",
          magnitude: null,
          ordinal: 1,
          weightLabel: null,
        },
      ],
      schemaVersion: 1,
    },
    filters: {
      hardConstraints: [
        {
          field: "person_region",
          id: "nyc_region",
          kind: "set",
          polarity: "include",
          values: ["New Jersey", "New York"],
        },
      ],
      root: {
        children: [
          titleSet("core_ic", ["Backend Engineer"]),
          titleSet("payments_ic", ["Software Engineer"]),
          titleSet("competitor_alumni", ["Software Engineer"]),
        ],
        id: "root",
        kind: "any",
      },
      routes: [
        {
          childId: "core_ic",
          intent: "Core NYC backend ICs",
          kind: "filtered",
          share: 40,
          sort: "profile_updated",
        },
        {
          childId: "payments_ic",
          intent: "Payments API engineers",
          kind: "ranked",
          query: "Software Engineer backend payments APIs",
          share: 30,
        },
        {
          childId: "competitor_alumni",
          companyQuery,
          employment: "recently_left",
          intent: "Recently left a competitor",
          kind: "company_cohort",
          leftWithinMonths: 12,
          share: 30,
          sort: "recently_changed_jobs",
        },
      ],
      schemaVersion: 3,
    },
  },
});

function storeWithCounts(counts: readonly number[]) {
  return {
    loadStrategyCandidatePoolEvidence: async (
      command: Readonly<{
        routes: readonly Readonly<{ routeId: string | null }>[];
      }>,
    ) => ({
      outcome: "loaded" as const,
      routes: command.routes.map((route, index) => ({
        routeId: route.routeId,
        totalCount: counts[index] ?? null,
      })),
    }),
    loadStrategyGenerationCandidate: async () => ({
      candidate: {
        aiRunId: "00000000-0000-4000-8000-000000000001",
        candidateId: "00000000-0000-4000-8000-000000000002",
        contentChecksum: null,
        groundingChecksum: null,
        iteration: 0,
        output: candidateOutput,
        routeCount: 3,
        status: "valid",
      },
      outcome: "loaded" as const,
    }),
  } as unknown as StrategyGenerationRefinementStore;
}

describe("Strategy generation pool evidence", () => {
  it("carries each company cohort route's exact cohort beside its upper-bound count", async () => {
    const evidence = await loadStrategyGenerationPoolEvidence(
      storeWithCounts([180_000, 4_200, 120_000]),
      {
        candidateId: "00000000-0000-4000-8000-000000000002",
        claimToken: "00000000-0000-4000-8000-000000000003",
        iteration: 1,
        jobId: "00000000-0000-4000-8000-000000000004",
        now: new Date("2026-09-12T12:00:00.000Z"),
      },
    );

    expect(evidence?.routes.map((route) => [route.kind, route.band])).toEqual(
      [
        ["filtered", "too_broad"],
        ["ranked", "within_range"],
        ["company_cohort", "too_broad"],
      ],
    );
    expect(evidence?.routes[2]?.companyCohort).toEqual({
      companyQuery,
      employment: "recently_left",
      leftWithinMonths: 12,
    });
    expect(evidence?.routes[0]).not.toHaveProperty("companyCohort");
    expect(evidence?.routes[1]).not.toHaveProperty("companyCohort");
  });
});
