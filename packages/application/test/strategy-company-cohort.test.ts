import {
  crustCompanyCohortSearchRequestSchema,
  strategyCompanyCohortPolicyV1,
  strategyCompanyCohortRunReservationMilliCredits,
} from "@provena/contracts";
import {
  normalizeStrategyFiltersV3,
  type StrategyCompanyCohortQueryV3,
  type StrategyFiltersV3,
} from "@provena/domain";
import {
  buildRoutedStrategyGenerationInput,
  routedStrategyGenerationOutput,
} from "@provena/testkit";
import { describe, expect, it } from "vitest";

import {
  buildStrategyCompanyCohortPersonCondition,
  compileStrategyCompanyCohortSearchRequest,
  strategyCompanyCohortIsGrounded,
  strategyCompanyCohortRouteLimits,
} from "../src/index.ts";
import { validateGeneratedStrategyOutput } from "../src/strategy-generation.ts";

function query(
  overrides: Partial<StrategyCompanyCohortQueryV3> = {},
): StrategyCompanyCohortQueryV3 {
  return {
    acquisitionStatus: null,
    companyDomains: [],
    companyLimit: 25,
    companyNames: [],
    headcountGrowth: null,
    headcountTotal: null,
    industries: [],
    lastFundraiseBeforeMonths: null,
    ...overrides,
  };
}

function routedFilters(companyQuery: StrategyCompanyCohortQueryV3) {
  const normalized = normalizeStrategyFiltersV3({
    hardConstraints: [],
    root: {
      children: [
        {
          field: "current_title",
          id: "core_ic",
          kind: "set",
          polarity: "include",
          values: ["Software Engineer"],
        },
        {
          field: "any_title",
          id: "alumni",
          kind: "set",
          polarity: "include",
          values: ["Software Engineer"],
        },
      ],
      id: "root",
      kind: "any",
    },
    routes: [
      {
        childId: "core_ic",
        intent: "Core engineers",
        kind: "filtered",
        share: 50,
        sort: "profile_updated",
      },
      {
        childId: "alumni",
        companyQuery,
        employment: "recently_left",
        intent: "Left a competitor",
        kind: "company_cohort",
        leftWithinMonths: 6,
        share: 50,
        sort: "recently_changed_jobs",
      },
    ],
    schemaVersion: 3,
  });
  if (!normalized.ok) throw new Error(normalized.error.code);
  return normalized.value as StrategyFiltersV3;
}

describe("company cohort Search compiler", () => {
  it("compiles competitor anchors and every bound into the closed request", () => {
    const compiled = compileStrategyCompanyCohortSearchRequest({
      asOfDateUtc: "2026-03-31",
      query: query({
        acquisitionStatus: "acquired",
        companyDomains: ["plaid.com", "brex.com"],
        companyLimit: 12,
        companyNames: ["Ramp"],
        headcountGrowth: { comparison: "lte", percent: -15, window: "12m" },
        headcountTotal: { maximum: 2000, minimum: 50 },
        industries: ["Financial Services"],
        lastFundraiseBeforeMonths: 1,
      }),
    });
    expect(compiled).toEqual({
      ok: true,
      value: {
        fields: [...strategyCompanyCohortPolicyV1.searchFields],
        filters: {
          conditions: [
            {
              conditions: [
                { field: "basic_info.name", type: "in", value: ["Ramp"] },
                {
                  field: "basic_info.primary_domain",
                  type: "in",
                  value: ["brex.com", "plaid.com"],
                },
                {
                  field: "taxonomy.professional_network_industry",
                  type: "in",
                  value: ["Financial Services"],
                },
              ],
              op: "or",
            },
            { field: "headcount.total", type: "=>", value: 50 },
            { field: "headcount.total", type: "=<", value: 2000 },
            { field: "headcount.growth_percent.12m", type: "=<", value: -15 },
            {
              field: "revenue.acquisition_status",
              type: "=",
              value: "acquired",
            },
            // One month before March 31 clamps to the last day of February.
            {
              field: "funding.last_fundraise_date",
              type: "=<",
              value: "2026-02-28",
            },
          ],
          op: "and",
        },
        limit: 12,
        sorts: [
          { field: "headcount.total", order: "desc" },
          { field: "crustdata_company_id", order: "asc" },
        ],
      },
    });
  });

  it("compiles a names-only cohort without bounds", () => {
    const compiled = compileStrategyCompanyCohortSearchRequest({
      asOfDateUtc: "2026-09-12",
      query: query({ companyLimit: 3, companyNames: ["Mercury"] }),
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value.filters.conditions).toEqual([
      {
        conditions: [
          { field: "basic_info.name", type: "in", value: ["Mercury"] },
        ],
        op: "or",
      },
    ]);
    expect(
      crustCompanyCohortSearchRequestSchema.safeParse({
        ...compiled.value,
        limit: 51,
      }).success,
    ).toBe(false);
  });

  it("refuses an unanchored or malformed query and a malformed date", () => {
    expect(
      compileStrategyCompanyCohortSearchRequest({
        asOfDateUtc: "2026-09-12",
        query: query(),
      }).ok,
    ).toBe(false);
    expect(
      compileStrategyCompanyCohortSearchRequest({
        asOfDateUtc: "12 September",
        query: query({ companyNames: ["Ramp"] }),
      }).ok,
    ).toBe(false);
  });
});

describe("company cohort person conditions", () => {
  it("builds the current-employment identity condition in ascending order", () => {
    expect(
      buildStrategyCompanyCohortPersonCondition({
        asOfDateUtc: "2026-09-12",
        employment: "current",
        leftWithinMonths: null,
        providerCompanyIds: [30, 10, 20, 10],
      }),
    ).toEqual({
      field: "experience.employment_details.current.company_id",
      type: "in",
      value: [10, 20, 30],
    });
  });

  it("pairs a past company identity with the all-employment end-date path", () => {
    expect(
      buildStrategyCompanyCohortPersonCondition({
        asOfDateUtc: "2026-09-12",
        employment: "recently_left",
        leftWithinMonths: 12,
        providerCompanyIds: [42],
      }),
    ).toEqual({
      conditions: [
        {
          field: "experience.employment_details.past.company_id",
          type: "in",
          value: [42],
        },
        {
          field: "experience.employment_details.end_date",
          type: "=>",
          value: "2025-09-12",
        },
      ],
      op: "and",
    });
  });

  it("never builds an unbounded condition from an empty cohort", () => {
    expect(
      buildStrategyCompanyCohortPersonCondition({
        asOfDateUtc: "2026-09-12",
        employment: "current",
        leftWithinMonths: null,
        providerCompanyIds: [],
      }),
    ).toBeNull();
    expect(
      buildStrategyCompanyCohortPersonCondition({
        asOfDateUtc: "2026-09-12",
        employment: "current",
        leftWithinMonths: null,
        providerCompanyIds: Array.from({ length: 51 }, (_, id) => id + 1),
      }),
    ).toBeNull();
  });
});

describe("generated company cohort routes", () => {
  async function validate(companyNames: readonly string[]) {
    const input = await buildRoutedStrategyGenerationInput();
    const groundedInput = {
      ...input,
      companyBrain: {
        ...input.companyBrain,
        items: [
          ...input.companyBrain.items,
          {
            contentChecksum: "c".repeat(64),
            coordinates: null,
            ordinal: 1,
            section: "competitor" as const,
            sourceKey: "company_source_002",
            text: "Competes with Ramp for developer tooling buyers.",
          },
        ],
      },
    };
    const output = routedStrategyGenerationOutput(
      "Software Engineer",
      "Backend Engineer",
    );
    const [coreRoute] = output.content.filters.routes;
    const cohortOutput = {
      ...output,
      content: {
        ...output.content,
        filters: {
          ...output.content.filters,
          routes: [
            coreRoute,
            {
              childId: "mover_titles",
              companyQuery: query({ companyLimit: 20, companyNames }),
              employment: "recently_left",
              intent: "Left a competitor",
              kind: "company_cohort",
              leftWithinMonths: 12,
              share: 40,
              sort: "recently_changed_jobs",
            },
          ],
        },
      },
    };
    return validateGeneratedStrategyOutput(groundedInput, cohortOutput);
  }

  it("accepts a cohort that names a company the Company Brain states", async () => {
    await expect(validate(["Ramp"])).resolves.toMatchObject({ ok: true });
  });

  it("rejects a cohort that names a company the Company Brain never states", async () => {
    await expect(validate(["Mercury"])).resolves.toMatchObject({
      errorCode: "strategy_sources_invalid",
      ok: false,
      validationErrorCode: "strategy_company_cohort_ungrounded",
    });
  });
});

describe("company cohort grounding and reservation", () => {
  const companyBrain = [
    {
      section: "competitors",
      text: "Main competitors are Ramp and Brex (brex.com) in corporate cards.",
    },
  ];

  it("accepts names and domains the Company Brain states", () => {
    expect(
      strategyCompanyCohortIsGrounded(
        routedFilters(
          query({ companyDomains: ["brex.com"], companyNames: ["Ramp"] }),
        ),
        companyBrain,
      ),
    ).toBe(true);
  });

  it("refuses a company the Company Brain never names", () => {
    expect(
      strategyCompanyCohortIsGrounded(
        routedFilters(query({ companyNames: ["Mercury"] })),
        companyBrain,
      ),
    ).toBe(false);
    expect(
      strategyCompanyCohortIsGrounded(
        routedFilters(query({ companyDomains: ["mercury.com"] })),
        companyBrain,
      ),
    ).toBe(false);
    // Industries are company-level criteria and need no named evidence.
    expect(
      strategyCompanyCohortIsGrounded(
        routedFilters(query({ industries: ["Financial Services"] })),
        companyBrain,
      ),
    ).toBe(true);
  });

  it("reserves every profile and every cohort company", () => {
    const filters = routedFilters(
      query({ companyLimit: 40, companyNames: ["Ramp"] }),
    );
    const companyLimits = strategyCompanyCohortRouteLimits(filters);
    expect(companyLimits).toEqual([40]);
    expect(
      strategyCompanyCohortRunReservationMilliCredits({
        batchSize: 100,
        companyLimits,
      }),
    ).toBe(100 * 30 + 40 * 30);
    expect(
      strategyCompanyCohortRunReservationMilliCredits({
        batchSize: 500,
        companyLimits: [50, 50, 50, 50],
      }),
    ).toBe(15_000 + strategyCompanyCohortPolicyV1.runMaximumMilliCredits);
  });

  it("keeps provider company identifiers out of Strategy content", () => {
    const filters = routedFilters(query({ companyNames: ["Ramp"] }));
    const serialized = JSON.stringify(filters);
    expect(serialized).not.toMatch(/company_id|providerCompanyId|crustdata/u);
  });
});
