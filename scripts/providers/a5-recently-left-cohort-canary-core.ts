import { createHash, randomUUID } from "node:crypto";

import {
  compileStrategyCompanyCohortSearchRequest,
  type CompanyCohortSearchPort,
} from "@provena/application";
import { canonicalStrategyJson } from "@provena/domain";

/**
 * PRO-210 and PRO-213 recently-left company cohort verification. One Company
 * Search resolves a fixed synthetic cohort of small web-data companies;
 * bounded `limit: 1` Person Search counts then compare the requests a route
 * policy V2 Run sends (the cohort-only count and the past-role narrowed
 * request) with the Run 9 current-title request and with forms that bind the
 * employment end date and the title to the cohort employment itself. Output
 * is an aggregate allowlist: HTTP status, reported milli-credits, totals and
 * redacted validation prose. No company or person identifier, name, domain,
 * request identifier or credential crosses.
 */
const apiVersion = "2025-11-01" as const;
const asOfDateUtc = "2026-09-13" as const;
const leftWithinMonths = 12;
/** Twelve calendar months before the as-of date. */
const endedOnOrAfter = "2025-09-13" as const;
export const a5RecentlyLeftCohortCanaryCaseId =
  "recently_left_cohort_live_shape" as const;
/** Acceptance reserve the epic brief set on 2026-09-13 (was 200). */
export const a5RecentlyLeftCohortCanaryReserveCredits = 95;
/** Stop before any further request once reported spend reaches this ceiling. */
const cumulativeMilliCreditCeiling = 500;
const searchUrl = "https://api.crustdata.com/person/search" as const;

/** Public small web-data and AI-data companies; never candidates. */
const companyQuery = Object.freeze({
  acquisitionStatus: null,
  companyDomains: [
    "apify.com",
    "browserbase.com",
    "brightdata.com",
    "diffbot.com",
    "firecrawl.dev",
    "zyte.com",
  ],
  companyLimit: 6,
  companyNames: [],
  headcountGrowth: null,
  headcountTotal: null,
  industries: [],
  lastFundraiseBeforeMonths: null,
});

const coreTitle = Object.freeze({ phrase: "software engineer" });
const countryBoundary = Object.freeze({
  field: "basic_profile.location.country",
  type: "in",
  value: ["United States"],
});
const regionBoundary = Object.freeze({
  field: "basic_profile.location.state",
  type: "in",
  value: ["Connecticut", "New Jersey", "New York"],
});
/** The senior exclusion family every String AI route carries. */
const currentTitleExclusions = Object.freeze(
  ["Chief", "Director", "Founder", "Head of", "Manager", "Vice President"].map(
    (value) => ({
      field: "experience.employment_details.current.title",
      type: "(!)",
      value,
    }),
  ),
);

type WireNode = Readonly<Record<string, unknown>>;
const group = (op: "and" | "or", conditions: readonly unknown[]): WireNode => ({
  conditions,
  op,
});

/**
 * The count cases, built around the resolved identities. `ids` is replaced by
 * the resolved cohort at execution; the reviewed packet carries a marker.
 */
export function recentlyLeftCohortCountCases(ids: readonly number[] | string) {
  const pastCompany = {
    field: "experience.employment_details.past.company_id",
    type: "in",
    value: ids,
  };
  const anyCompany = {
    field: "experience.employment_details.company_id",
    type: "in",
    value: ids,
  };
  const anyEndDate = {
    field: "experience.employment_details.end_date",
    type: "=>",
    value: endedOnOrAfter,
  };
  const anyTitle = {
    field: "experience.employment_details.title",
    type: "(.)",
    value: coreTitle.phrase,
  };
  /** `private.company_cohort_person_condition` for a recently-left cohort. */
  const productionCohort = group("and", [pastCompany, anyEndDate]);
  const sameEmployment = group("and", [anyCompany, anyEndDate]);
  const sameEmploymentTitle = group("and", [anyCompany, anyEndDate, anyTitle]);
  /**
   * A cohort route template: the route child (a location boundary and, unless
   * null, a title phrase on the given tense) under the `any` root. Route policy
   * V2's `private.company_cohort_past_role_filter` moves the current-title
   * include to `past.title` and leaves the exclusions on `current.title`.
   */
  const template = (
    location: WireNode,
    titleTense: "current" | "past" | null,
  ) =>
    group("or", [
      group(
        "and",
        titleTense === null
          ? [location]
          : [
              location,
              {
                field: `experience.employment_details.${titleTense}.title`,
                type: "(.)",
                value: coreTitle.phrase,
              },
            ],
      ),
    ]);
  return Object.freeze([
    {
      id: "past_company_only",
      purpose: "cohort employment without recency",
      conditions: [group("and", [pastCompany])],
    },
    {
      id: "production_cohort_condition",
      purpose: "route policy V2 cohort-only count: the cohort condition alone",
      conditions: [productionCohort],
    },
    {
      id: "same_employment_condition",
      purpose: "company and end date on one untensed employment group",
      conditions: [sameEmployment],
    },
    {
      id: "split_employment_groups",
      purpose: "company and end date in separate outer groups",
      conditions: [group("and", [anyCompany]), group("and", [anyEndDate])],
    },
    {
      id: "same_employment_title_condition",
      purpose: "company, end date and title on one untensed employment group",
      conditions: [sameEmploymentTitle],
    },
    {
      id: "run9_template_us",
      purpose: "route policy V1 narrowed request: current-title template",
      conditions: [
        template(countryBoundary, "current"),
        ...currentTitleExclusions,
        productionCohort,
      ],
    },
    {
      id: "compiled_v2_template_us",
      purpose: "route policy V2 narrowed request: past-title template",
      conditions: [
        template(countryBoundary, "past"),
        ...currentTitleExclusions,
        productionCohort,
      ],
    },
    {
      id: "compiled_v2_template_nyc",
      purpose: "the V2 narrowed request inside the String AI location boundary",
      conditions: [
        template(regionBoundary, "past"),
        ...currentTitleExclusions,
        productionCohort,
      ],
    },
    {
      id: "bound_title_template_us",
      purpose: "location-only template with the same-employment title cohort",
      conditions: [
        template(countryBoundary, null),
        ...currentTitleExclusions,
        sameEmploymentTitle,
      ],
    },
    {
      id: "bound_title_template_nyc",
      purpose: "the bound form inside the String AI location boundary",
      conditions: [
        template(regionBoundary, null),
        ...currentTitleExclusions,
        sameEmploymentTitle,
      ],
    },
  ] as const);
}

export function recentlyLeftCohortCountRequest(
  conditions: readonly unknown[],
): WireNode {
  return {
    fields: ["crustdata_person_id"],
    filters: group("and", conditions),
    limit: 1,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
  };
}

/** Fixed, reviewable request packet. Nothing here pages, retries or replaces. */
export function a5RecentlyLeftCohortCanaryPlan() {
  const companySearch = compileStrategyCompanyCohortSearchRequest({
    asOfDateUtc,
    query: companyQuery as never,
  });
  if (!companySearch.ok)
    throw new Error("The canary cohort query did not compile.");
  const counts = recentlyLeftCohortCountCases("<resolved cohort ids>").map(
    (item) => ({
      id: item.id,
      purpose: item.purpose,
      request: recentlyLeftCohortCountRequest(item.conditions),
    }),
  );
  const packet = {
    apiVersion,
    asOfDateUtc,
    caseId: a5RecentlyLeftCohortCanaryCaseId,
    cohort: { employment: "recently_left", leftWithinMonths, endedOnOrAfter },
    companySearchRequest: companySearch.value,
    counts,
  };
  return Object.freeze({
    ...packet,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits:
      companySearch.value.limit * 30 + counts.length * 30,
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(packet))
      .digest("hex"),
    reserveCredits: a5RecentlyLeftCohortCanaryReserveCredits,
  });
}

export type A5RecentlyLeftCohortCanaryPlan = ReturnType<
  typeof a5RecentlyLeftCohortCanaryPlan
>;

export type A5RecentlyLeftCohortPostResult = Readonly<{
  status: number;
  creditsMilli: number | null;
  json: unknown;
}>;

export type A5RecentlyLeftCohortCanaryDependencies = Readonly<{
  now: () => number;
  sleep: (milliseconds: number) => Promise<void>;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: string;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /** Free account read; remaining credits or null when unknown. */
  readCredits: () => Promise<number | null>;
  createCompanySearch: () => Promise<CompanyCohortSearchPort>;
  /** One bounded POST to the reviewed Person Search origin only. */
  post: (
    url: typeof searchUrl,
    body: unknown,
  ) => Promise<A5RecentlyLeftCohortPostResult>;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function totalCount(json: unknown): number | null {
  if (!isRecord(json)) return null;
  const value = json.total_count ?? json.totalCount;
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}

/** Validation prose only: digits, URLs and addresses never cross. */
export function redactedProviderMessage(json: unknown): string | null {
  const candidates = isRecord(json)
    ? [json.error, json.message, json.detail, json.errors]
    : [json];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue;
    const text =
      typeof candidate === "string" ? candidate : JSON.stringify(candidate);
    return text
      .replace(/https?:\/\/\S+/giu, "<url>")
      .replace(/\S+@\S+/gu, "<email>")
      .replace(/\d+/gu, "<n>")
      .slice(0, 300);
  }
  return null;
}

export async function executeA5RecentlyLeftCohortCanary(
  command: Readonly<{
    authorizedRequestChecksum: string;
    sourceSha: string;
  }>,
  dependencies: A5RecentlyLeftCohortCanaryDependencies,
) {
  const plan = a5RecentlyLeftCohortCanaryPlan();
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: plan.caseId,
    requestChecksum: plan.requestChecksum,
    apiVersion: plan.apiVersion,
    estimatedMaximumMilliCredits: plan.estimatedMaximumMilliCredits,
  } as const;
  if (
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.authorizedRequestChecksum !== plan.requestChecksum
  )
    return { ...base, outcome: "authorization_mismatch", calls: [] } as const;
  if (
    !(await dependencies.claim({
      caseId: plan.caseId,
      requestChecksum: plan.requestChecksum,
      sourceSha: command.sourceSha,
    }))
  )
    return { ...base, outcome: "attempt_already_retained", calls: [] } as const;

  const calls: Record<string, unknown>[] = [];
  let spentMilli = 0;
  let stopped: string | null = null;
  const record = (entry: Record<string, unknown>) => {
    calls.push(entry);
    if (typeof entry.creditsMilli === "number")
      spentMilli += entry.creditsMilli;
    if (spentMilli >= cumulativeMilliCreditCeiling) stopped = "budget_ceiling";
  };
  const accountBefore = await dependencies.readCredits();
  if (
    accountBefore === null ||
    accountBefore < a5RecentlyLeftCohortCanaryReserveCredits
  )
    stopped = "reserve_protected";

  let providerCompanyIds: number[] = [];
  if (stopped === null) {
    const search = await dependencies.createCompanySearch();
    const outcome = await search.searchCompanyCohort(
      plan.companySearchRequest,
      {
        correlationId: randomUUID(),
        deadline: new Date(dependencies.now() + 30_000),
      },
    );
    providerCompanyIds =
      outcome.outcome === "accepted"
        ? [
            ...new Set(
              outcome.value.observations.map(
                (observation) => observation.providerCompanyId,
              ),
            ),
          ].sort((left, right) => left - right)
        : [];
    record({
      id: "company_cohort_search",
      endpoint: "company_search_adapter",
      providerDispatched: outcome.dispatched,
      providerOutcome: outcome.outcome,
      providerErrorCode:
        outcome.outcome === "accepted" ? null : outcome.errorCode,
      returnedCompanies: providerCompanyIds.length,
      providerTotalCount:
        outcome.outcome === "accepted" ? outcome.value.totalCount : null,
      creditsMilli: outcome.metadata.creditsUsedMilli,
    });
    if (providerCompanyIds.length === 0 && stopped === null)
      stopped = "cohort_empty";
    await dependencies.sleep(2_100);
  }

  if (stopped === null) {
    for (const item of recentlyLeftCohortCountCases(providerCompanyIds)) {
      if (stopped !== null) break;
      const result = await dependencies.post(
        searchUrl,
        recentlyLeftCohortCountRequest(item.conditions),
      );
      record({
        id: item.id,
        endpoint: "person_search_limit_1",
        httpStatus: result.status,
        creditsMilli: result.creditsMilli,
        totalCount: result.status < 400 ? totalCount(result.json) : null,
        error:
          result.status >= 400 ? redactedProviderMessage(result.json) : null,
      });
      if (result.status === 401 || result.status === 403)
        stopped = "unauthorized";
      await dependencies.sleep(2_100);
    }
  }

  const accountAfter =
    stopped === "reserve_protected"
      ? accountBefore
      : await dependencies.readCredits();
  return {
    ...base,
    outcome: stopped ?? "operator_review_required",
    reportedMilliCredits: spentMilli,
    accountCreditsBefore: accountBefore,
    accountCreditsAfter: accountAfter,
    calls,
  } as const;
}
