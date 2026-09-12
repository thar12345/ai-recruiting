import type { A5CompanyCohortCanaryInputs } from "./a5-company-cohort-canary-core.ts";

/** A fixed as-of date keeps every reviewed request checksum reproducible. */
const asOfDateUtc = "2026-09-12";

/**
 * Paid cohort requests come from the production compiler and condition
 * builder, so the canary proves exactly what a Run would send.
 */
export async function a5CompanyCohortCanaryInputs(): Promise<A5CompanyCohortCanaryInputs> {
  const {
    buildStrategyCompanyCohortPersonCondition,
    compileStrategyCompanyCohortSearchRequest,
  } = await import("@provena/application");
  const compile = (query: Record<string, unknown>) => {
    const compiled = compileStrategyCompanyCohortSearchRequest({
      asOfDateUtc,
      query: {
        acquisitionStatus: null,
        companyDomains: [],
        companyLimit: 5,
        companyNames: [],
        headcountGrowth: null,
        headcountTotal: null,
        industries: [],
        lastFundraiseBeforeMonths: null,
        ...query,
      } as never,
    });
    if (!compiled.ok) throw new Error("Canary cohort query invalid.");
    return compiled.value;
  };
  return {
    companySearchRequests: [
      {
        id: "competitor_domains_and_names",
        body: compile({
          companyDomains: ["brex.com", "plaid.com", "ramp.com"],
          companyLimit: 3,
          companyNames: ["Mercury"],
          headcountTotal: { maximum: null, minimum: 50 },
        }),
      },
      {
        id: "distressed_industry_bounds",
        body: compile({
          companyLimit: 2,
          headcountGrowth: { comparison: "lte", percent: -10, window: "6m" },
          headcountTotal: { maximum: 5000, minimum: 200 },
          industries: ["Financial Services", "Software Development"],
          lastFundraiseBeforeMonths: 24,
        }),
      },
    ],
    personBaseFilter: {
      conditions: [
        {
          field: "experience.employment_details.title",
          type: "(.)",
          value: "engineer",
        },
      ],
      op: "or",
    },
    personConditions: (providerCompanyIds) => {
      const current = buildStrategyCompanyCohortPersonCondition({
        asOfDateUtc,
        employment: "current",
        leftWithinMonths: null,
        providerCompanyIds,
      });
      const recentlyLeft = buildStrategyCompanyCohortPersonCondition({
        asOfDateUtc,
        employment: "recently_left",
        leftWithinMonths: 12,
        providerCompanyIds,
      });
      if (current === null || recentlyLeft === null)
        throw new Error("Canary cohort condition invalid.");
      return { current, recentlyLeft };
    },
  };
}
