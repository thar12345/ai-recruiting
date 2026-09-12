import {
  crustCompanyCohortPersonConditionSchema,
  crustCompanyCohortSearchRequestSchema,
  strategyCompanyCohortPolicyV1,
  type CrustCompanyCohortPersonCondition,
  type CrustCompanyCohortSearchRequest,
} from "@provena/contracts";
import {
  normalizeStrategyCompanyCohortQueryV3,
  type StrategyCompanyCohortEmploymentV3,
  type StrategyCompanyCohortQueryV3,
  type StrategyFiltersV3,
} from "@provena/domain";

import { subtractClampedUtcMonths } from "./strategy-crustdata-compiler.ts";

export type CompileCompanyCohortSearchResult =
  | Readonly<{ ok: true; value: CrustCompanyCohortSearchRequest }>
  | Readonly<{ ok: false; errorCode: "company_cohort_query_invalid" }>;

const growthFields = Object.freeze({
  "3m": "headcount.growth_percent.3m",
  "6m": "headcount.growth_percent.6m",
  "12m": "headcount.growth_percent.12m",
} as const);

/**
 * Compile one provider-neutral cohort query into the only Company Search a
 * cohort route may send. Any anchor matches (name, domain or industry); every
 * company-level bound applies. The fundraise bound is anchored on the Run's
 * frozen as-of date, and the result is revalidated against the closed wire
 * schema, so a compiler change can never widen what is sent.
 */
export function compileStrategyCompanyCohortSearchRequest(
  input: Readonly<{ asOfDateUtc: string; query: StrategyCompanyCohortQueryV3 }>,
): CompileCompanyCohortSearchResult {
  const normalized = normalizeStrategyCompanyCohortQueryV3(input.query);
  if (!normalized.ok || !/^\d{4}-\d{2}-\d{2}$/u.test(input.asOfDateUtc)) {
    return Object.freeze({
      errorCode: "company_cohort_query_invalid" as const,
      ok: false as const,
    });
  }
  const query = normalized.value;
  const anchors: unknown[] = [];
  if (query.companyNames.length > 0) {
    anchors.push({
      field: "basic_info.name",
      type: "in",
      value: [...query.companyNames],
    });
  }
  if (query.companyDomains.length > 0) {
    anchors.push({
      field: "basic_info.primary_domain",
      type: "in",
      value: [...query.companyDomains],
    });
  }
  if (query.industries.length > 0) {
    anchors.push({
      field: "taxonomy.professional_network_industry",
      type: "in",
      value: [...query.industries],
    });
  }
  const bounds: unknown[] = [];
  if (query.headcountTotal?.minimum != null) {
    bounds.push({
      field: "headcount.total",
      type: "=>",
      value: query.headcountTotal.minimum,
    });
  }
  if (query.headcountTotal?.maximum != null) {
    bounds.push({
      field: "headcount.total",
      type: "=<",
      value: query.headcountTotal.maximum,
    });
  }
  if (query.headcountGrowth !== null) {
    bounds.push({
      field: growthFields[query.headcountGrowth.window],
      type: query.headcountGrowth.comparison === "gte" ? "=>" : "=<",
      value: query.headcountGrowth.percent,
    });
  }
  if (query.acquisitionStatus !== null) {
    bounds.push({
      field: "revenue.acquisition_status",
      type: "=",
      value: query.acquisitionStatus,
    });
  }
  if (query.lastFundraiseBeforeMonths !== null) {
    bounds.push({
      field: "funding.last_fundraise_date",
      type: "=<",
      value: subtractClampedUtcMonths(
        input.asOfDateUtc,
        query.lastFundraiseBeforeMonths,
      ),
    });
  }
  const parsed = crustCompanyCohortSearchRequestSchema.safeParse({
    fields: [...strategyCompanyCohortPolicyV1.searchFields],
    filters: {
      conditions: [{ conditions: anchors, op: "or" }, ...bounds],
      op: "and",
    },
    limit: query.companyLimit,
    sorts: strategyCompanyCohortPolicyV1.searchSorts.map((sort) => ({
      ...sort,
    })),
  });
  return parsed.success
    ? Object.freeze({ ok: true as const, value: parsed.data })
    : Object.freeze({
        errorCode: "company_cohort_query_invalid" as const,
        ok: false as const,
      });
}

/**
 * The condition a resolved cohort adds to its route's person request. The
 * recently-left variant pairs the past company identity with a recent
 * employment end; the account refuses a past-scoped end date, so the end date
 * is the all-employment path and is not correlated to the same employment.
 */
export function buildStrategyCompanyCohortPersonCondition(
  input: Readonly<{
    asOfDateUtc: string;
    employment: StrategyCompanyCohortEmploymentV3;
    leftWithinMonths: number | null;
    providerCompanyIds: readonly number[];
  }>,
): CrustCompanyCohortPersonCondition | null {
  const ids = [...new Set(input.providerCompanyIds)].sort(
    (left, right) => left - right,
  );
  const candidate =
    input.employment === "current"
      ? {
          field: "experience.employment_details.current.company_id",
          type: "in",
          value: ids,
        }
      : input.leftWithinMonths === null
        ? null
        : {
            conditions: [
              {
                field: "experience.employment_details.past.company_id",
                type: "in",
                value: ids,
              },
              {
                field: "experience.employment_details.end_date",
                type: "=>",
                value: subtractClampedUtcMonths(
                  input.asOfDateUtc,
                  input.leftWithinMonths,
                ),
              },
            ],
            op: "and",
          };
  if (candidate === null) return null;
  const parsed = crustCompanyCohortPersonConditionSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export type StrategyCompanyCohortGroundingItem = Readonly<{
  section: string;
  text: string;
}>;

function groundingKey(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * A generated cohort may name only companies and domains that an exact
 * Company Brain item states. Industries and bounds are company-level criteria
 * rather than claims about a named company, so they need no such evidence.
 */
export function strategyCompanyCohortIsGrounded(
  filters: StrategyFiltersV3,
  companyBrainItems: readonly StrategyCompanyCohortGroundingItem[],
): boolean {
  const evidence = companyBrainItems.map(
    (item) => ` ${groundingKey(item.text)} `,
  );
  const stated = (value: string) => {
    const key = groundingKey(value);
    return key !== "" && evidence.some((text) => text.includes(` ${key} `));
  };
  return (filters.routes ?? []).every(
    (route) =>
      route.kind !== "company_cohort" ||
      (route.companyQuery.companyNames.every(stated) &&
        route.companyQuery.companyDomains.every(
          (domain) =>
            stated(domain) ||
            stated(domain.slice(0, domain.lastIndexOf("."))),
        )),
  );
}

export function strategyCompanyCohortRouteLimits(
  filters: StrategyFiltersV3,
): readonly number[] {
  return Object.freeze(
    (filters.routes ?? []).flatMap((route) =>
      route.kind === "company_cohort" ? [route.companyQuery.companyLimit] : [],
    ),
  );
}

export function strategyHasCompanyCohortRoute(
  filters: StrategyFiltersV3,
): boolean {
  return strategyCompanyCohortRouteLimits(filters).length > 0;
}
