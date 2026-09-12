import { createHash } from "node:crypto";

import {
  buildStrategyPoolProbeRequest,
  compileStrategyCrustdataFilters,
  compileStrategyCrustdataRoutes,
  type StrategyPoolProbePort,
} from "@provena/application";
import {
  strategyCrustdataGoldenVectorsV3,
  strategyCrustdataMappingContractIdV3,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

const asOfDateUtc = "2026-09-12";
const searchUrl = "https://api.crustdata.com/person/search";
/** Stop before any further request once reported spend reaches this ceiling. */
const cumulativeMilliCreditCeiling = 2_000;
const reserveCredits = 200;

export type A5RoutesCanaryCase =
  | "strategy_routes_account_shapes"
  | "strategy_routes_sort_field_inventory"
  | "strategy_routes_sort_recheck";

export const a5RoutesCanaryCases: readonly A5RoutesCanaryCase[] = [
  "strategy_routes_account_shapes",
  "strategy_routes_sort_field_inventory",
  "strategy_routes_sort_recheck",
];

/**
 * The reviewed NYC senior individual-contributor vector with a third
 * "active movers" alternative, expressed as three named routes.
 */
function routedNycSeniorIcFilters() {
  const vector = strategyCrustdataGoldenVectorsV3.find(
    (candidate) => candidate.id === "nyc_senior_ic",
  );
  if (!vector) throw new Error("A reviewed canary vector is missing.");
  const filters = vector.input.filters;
  return {
    ...filters,
    root: {
      ...filters.root,
      children: [
        ...filters.root.children,
        {
          children: [
            {
              field: "current_title",
              id: "mover_titles",
              kind: "set",
              polarity: "include",
              values: ["Backend Engineer", "Software Engineer"],
            },
            {
              field: "recently_changed_jobs",
              id: "recent_mover",
              kind: "boolean",
              value: true,
            },
          ],
          id: "active_movers",
          kind: "all",
        },
      ],
    },
    routes: [
      {
        childId: "senior_engineer",
        intent: "Core NYC ICs",
        kind: "filtered",
        share: 50,
        sort: "profile_updated",
      },
      {
        childId: "staff_title",
        intent: "Staff engineers with long tenure",
        kind: "filtered",
        share: 20,
        sort: "company_tenure",
      },
      {
        childId: "active_movers",
        intent: "Active movers",
        kind: "filtered",
        share: 30,
        sort: "recently_changed_jobs",
      },
    ],
  };
}

const identitySort = { field: "crustdata_person_id", order: "asc" } as const;

/**
 * The candidate route orders as first reviewed, pinned literally so this
 * packet's checksum stays reproducible after the account refused two of them.
 */
const sortCases = [
  {
    id: "sort_recently_changed_jobs_desc",
    sorts: [{ field: "recently_changed_jobs", order: "desc" }, identitySort],
    limit: 3,
    observe: null,
  },
  {
    id: "sort_role_started_asc",
    sorts: [
      {
        field: "experience.employment_details.current.start_date",
        order: "asc",
      },
      identitySort,
    ],
    limit: 3,
    observe: { key: "start_date", order: "asc" },
  },
  {
    id: "sort_current_start_date_desc",
    sorts: [
      {
        field: "experience.employment_details.current.start_date",
        order: "desc",
      },
      { field: "crustdata_person_id", order: "asc" },
    ],
    limit: 3,
    observe: { key: "start_date", order: "desc" },
  },
  {
    id: "sort_company_tenure_desc",
    sorts: [
      {
        field: "experience.employment_details.current.years_at_company_raw",
        order: "desc",
      },
      identitySort,
    ],
    limit: 3,
    observe: { key: "years_at_company_raw", order: "desc" },
  },
  {
    id: "sort_profile_updated_desc",
    sorts: [{ field: "metadata.updated_at", order: "desc" }, identitySort],
    limit: 1,
    observe: null,
  },
] as const;

async function compiledCanaryRoutes() {
  const filters = routedNycSeniorIcFilters();
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc,
    filters: filters as Parameters<
      typeof compileStrategyCrustdataFilters
    >[0]["filters"],
    mappingContractId: strategyCrustdataMappingContractIdV3,
  });
  if (!compiled.ok)
    throw new Error("The reviewed canary Strategy did not compile.");
  const routes = await compileStrategyCrustdataRoutes({
    compiled: compiled.value,
    filters: filters as Parameters<
      typeof compileStrategyCrustdataRoutes
    >[0]["filters"],
  });
  if (!routes.ok)
    throw new Error("The reviewed canary routes did not compile.");
  return routes.value;
}

/**
 * The account refused both employment-date sort paths. One more refused sort
 * returns the provider's complete supported sort-field list at no charge.
 */
async function sortFieldInventoryPlan() {
  const routes = await compiledCanaryRoutes();
  const packet = {
    apiVersion: "2025-11-01",
    asOfDateUtc,
    probes: [] as readonly never[],
    samples: [
      {
        id: "sort_field_inventory",
        observe: null,
        body: {
          fields: ["crustdata_person_id"],
          filters: routes[0]!.wireFilter,
          limit: 1,
          sorts: [
            {
              field: "experience.employment_details.current.start_date",
              order: "asc",
            },
          ],
        },
      },
    ],
  };
  return Object.freeze({
    ...packet,
    caseId: "strategy_routes_sort_field_inventory" as const,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits: 30,
    maximumReturnedProfiles: 1,
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(packet))
      .digest("hex"),
    reserveCredits,
  });
}

/**
 * The inventory lists employment start date and company tenure only across
 * every employment. Three small samples show which order those paths give
 * before a route order is pinned to them.
 */
async function sortRecheckPlan() {
  const routes = await compiledCanaryRoutes();
  const fields = [
    "crustdata_person_id",
    "experience.employment_details.current",
    "experience.employment_details.past",
  ];
  const packet = {
    apiVersion: "2025-11-01",
    asOfDateUtc,
    probes: [] as readonly never[],
    samples: [
      {
        id: "sort_employment_start_date_asc",
        observe: { key: "start_date", order: "asc" },
        body: {
          fields,
          filters: routes[0]!.wireFilter,
          limit: 3,
          sorts: [
            { field: "experience.employment_details.start_date", order: "asc" },
            identitySort,
          ],
        },
      },
      {
        id: "sort_employment_start_date_desc",
        observe: { key: "start_date", order: "desc" },
        body: {
          fields,
          filters: routes[0]!.wireFilter,
          limit: 3,
          sorts: [
            {
              field: "experience.employment_details.start_date",
              order: "desc",
            },
            identitySort,
          ],
        },
      },
      {
        id: "sort_employment_years_at_company_desc",
        observe: { key: "years_at_company_raw", order: "desc" },
        body: {
          fields,
          filters: routes[0]!.wireFilter,
          limit: 3,
          sorts: [
            {
              field: "experience.employment_details.years_at_company_raw",
              order: "desc",
            },
            identitySort,
          ],
        },
      },
    ],
  } as const;
  return Object.freeze({
    ...packet,
    caseId: "strategy_routes_sort_recheck" as const,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits: 270,
    maximumReturnedProfiles: 9,
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(packet))
      .digest("hex"),
    reserveCredits,
  });
}

/** Fixed, reviewable request packet. Nothing here pages, retries or replaces. */
export async function a5RoutesCanaryPlan(
  caseId: A5RoutesCanaryCase = "strategy_routes_account_shapes",
) {
  if (caseId === "strategy_routes_sort_field_inventory")
    return sortFieldInventoryPlan();
  if (caseId === "strategy_routes_sort_recheck") return sortRecheckPlan();
  const filters = routedNycSeniorIcFilters();
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc,
    filters: filters as Parameters<
      typeof compileStrategyCrustdataFilters
    >[0]["filters"],
    mappingContractId: strategyCrustdataMappingContractIdV3,
  });
  if (!compiled.ok)
    throw new Error("The reviewed canary Strategy did not compile.");
  const routes = await compileStrategyCrustdataRoutes({
    compiled: compiled.value,
    filters: filters as Parameters<
      typeof compileStrategyCrustdataRoutes
    >[0]["filters"],
  });
  if (!routes.ok)
    throw new Error("The reviewed canary routes did not compile.");
  const probes = [];
  for (const route of routes.value) {
    probes.push({
      id: `probe_route_${route.ordinal}`,
      routeSort: route.kind === "filtered" ? route.sort : null,
      request: (
        await buildStrategyPoolProbeRequest({
          ...compiled.value,
          wireFilter: route.wireFilter,
        })
      ).request,
    });
  }
  const coreFilter = routes.value[0]!.wireFilter;
  const samples = sortCases.map((sortCase) => ({
    id: sortCase.id,
    observe: sortCase.observe,
    body: {
      fields: ["crustdata_person_id", "experience.employment_details.current"],
      filters: coreFilter,
      limit: sortCase.limit,
      sorts: sortCase.sorts,
    },
  }));
  const packet = { apiVersion: "2025-11-01", asOfDateUtc, probes, samples };
  return Object.freeze({
    ...packet,
    caseId: "strategy_routes_account_shapes" as const,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits:
      probes.length * 30 +
      sortCases.reduce((total, sortCase) => total + sortCase.limit * 30, 0),
    maximumReturnedProfiles:
      probes.length +
      sortCases.reduce((total, sortCase) => total + sortCase.limit, 0),
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(packet))
      .digest("hex"),
    reserveCredits,
  });
}

export type A5RoutesCanaryPlan = Awaited<ReturnType<typeof a5RoutesCanaryPlan>>;

type HttpResult = Readonly<{
  status: number;
  creditsMilli: number | null;
  json: unknown;
}>;

export type A5RoutesCanaryDependencies = Readonly<{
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
  /** Free account read; returns remaining credits or null when unknown. */
  readCredits: () => Promise<number | null>;
  /** Fixed-origin POST; the command layer adds the credential header. */
  post: (url: string, body: unknown) => Promise<HttpResult>;
  createPoolProbe: () => Promise<StrategyPoolProbePort>;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Provider validation prose carries our synthetic literals, never person data. */
function providerMessage(json: unknown): string | null {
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
      .slice(0, 300);
  }
  return null;
}

/** Every field name in a provider "Supported sort fields" validation list. */
function supportedSortFields(json: unknown): readonly string[] {
  const message = isRecord(json)
    ? isRecord(json.error)
      ? json.error.message
      : json.message
    : null;
  if (typeof message !== "string") return [];
  const start = message.indexOf("Supported sort fields:");
  if (start < 0) return [];
  return [
    ...new Set(
      [...message.slice(start).matchAll(/'([A-Za-z0-9_.]{1,120})'/gu)].map(
        (match) => match[1] ?? "",
      ),
    ),
  ]
    .filter((field) => field.length > 0)
    .sort();
}

function totalCount(json: unknown): number | null {
  if (!isRecord(json)) return null;
  const value = json.total_count ?? json.totalCount;
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}

function rows(json: unknown): readonly unknown[] {
  if (!isRecord(json)) return [];
  for (const key of ["profiles", "results", "data", "people"]) {
    if (Array.isArray(json[key])) return json[key] as unknown[];
  }
  return [];
}

function employments(
  row: unknown,
  scope: "current" | "all",
): readonly Record<string, unknown>[] {
  if (!isRecord(row)) return [];
  const experience = isRecord(row.experience) ? row.experience : null;
  const details =
    experience !== null && isRecord(experience.employment_details)
      ? experience.employment_details
      : null;
  const groups =
    scope === "current"
      ? [details?.current]
      : [details?.current, details?.past];
  return groups.flatMap((group) =>
    Array.isArray(group) ? group.filter(isRecord) : [],
  );
}

function valueFormat(value: unknown): string {
  if (value === undefined || value === null || value === "") return "absent";
  if (typeof value === "number") return "number";
  if (typeof value !== "string") return "other";
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return "iso_date";
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/u.test(value)) return "iso_datetime";
  if (/^\d{4}-\d{2}$/u.test(value)) return "year_month";
  if (/^\d{4}$/u.test(value)) return "year";
  return "other_string";
}

function comparable(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || value === "") return null;
  const time = Date.parse(value.length === 7 ? `${value}-01` : value);
  return Number.isFinite(time) ? time : null;
}

/**
 * Whether the observed values follow the requested order, for the earliest
 * and the latest value among each profile's current employments. Null means
 * too few comparable values to decide.
 */
function ordering(
  returned: readonly unknown[],
  observe: Readonly<{ key: string; order: "asc" | "desc" }>,
) {
  return {
    current: orderingForScope(returned, observe, "current"),
    allEmployments: orderingForScope(returned, observe, "all"),
  };
}

function orderingForScope(
  returned: readonly unknown[],
  observe: Readonly<{ key: string; order: "asc" | "desc" }>,
  scope: "current" | "all",
) {
  const currentEmployments = (row: unknown) => employments(row, scope);
  const series = (pick: "min" | "max") =>
    returned.map((row) => {
      const values = currentEmployments(row)
        .map((entry) => comparable(entry[observe.key]))
        .filter((value): value is number => value !== null);
      if (values.length === 0) return null;
      return pick === "min" ? Math.min(...values) : Math.max(...values);
    });
  const monotonic = (values: readonly (number | null)[]) => {
    const known = values.filter((value): value is number => value !== null);
    if (known.length < 2) return null;
    return known.every(
      (value, index) =>
        index === 0 ||
        (observe.order === "asc"
          ? value >= known[index - 1]!
          : value <= known[index - 1]!),
    );
  };
  const formats = new Set<string>();
  let rowsWithoutValue = 0;
  for (const row of returned) {
    const values = currentEmployments(row).map((entry) => entry[observe.key]);
    if (values.every((value) => valueFormat(value) === "absent"))
      rowsWithoutValue += 1;
    for (const value of values) formats.add(valueFormat(value));
  }
  return {
    formats: [...formats].sort(),
    rowsWithoutValue,
    earliestValueFollowsOrder: monotonic(series("min")),
    latestValueFollowsOrder: monotonic(series("max")),
  };
}

/**
 * A manual canary is not business Run intent. Output is an aggregate allowlist:
 * no person identifier, profile field value, request id or credential crosses.
 */
export async function executeA5RoutesCanary(
  command: Readonly<{
    caseId: A5RoutesCanaryCase;
    authorizedRequestChecksum: string;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  dependencies: A5RoutesCanaryDependencies,
) {
  const plan = await a5RoutesCanaryPlan(command.caseId);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    apiVersion: plan.apiVersion,
  } as const;
  if (
    command.caseId !== plan.caseId ||
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.expectedSourceSha !== command.sourceSha ||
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
  const account: { before: number | null; after: number | null } = {
    before: null,
    after: null,
  };
  const record = (entry: Record<string, unknown>) => {
    calls.push(entry);
    const credits = entry.creditsMilli;
    if (typeof credits === "number") spentMilli += credits;
    if (spentMilli >= cumulativeMilliCreditCeiling) stopped = "budget_ceiling";
  };

  account.before = await dependencies.readCredits();
  if (account.before === null || account.before < reserveCredits)
    stopped = "reserve_protected";

  if (stopped === null) {
    const probe = await dependencies.createPoolProbe();
    for (const item of plan.probes) {
      if (stopped !== null) break;
      const observation = await probe.probe(item.request);
      record({
        id: item.id,
        endpoint: "search_pool_probe_adapter",
        routeSort: item.routeSort,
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

  for (const sample of plan.samples) {
    if (stopped !== null) break;
    const result = await dependencies.post(searchUrl, sample.body);
    const returned = rows(result.json);
    record({
      id: sample.id,
      endpoint: "search_sorted_sample",
      httpStatus: result.status,
      creditsMilli: result.creditsMilli,
      totalCount: totalCount(result.json),
      returnedRows: returned.length,
      ordering:
        sample.observe === null || result.status >= 400
          ? null
          : ordering(returned, sample.observe),
      error: result.status >= 400 ? providerMessage(result.json) : null,
      supportedSortFields:
        result.status >= 400 ? supportedSortFields(result.json) : [],
    });
    if (result.status === 401 || result.status === 403)
      stopped = "unauthorized";
    await dependencies.sleep(2_100);
  }

  account.after = await dependencies.readCredits();
  return {
    ...base,
    outcome: stopped ?? "operator_review_required",
    reportedMilliCredits: spentMilli,
    accountCreditsBefore: account.before,
    accountCreditsAfter: account.after,
    calls,
  } as const;
}
