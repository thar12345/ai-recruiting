import { createHash } from "node:crypto";

import { canonicalStrategyJson } from "@provena/domain";

/**
 * A5-24 company-first route verification. Every case is a fixed, reviewable
 * request; paid cases spend at most five companies or three people per call.
 * Output is an aggregate allowlist: no person identifier, profile value,
 * company identifier, request identifier or credential crosses.
 */
export const a5CompanyCohortCanaryCases = Object.freeze([
  "cohort_filter_inventory",
  "cohort_company_columns",
  "cohort_identify",
  "cohort_company_search",
  "cohort_person_counts",
  "cohort_person_samples",
] as const);
export type A5CompanyCohortCanaryCase =
  (typeof a5CompanyCohortCanaryCases)[number];

const apiVersion = "2025-11-01" as const;
export const a5CompanyCohortCanaryReserveCredits = 200;
const urls = Object.freeze({
  companySearch: "https://api.crustdata.com/company/search",
  companyIdentify: "https://api.crustdata.com/company/identify",
  companyAutocomplete: "https://api.crustdata.com/company/search/autocomplete",
  personSearch: "https://api.crustdata.com/person/search",
});

/** Well-known public companies; synthetic cohort inputs, never candidates. */
export const a5CompanyCohortCanaryDomains = Object.freeze([
  "brex.com",
  "plaid.com",
  "ramp.com",
] as const);

type Call = Readonly<{
  id: string;
  url: string;
  body: unknown;
  maximumMilliCredits: number;
}>;

export type A5CompanyCohortCanaryPlan = Readonly<{
  apiVersion: typeof apiVersion;
  caseId: A5CompanyCohortCanaryCase;
  calls: readonly Call[];
  maximumMilliCredits: number;
  requestChecksum: string;
}>;

export type A5CompanyCohortCanaryInputs = Readonly<{
  /** Company Search request compiled by the production cohort compiler. */
  companySearchRequests: readonly Readonly<{ id: string; body: unknown }>[];
  /** Person conditions built by the production cohort condition builder. */
  personConditions: (
    providerCompanyIds: readonly number[],
  ) => Readonly<{ current: unknown; recentlyLeft: unknown }>;
  /** A synthetic non-empty person route filter the cohort conditions extend. */
  personBaseFilter: unknown;
}>;

function checksum(value: unknown): string {
  return createHash("sha256")
    .update(canonicalStrategyJson(value))
    .digest("hex");
}

const unsupportedField = "provena_a5_24_unsupported_field";

function freeze(
  caseId: A5CompanyCohortCanaryCase,
  calls: readonly Call[],
): A5CompanyCohortCanaryPlan {
  const request = calls.map((call) => ({ body: call.body, url: call.url }));
  return Object.freeze({
    apiVersion,
    caseId,
    calls: Object.freeze(calls),
    maximumMilliCredits: calls.reduce(
      (total, call) => total + call.maximumMilliCredits,
      0,
    ),
    requestChecksum: checksum({ apiVersion, caseId, request }),
  });
}

function personBody(
  inputs: A5CompanyCohortCanaryInputs,
  condition: unknown,
  limit: 1 | 3,
) {
  return {
    fields:
      limit === 1
        ? ["crustdata_person_id"]
        : [
            "crustdata_person_id",
            "experience.employment_details.current.crustdata_company_id",
            "experience.employment_details.past.crustdata_company_id",
            "experience.employment_details.past.end_date",
          ],
    filters: {
      conditions: [inputs.personBaseFilter, condition],
      op: "and",
    },
    limit,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
  };
}

export function a5CompanyCohortCanaryPlan(
  caseId: A5CompanyCohortCanaryCase,
  inputs: A5CompanyCohortCanaryInputs,
  providerCompanyIds: readonly number[] = [],
): A5CompanyCohortCanaryPlan | null {
  switch (caseId) {
    case "cohort_filter_inventory":
      return freeze(caseId, [
        {
          id: "company_search_supported_filter_fields",
          url: urls.companySearch,
          body: {
            fields: ["crustdata_company_id"],
            filters: { field: unsupportedField, type: "=", value: "x" },
            limit: 1,
          },
          maximumMilliCredits: 0,
        },
        {
          id: "company_search_supported_sort_fields",
          url: urls.companySearch,
          body: {
            fields: ["crustdata_company_id"],
            filters: {
              field: "basic_info.primary_domain",
              type: "in",
              value: [...a5CompanyCohortCanaryDomains],
            },
            limit: 1,
            sorts: [{ field: unsupportedField, order: "asc" }],
          },
          // A provider that ignored the unknown sort would bill one company.
          maximumMilliCredits: 30,
        },
        {
          id: "person_search_supported_filter_fields",
          url: urls.personSearch,
          body: {
            fields: ["crustdata_person_id"],
            filters: { field: unsupportedField, type: "=", value: "x" },
            limit: 1,
          },
          maximumMilliCredits: 0,
        },
        {
          id: "company_autocomplete_acquisition_status",
          url: urls.companyAutocomplete,
          body: { field: "revenue.acquisition_status", query: "", limit: 20 },
          maximumMilliCredits: 0,
        },
      ]);
    case "cohort_company_columns": {
      // An identity no company has keeps an accepted request at zero rows.
      const impossible = {
        field: "crustdata_company_id",
        type: "in",
        value: [0],
      };
      const candidates = [
        { field: "basic_info.name", type: "in", value: ["Synthetic Co"] },
        {
          field: "basic_info.primary_domain",
          type: "in",
          value: ["example.com"],
        },
        { field: "basic_info.website", type: "in", value: ["example.com"] },
        { field: "basic_info.all_domains", type: "in", value: ["example.com"] },
        { field: "basic_info.industries", type: "in", value: ["Software"] },
        {
          field: "taxonomy.professional_network_industry",
          type: "in",
          value: ["Software Development"],
        },
        { field: "headcount.total", type: "=>", value: 10 },
        { field: "headcount.growth_percent.3m", type: "=<", value: -10 },
        { field: "headcount.growth_percent.6m", type: "=<", value: -10 },
        { field: "headcount.growth_percent.12m", type: "=<", value: -10 },
        { field: "revenue.acquisition_status", type: "=", value: "acquired" },
        {
          field: "funding.last_fundraise_date",
          type: "=<",
          value: "2024-09-12",
        },
      ];
      return freeze(caseId, [
        {
          id: "company_search_candidate_columns",
          url: urls.companySearch,
          body: {
            fields: ["crustdata_company_id"],
            filters: { conditions: [impossible, ...candidates], op: "and" },
            limit: 1,
          },
          maximumMilliCredits: 30,
        },
        {
          id: "company_search_identity_sort",
          url: urls.companySearch,
          body: {
            fields: ["crustdata_company_id"],
            filters: impossible,
            limit: 1,
            sorts: [{ field: "crustdata_company_id", order: "asc" }],
          },
          maximumMilliCredits: 30,
        },
        {
          id: "company_autocomplete_acquisition_status_shape",
          url: urls.companyAutocomplete,
          body: { field: "revenue.acquisition_status", query: "acq", limit: 5 },
          maximumMilliCredits: 0,
        },
      ]);
    }
    case "cohort_identify":
      return freeze(caseId, [
        {
          id: "company_identify_domains",
          url: urls.companyIdentify,
          body: {
            domains: [...a5CompanyCohortCanaryDomains],
            exact_match: true,
          },
          maximumMilliCredits: 0,
        },
      ]);
    case "cohort_company_search":
      if (inputs.companySearchRequests.length < 1) return null;
      return freeze(
        caseId,
        inputs.companySearchRequests.map((request) => {
          const limit = (request.body as { limit?: unknown }).limit;
          return {
            id: request.id,
            url: urls.companySearch,
            body: request.body,
            maximumMilliCredits:
              typeof limit === "number" && limit >= 1 && limit <= 5
                ? limit * 30
                : Number.POSITIVE_INFINITY,
          };
        }),
      );
    case "cohort_person_counts":
    case "cohort_person_samples": {
      if (
        providerCompanyIds.length < 1 ||
        providerCompanyIds.length > 5 ||
        providerCompanyIds.some((id) => !Number.isSafeInteger(id) || id < 1)
      )
        return null;
      const limit = caseId === "cohort_person_counts" ? 1 : 3;
      const conditions = inputs.personConditions(providerCompanyIds);
      return freeze(caseId, [
        {
          id: "person_current_company_id",
          url: urls.personSearch,
          body: personBody(inputs, conditions.current, limit),
          maximumMilliCredits: limit * 30,
        },
        {
          id: "person_recently_left_company_id",
          url: urls.personSearch,
          body: personBody(inputs, conditions.recentlyLeft, limit),
          maximumMilliCredits: limit * 30,
        },
      ]);
    }
  }
}

type HttpResult = Readonly<{
  status: number;
  creditsMilli: number | null;
  json: unknown;
}>;

export type A5CompanyCohortCanaryDependencies = Readonly<{
  now: () => number;
  sleep: (milliseconds: number) => Promise<void>;
  claim: (
    input: Readonly<{
      caseId: string;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  readCredits: () => Promise<number | null>;
  post: (url: string, body: unknown) => Promise<HttpResult>;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
      .replace(/\b\d{4,}\b/gu, "<number>")
      .slice(0, 400);
  }
  return null;
}

/** Every quoted field name the provider lists after a "Supported" label. */
export function supportedFieldList(json: unknown): readonly string[] {
  const text = isRecord(json)
    ? isRecord(json.error)
      ? json.error.message
      : json.message
    : null;
  if (typeof text !== "string") return [];
  const start = text.search(/Supported [a-z ]*fields?:/u);
  if (start < 0) return [];
  return [
    ...new Set(
      [...text.slice(start).matchAll(/'([A-Za-z0-9_.]{1,160})'/gu)].map(
        (match) => match[1] ?? "",
      ),
    ),
  ]
    .filter((field) => field.length > 0)
    .sort();
}

/** Key paths and JSON kinds to depth three; no values. */
function shapeKeys(json: unknown): readonly string[] {
  const paths = new Set<string>();
  const visit = (node: unknown, at: string, depth: number) => {
    const kind = Array.isArray(node)
      ? "array"
      : node === null
        ? "null"
        : typeof node;
    paths.add(`${at}:${kind}`);
    if (depth >= 3) return;
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 3)) visit(item, `${at}[]`, depth + 1);
    } else if (isRecord(node)) {
      for (const [key, value] of Object.entries(node)) {
        const safe = /^[a-z0-9_]{1,64}$/u.test(key) ? key : "<key>";
        visit(value, at === "$" ? safe : `${at}.${safe}`, depth + 1);
      }
    }
  };
  visit(json, "$", 0);
  return [...paths].sort().slice(0, 80);
}

function totalCount(json: unknown): number | null {
  if (!isRecord(json)) return null;
  const value = json.total_count;
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}

function list(json: unknown, keys: readonly string[]): readonly unknown[] {
  if (Array.isArray(json)) return json;
  if (!isRecord(json)) return [];
  for (const key of keys) if (Array.isArray(json[key])) return json[key];
  return [];
}

function path(value: unknown, keys: readonly string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

/** Closed tokens only: lower-case word characters up to forty. */
function tokens(values: readonly unknown[]): readonly string[] {
  return [
    ...new Set(
      values.flatMap((value) => {
        const text = isRecord(value) ? (value.value ?? value.label) : value;
        return typeof text === "string" && /^[A-Za-z0-9 _-]{1,40}$/u.test(text)
          ? [text.toLowerCase().replace(/[^a-z0-9]+/gu, "_")]
          : [];
      }),
    ),
  ].sort();
}

function companyObservation(company: unknown) {
  const kind = (value: unknown) =>
    value === undefined
      ? "absent"
      : value === null
        ? "null"
        : Array.isArray(value)
          ? "array"
          : typeof value;
  return {
    crustdataCompanyId: kind(path(company, ["crustdata_company_id"])),
    name: kind(path(company, ["basic_info", "name"])),
    primaryDomain: kind(path(company, ["basic_info", "primary_domain"])),
    headcountTotal: kind(path(company, ["headcount", "total"])),
    headcountGrowth6m: kind(
      path(company, ["headcount", "growth_percent", "6m"]),
    ),
    headcountGrowth12m: kind(
      path(company, ["headcount", "growth_percent", "12m"]),
    ),
    acquisitionStatus: kind(path(company, ["revenue", "acquisition_status"])),
    lastFundraiseDate: kind(path(company, ["funding", "last_fundraise_date"])),
  };
}

/** Numbers leave only as a count of matches against the requested set. */
function personMatches(
  rows: readonly unknown[],
  providerCompanyIds: readonly number[],
) {
  const requested = new Set(providerCompanyIds);
  const ids = (row: unknown, scope: "current" | "past") => {
    const group = path(row, ["experience", "employment_details", scope]);
    return Array.isArray(group)
      ? group.map((entry) => path(entry, ["crustdata_company_id"]))
      : [];
  };
  return {
    rowsWithCurrentCohortEmployment: rows.filter((row) =>
      ids(row, "current").some((id) => requested.has(id as number)),
    ).length,
    rowsWithPastCohortEmployment: rows.filter((row) =>
      ids(row, "past").some((id) => requested.has(id as number)),
    ).length,
    pastEndDateFormats: [
      ...new Set(
        rows.flatMap((row) => {
          const group = path(row, ["experience", "employment_details", "past"]);
          return Array.isArray(group)
            ? group.map((entry) => {
                const value = path(entry, ["end_date"]);
                if (value === undefined || value === null) return "absent";
                if (typeof value !== "string") return typeof value;
                if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return "iso_date";
                if (/^\d{4}-\d{2}-\d{2}T/u.test(value)) return "iso_datetime";
                return "other_string";
              })
            : [];
        }),
      ),
    ].sort(),
  };
}

export async function executeA5CompanyCohortCanary(
  command: Readonly<{
    plan: A5CompanyCohortCanaryPlan;
    authorizedRequestChecksum: string;
    expectedSourceSha: string;
    sourceSha: string;
    providerCompanyIds: readonly number[];
  }>,
  dependencies: A5CompanyCohortCanaryDependencies,
) {
  const { plan } = command;
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    apiVersion: plan.apiVersion,
    maximumMilliCredits: plan.maximumMilliCredits,
  } as const;
  if (
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.expectedSourceSha !== command.sourceSha ||
    command.authorizedRequestChecksum !== plan.requestChecksum ||
    !Number.isFinite(plan.maximumMilliCredits) ||
    plan.maximumMilliCredits > 400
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

  const paid = plan.maximumMilliCredits > 0;
  const account = {
    before: paid ? await dependencies.readCredits() : null,
    after: null as number | null,
  };
  if (
    paid &&
    (account.before === null ||
      account.before < a5CompanyCohortCanaryReserveCredits)
  )
    return { ...base, outcome: "reserve_protected", calls: [] } as const;

  const calls: Record<string, unknown>[] = [];
  const identifiedIds: number[] = [];
  let spentMilli = 0;
  let stopped: string | null = null;
  for (const call of plan.calls) {
    if (stopped !== null) break;
    const result = await dependencies.post(call.url, call.body);
    if (typeof result.creditsMilli === "number")
      spentMilli += result.creditsMilli;
    const failed = result.status >= 400;
    const entry: Record<string, unknown> = {
      id: call.id,
      httpStatus: result.status,
      creditsMilli: result.creditsMilli,
      maximumMilliCredits: call.maximumMilliCredits,
      error: failed ? providerMessage(result.json) : null,
    };
    if (plan.caseId === "cohort_company_columns") {
      entry.totalCount = totalCount(result.json);
      entry.returnedCompanies = list(result.json, ["companies"]).length;
      entry.shape = shapeKeys(result.json);
      if (call.id === "company_autocomplete_acquisition_status_shape")
        entry.tokens = tokens(
          list(result.json, ["suggestions", "values", "results", "data"]),
        );
    } else if (plan.caseId === "cohort_filter_inventory") {
      entry.supportedFields = supportedFieldList(result.json);
      if (call.id === "company_autocomplete_acquisition_status")
        entry.tokens = failed
          ? []
          : tokens(list(result.json, ["suggestions", "values", "results"]));
    } else if (plan.caseId === "cohort_identify") {
      const entries = list(result.json, []);
      entry.entryCount = entries.length;
      entry.matchCounts = entries.map(
        (item) => list(path(item, ["matches"]), []).length,
      );
      for (const item of entries) {
        const id = path(list(path(item, ["matches"]), [])[0], [
          "company_data",
          "crustdata_company_id",
        ]);
        if (typeof id === "number" && Number.isSafeInteger(id))
          identifiedIds.push(id);
      }
    } else if (plan.caseId === "cohort_company_search") {
      const companies = list(result.json, ["companies"]);
      entry.totalCount = totalCount(result.json);
      entry.returnedCompanies = companies.length;
      entry.observations = companies.map(companyObservation);
      for (const company of companies) {
        const id = path(company, ["crustdata_company_id"]);
        if (typeof id === "number" && Number.isSafeInteger(id))
          identifiedIds.push(id);
      }
    } else {
      const rows = list(result.json, ["profiles"]);
      entry.totalCount = totalCount(result.json);
      entry.returnedRows = rows.length;
      if (plan.caseId === "cohort_person_samples")
        entry.matches = personMatches(rows, command.providerCompanyIds);
    }
    calls.push(entry);
    if (result.status === 401 || result.status === 403)
      stopped = "unauthorized";
    if (spentMilli > plan.maximumMilliCredits) stopped = "budget_ceiling";
    await dependencies.sleep(2_100);
  }
  if (paid) account.after = await dependencies.readCredits();
  return {
    ...base,
    outcome: stopped ?? "operator_review_required",
    reportedMilliCredits: spentMilli,
    accountCreditsBefore: account.before,
    accountCreditsAfter: account.after,
    calls,
    // Printed for the operator's next case only; never committed as evidence.
    operatorOnlyProviderCompanyIds: [...new Set(identifiedIds)].sort(
      (left, right) => left - right,
    ),
  } as const;
}
