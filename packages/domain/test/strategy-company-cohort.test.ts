import { describe, expect, it } from "vitest";

import {
  canonicalStrategyJson,
  checksumStrategyContentV3,
  normalizeStrategyCompanyCohortQueryV3,
  normalizeStrategyContentV3,
  normalizeStrategyFiltersV3,
  renderStrategyFiltersV3,
  strategyRetrievalRoutesV3,
} from "../src/index.js";

const mappingContractId =
  "crust-person-search-2025-11-01.strategy-filters-v3" as const;

function title(id: string, value: string) {
  return {
    field: "current_title",
    id,
    kind: "set",
    polarity: "include",
    values: [value],
  } as const;
}

function cohortQuery(overrides: Record<string, unknown> = {}) {
  return {
    acquisitionStatus: null,
    companyDomains: ["plaid.com", "brex.com"],
    companyLimit: 25,
    companyNames: ["Ramp", "Mercury"],
    headcountGrowth: { comparison: "lte", percent: -10, window: "6m" },
    headcountTotal: { maximum: 5000, minimum: 100 },
    industries: [],
    lastFundraiseBeforeMonths: 24,
    ...overrides,
  };
}

function cohortRoute(overrides: Record<string, unknown> = {}) {
  return {
    childId: "competitor_alumni",
    companyQuery: cohortQuery(),
    employment: "recently_left",
    intent: "Recently left a competitor",
    kind: "company_cohort",
    leftWithinMonths: 12,
    share: 40,
    sort: "recently_changed_jobs",
    ...overrides,
  };
}

function filters(routes: unknown[]) {
  return {
    hardConstraints: [
      {
        field: "person_region",
        id: "nyc_region",
        kind: "set",
        polarity: "include",
        values: ["New York"],
      },
    ],
    root: {
      children: [
        title("core_ic", "Software Engineer"),
        title("competitor_alumni", "Backend Engineer"),
      ],
      id: "root",
      kind: "any",
    },
    routes,
    schemaVersion: 3,
  };
}

const filteredRoute = {
  childId: "core_ic",
  intent: "Core NYC ICs",
  kind: "filtered",
  share: 60,
  sort: "profile_updated",
};

const criteria = {
  items: [
    {
      description: "Builds production systems.",
      effect: "positive",
      hardConstraintFilterIds: [],
      id: "systems",
      label: "Systems",
      magnitude: 2,
      ordinal: 0,
      weightLabel: "medium",
    },
    {
      description: "The Role is based in the New York area.",
      effect: "hard_exclude",
      hardConstraintFilterIds: ["nyc_region"],
      id: "nyc_area",
      label: "New York area",
      magnitude: null,
      ordinal: 1,
      weightLabel: null,
    },
  ],
  schemaVersion: 1,
};

describe("Filters V3 company cohort routes", () => {
  it("normalizes a cohort route with canonical list order", () => {
    const normalized = normalizeStrategyFiltersV3(
      filters([filteredRoute, cohortRoute()]),
    );
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    const route = normalized.value.routes?.[1];
    expect(route?.kind).toBe("company_cohort");
    if (route?.kind !== "company_cohort") return;
    expect(route.companyQuery.companyNames).toEqual(["Mercury", "Ramp"]);
    expect(route.companyQuery.companyDomains).toEqual([
      "brex.com",
      "plaid.com",
    ]);
    const retrieval = strategyRetrievalRoutesV3(normalized.value);
    expect(retrieval.map((item) => [item.kind, item.ordinal])).toEqual([
      ["filtered", 0],
      ["company_cohort", 1],
    ]);
  });

  it("keeps the current-employment variant free of a recency window", () => {
    expect(
      normalizeStrategyFiltersV3(
        filters([
          filteredRoute,
          cohortRoute({ employment: "current", leftWithinMonths: null }),
        ]),
      ).ok,
    ).toBe(true);
    for (const invalidRoute of [
      cohortRoute({ employment: "current", leftWithinMonths: 6 }),
      cohortRoute({ employment: "recently_left", leftWithinMonths: null }),
      cohortRoute({ leftWithinMonths: 25 }),
      cohortRoute({ employment: "past" }),
    ]) {
      const result = normalizeStrategyFiltersV3(
        filters([filteredRoute, invalidRoute]),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("strategy_route_invalid");
    }
  });

  it("refuses cohort queries without an anchor or outside their bounds", () => {
    const refused = [
      cohortQuery({ companyDomains: [], companyNames: [], industries: [] }),
      cohortQuery({ companyLimit: 0 }),
      cohortQuery({ companyLimit: 51 }),
      cohortQuery({ companyNames: ["Ramp", "Ramp"] }),
      cohortQuery({ companyDomains: ["https://plaid.com"] }),
      cohortQuery({ headcountTotal: { maximum: 10, minimum: 100 } }),
      cohortQuery({ headcountTotal: { maximum: null, minimum: null } }),
      cohortQuery({
        headcountGrowth: { comparison: "lt", percent: -10, window: "6m" },
      }),
      cohortQuery({
        headcountGrowth: { comparison: "lte", percent: -10, window: "1m" },
      }),
      cohortQuery({ acquisitionStatus: "ipo" }),
      cohortQuery({ lastFundraiseBeforeMonths: 0 }),
      cohortQuery({ providerCompanyIds: [123] }),
      cohortQuery({
        companyNames: Array.from(
          { length: 11 },
          (_, index) => `Company ${index}`,
        ),
      }),
    ];
    for (const query of refused) {
      expect(normalizeStrategyCompanyCohortQueryV3(query).ok).toBe(false);
    }
  });

  it("never accepts a provider company identifier as a company name", () => {
    for (const name of ["631394", "12,345", " 42 "]) {
      expect(
        normalizeStrategyCompanyCohortQueryV3(
          cohortQuery({ companyNames: [name] }),
        ).ok,
      ).toBe(false);
    }
    expect(
      normalizeStrategyCompanyCohortQueryV3(
        cohortQuery({ companyNames: ["3M"] }),
      ).ok,
    ).toBe(true);
  });

  it("changes the checksum when the cohort query changes", async () => {
    const first = normalizeStrategyContentV3({
      criteria,
      filters: filters([filteredRoute, cohortRoute()]),
    });
    const second = normalizeStrategyContentV3({
      criteria,
      filters: filters([
        filteredRoute,
        cohortRoute({ companyQuery: cohortQuery({ companyLimit: 30 }) }),
      ]),
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(
      await checksumStrategyContentV3(first.value, mappingContractId),
    ).not.toBe(
      await checksumStrategyContentV3(second.value, mappingContractId),
    );
  });
});

describe("Filters V3 company cohort database parity", () => {
  // supabase/tests/87_strategy_company_cohort_routes.test.sql pins the same
  // vector, so the stored checksum and rendering cannot drift.
  it("matches the database checksum and rendering parity vector", async () => {
    const parity = normalizeStrategyContentV3({
      criteria,
      filters: filters([filteredRoute, cohortRoute()]),
    });
    expect(parity.ok).toBe(true);
    if (!parity.ok) return;
    expect(canonicalStrategyJson(parity.value.filters)).toBe(
      PARITY_FILTERS_JSON,
    );
    expect(
      await checksumStrategyContentV3(parity.value, mappingContractId),
    ).toBe(PARITY_CHECKSUM);
    expect(renderStrategyFiltersV3(parity.value.filters).split("\n")).toEqual(
      PARITY_RENDERING,
    );
  });
});

const PARITY_FILTERS_JSON =
  '{"hardConstraints":[{"field":"person_region","id":"nyc_region","kind":"set","polarity":"include","values":["New York"]}],"root":{"children":[{"field":"current_title","id":"core_ic","kind":"set","polarity":"include","values":["Software Engineer"]},{"field":"current_title","id":"competitor_alumni","kind":"set","polarity":"include","values":["Backend Engineer"]}],"id":"root","kind":"any"},"routes":[{"childId":"core_ic","intent":"Core NYC ICs","kind":"filtered","share":60,"sort":"profile_updated"},{"childId":"competitor_alumni","companyQuery":{"acquisitionStatus":null,"companyDomains":["brex.com","plaid.com"],"companyLimit":25,"companyNames":["Mercury","Ramp"],"headcountGrowth":{"comparison":"lte","percent":-10,"window":"6m"},"headcountTotal":{"maximum":5000,"minimum":100},"industries":[],"lastFundraiseBeforeMonths":24},"employment":"recently_left","intent":"Recently left a competitor","kind":"company_cohort","leftWithinMonths":12,"share":40,"sort":"recently_changed_jobs"}],"schemaVersion":3}';
const PARITY_CHECKSUM =
  "b03fc29955eb7bdb8899a083be9672714c0695eb13524d1a4de121d6a161db3f";
const PARITY_RENDERING = [
  'Targeting: (current title is any of "Software Engineer" OR current title is any of "Backend Engineer")',
  'Hard constraint: region is any of "New York"',
  'Route: "Core NYC ICs" retrieves core_ic by profile_updated for 60% of the batch',
  'Route: "Recently left a competitor" retrieves competitor_alumni by recently_changed_jobs for 40% of the batch from people who left one of up to 25 companies within 12 months with any of names "Mercury", "Ramp"; domains brex.com, plaid.com and headcount at least 100; headcount at most 5000; 6m headcount growth at most -10%; last fundraise more than 24 months ago',
];
