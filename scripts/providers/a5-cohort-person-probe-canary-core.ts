import { createHash, randomUUID } from "node:crypto";

import {
  buildStrategyCompanyCohortPersonCondition,
  buildStrategyPoolProbeRequest,
  compileStrategyCompanyCohortSearchRequest,
  compileStrategyCrustdataFilters,
  compileStrategyCrustdataRoutes,
  type CompanyCohortSearchPort,
  type StrategyPoolProbePort,
} from "@provena/application";
import { strategyCrustdataMappingContractIdV3 } from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

/**
 * PRO-203 company cohort person-pool probe verification. One Company Search
 * resolves a fixed synthetic cohort; two `limit: 1` probes then count the
 * exact person request a Run's worker counts for a resolved cohort: the route
 * template's filters with the cohort condition appended as the last outer AND
 * condition. Output is an aggregate allowlist: no company or person
 * identifier, name, domain, request identifier or credential crosses.
 */
const apiVersion = "2025-11-01" as const;
const asOfDateUtc = "2026-09-13" as const;
export const a5CohortPersonProbeCanaryCaseId =
  "cohort_person_probe_templates" as const;
export const a5CohortPersonProbeCanaryReserveCredits = 200;
/** Stop before any further request once reported spend reaches this ceiling. */
const cumulativeMilliCreditCeiling = 600;

/** The synthetic companies the A5-24 canary already used; never candidates. */
const companyQuery = Object.freeze({
  acquisitionStatus: null,
  companyDomains: ["brex.com", "plaid.com", "ramp.com"],
  companyLimit: 3,
  companyNames: [],
  headcountGrowth: null,
  headcountTotal: null,
  industries: [],
  lastFundraiseBeforeMonths: null,
});

const locationBoundary = Object.freeze({
  field: "person_region",
  id: "nyc_area",
  kind: "set",
  polarity: "include",
  values: ["Connecticut", "New Jersey", "New York"],
});

const seniorExclusions = [
  ["exclude_founder", "Founder"],
  ["exclude_chief", "Chief"],
  ["exclude_vice_president", "Vice President"],
  ["exclude_director", "Director"],
  ["exclude_manager", "Manager"],
  ["exclude_head_of", "Head of"],
].map(([id, value]) => ({
  field: "current_title",
  id,
  kind: "text",
  match: "phrase",
  polarity: "exclude",
  value,
}));

export const a5CohortPersonProbeVariants = Object.freeze([
  "narrow",
  "broad",
] as const);
export type A5CohortPersonProbeVariant =
  (typeof a5CohortPersonProbeVariants)[number];

/**
 * The narrow child is the shape the end-state run froze: the location
 * boundary, five individual-contributor title anchors and a current job
 * function. The broad child keeps the location boundary and one core title
 * family only, leaving the cohort to do the narrowing.
 */
function child(variant: A5CohortPersonProbeVariant) {
  return variant === "narrow"
    ? {
        children: [
          locationBoundary,
          {
            id: "ic_engineer",
            kind: "same_employment",
            predicate: {
              children: [
                {
                  field: "current_title",
                  id: "ic_titles",
                  kind: "set",
                  polarity: "include",
                  values: [
                    "Backend Engineer",
                    "Data Engineer",
                    "Infrastructure Engineer",
                    "Platform Engineer",
                    "Software Engineer",
                  ],
                },
                {
                  field: "current_function",
                  id: "engineering_function",
                  kind: "enum_set",
                  values: ["Engineering"],
                },
              ],
              id: "ic_engineer_predicate",
              kind: "all",
            },
            scope: "current",
          },
        ],
        id: "cohort_template",
        kind: "all",
      }
    : {
        children: [
          locationBoundary,
          {
            field: "current_title",
            id: "core_title",
            kind: "text",
            match: "all_words",
            polarity: "include",
            value: "software engineer",
          },
        ],
        id: "cohort_template",
        kind: "all",
      };
}

function filters(variant: A5CohortPersonProbeVariant) {
  return {
    hardConstraints: seniorExclusions,
    root: { children: [child(variant)], id: "root", kind: "any" },
    routes: [
      {
        childId: "cohort_template",
        companyQuery,
        employment: "recently_left",
        intent: "Recently left a synthetic cohort company",
        kind: "company_cohort",
        leftWithinMonths: 12,
        share: 100,
        sort: "recently_changed_jobs",
      },
    ],
    schemaVersion: 3,
  };
}

type WireNode = Readonly<Record<string, unknown>>;

/** Leaf conditions of a wire filter by field; values never leave. */
export function wireLeafFields(
  node: unknown,
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  const visit = (value: unknown) => {
    if (typeof value !== "object" || value === null) return;
    const record = value as WireNode;
    if (typeof record.field === "string") {
      counts[record.field] = (counts[record.field] ?? 0) + 1;
      return;
    }
    if (Array.isArray(record.conditions)) record.conditions.forEach(visit);
  };
  visit(node);
  return Object.freeze(
    Object.fromEntries(
      Object.entries(counts).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
  );
}

async function compiledTemplate(variant: A5CohortPersonProbeVariant) {
  const content = filters(variant);
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc,
    filters: content as Parameters<
      typeof compileStrategyCrustdataFilters
    >[0]["filters"],
    mappingContractId: strategyCrustdataMappingContractIdV3,
  });
  if (!compiled.ok)
    throw new Error(`The ${variant} canary Strategy did not compile.`);
  const routes = await compileStrategyCrustdataRoutes({
    compiled: compiled.value,
    filters: content as Parameters<
      typeof compileStrategyCrustdataRoutes
    >[0]["filters"],
  });
  if (!routes.ok || routes.value.length !== 1)
    throw new Error(`The ${variant} canary route did not compile.`);
  const route = routes.value[0]!;
  if (route.kind !== "company_cohort" || route.cohort === null)
    throw new Error(`The ${variant} canary route is not a company cohort.`);
  return Object.freeze({
    compilerId: compiled.value.compilerId,
    mappingContractId: compiled.value.mappingContractId,
    variant,
    wireFilter: route.wireFilter,
  });
}

/** Fixed, reviewable request packet. Nothing here pages, retries or replaces. */
export async function a5CohortPersonProbeCanaryPlan() {
  const companySearch = compileStrategyCompanyCohortSearchRequest({
    asOfDateUtc,
    query: companyQuery as never,
  });
  if (!companySearch.ok)
    throw new Error("The canary cohort query did not compile.");
  const templates = [];
  for (const variant of a5CohortPersonProbeVariants)
    templates.push(await compiledTemplate(variant));
  const packet = {
    apiVersion,
    asOfDateUtc,
    caseId: a5CohortPersonProbeCanaryCaseId,
    companySearchRequest: companySearch.value,
    cohort: { employment: "recently_left", leftWithinMonths: 12 },
    templates,
  };
  return Object.freeze({
    ...packet,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits:
      companySearch.value.limit * 30 + templates.length * 30,
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(packet))
      .digest("hex"),
    reserveCredits: a5CohortPersonProbeCanaryReserveCredits,
  });
}

export type A5CohortPersonProbeCanaryPlan = Awaited<
  ReturnType<typeof a5CohortPersonProbeCanaryPlan>
>;

export type A5CohortPersonProbeCanaryDependencies = Readonly<{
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
  createPoolProbe: () => Promise<StrategyPoolProbePort>;
}>;

/**
 * The exact person request a resolved cohort binds, as settlement freezes
 * it: the template's outer AND conditions with the cohort condition last.
 */
export function cohortPersonProbeFilter(
  wireFilter: unknown,
  cohortCondition: unknown,
): unknown {
  const template = wireFilter as WireNode;
  return {
    ...template,
    conditions: [
      ...((template.conditions as readonly unknown[] | undefined) ?? []),
      cohortCondition,
    ],
  };
}

export async function executeA5CohortPersonProbeCanary(
  command: Readonly<{
    authorizedRequestChecksum: string;
    sourceSha: string;
  }>,
  dependencies: A5CohortPersonProbeCanaryDependencies,
) {
  const plan = await a5CohortPersonProbeCanaryPlan();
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
    accountBefore < a5CohortPersonProbeCanaryReserveCredits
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
        ? outcome.value.observations.map(
            (observation) => observation.providerCompanyId,
          )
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

  const condition =
    providerCompanyIds.length === 0
      ? null
      : buildStrategyCompanyCohortPersonCondition({
          asOfDateUtc,
          employment: "recently_left",
          leftWithinMonths: 12,
          providerCompanyIds,
        });
  if (stopped === null && condition === null)
    stopped = "cohort_condition_invalid";

  if (stopped === null) {
    const probe = await dependencies.createPoolProbe();
    for (const template of plan.templates) {
      if (stopped !== null) break;
      const filter = cohortPersonProbeFilter(template.wireFilter, condition);
      let request: Awaited<
        ReturnType<typeof buildStrategyPoolProbeRequest>
      >["request"];
      try {
        ({ request } = await buildStrategyPoolProbeRequest({
          compilerId: template.compilerId,
          mappingContractId: template.mappingContractId,
          wireFilter: filter as never,
        }));
      } catch {
        record({
          id: `probe_${template.variant}`,
          endpoint: "search_pool_probe_adapter",
          variant: template.variant,
          schemaAccepted: false,
          templateLeafFields: wireLeafFields(template.wireFilter),
          creditsMilli: null,
        });
        continue;
      }
      const observation = await probe.probe(request);
      record({
        id: `probe_${template.variant}`,
        endpoint: "search_pool_probe_adapter",
        variant: template.variant,
        schemaAccepted: true,
        requestShape: {
          fields: request.fields,
          limit: request.limit,
          sortCount: request.sorts.length,
          outerConditionCount: (
            (request.filters as WireNode).conditions as readonly unknown[]
          ).length,
          lastOuterConditionIsCohort:
            canonicalStrategyJson(
              (
                (request.filters as WireNode).conditions as readonly unknown[]
              ).at(-1),
            ) === canonicalStrategyJson(condition),
        },
        templateLeafFields: wireLeafFields(template.wireFilter),
        providerDispatched: observation.providerDispatched,
        providerOutcome: observation.providerOutcome,
        providerErrorCode: observation.providerErrorCode,
        totalCount: observation.totalCount,
        creditsMilli: observation.creditsUsedMilli,
        usageOutcome: observation.usageOutcome,
      });
      await dependencies.sleep(2_100);
    }
  }

  const accountAfter = await dependencies.readCredits();
  return {
    ...base,
    outcome: stopped ?? "operator_review_required",
    reportedMilliCredits: spentMilli,
    accountCreditsBefore: accountBefore,
    accountCreditsAfter: accountAfter,
    calls,
  } as const;
}
