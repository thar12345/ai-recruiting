import { createHash } from "node:crypto";

import {
  buildStrategyCrustdataSearchRequest,
  buildStrategyPoolProbeRequest,
  compileStrategyCrustdataFilters,
  type StrategyPoolProbePort,
} from "@provena/application";
import {
  strategyCrustdataGoldenVectorsV3,
  strategyCrustdataMappingContractIdV3,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  strategyEnumSetVocabularyV3,
} from "@provena/domain";

const asOfDateUtc = "2026-09-11";
const searchUrl = "https://api.crustdata.com/person/search";
const autocompleteUrl = "https://api.crustdata.com/person/search/autocomplete";
/** Stop before any further request once reported spend reaches this ceiling. */
const cumulativeMilliCreditCeiling = 3_000;
const reserveCredits = 200;

const autocompleteCases = [
  ...["C", "D", "E", "I", "M", "O", "S", "V"].map((query) => ({
    id: `seniority_${query.toLowerCase()}`,
    vocabulary: "seniority" as const,
    field: "experience.employment_details.current.seniority_level",
    query,
  })),
  ...["A", "B", "C", "E", "F", "H", "I", "L", "M", "O", "P", "Q", "R", "S"].map(
    (query) => ({
      id: `function_${query.toLowerCase()}`,
      vocabulary: "function" as const,
      field: "experience.employment_details.current.function_category",
      query,
    }),
  ),
  ...["a", "d"].map((query) => ({
    id: `company_status_${query}`,
    vocabulary: "company_status" as const,
    field: "experience.employment_details.current.company_status",
    query,
  })),
  {
    id: "open_to_cards_c",
    vocabulary: "open_to_cards" as const,
    field: "professional_network.open_to_cards",
    query: "C",
  },
] as const;

/** One reviewed V3 leaf per explain request, compiled by the production compiler. */
const leafCases = [
  ["current_seniority", { kind: "enum_set", values: ["Senior"] }],
  ["past_function", { kind: "enum_set", values: ["Engineering"] }],
  ["any_seniority", { kind: "enum_set", values: ["Director", "Senior"] }],
  ["current_company_status", { kind: "enum_set", values: ["active"] }],
  [
    "past_company_headcount",
    { kind: "integer_bound", comparison: "gte", value: 50 },
  ],
  [
    "years_of_experience",
    { kind: "integer_bound", comparison: "gte", value: 5 },
  ],
  [
    "current_company_tenure_years",
    { kind: "integer_bound", comparison: "gte", value: 2 },
  ],
  ["past_role_ended_within", { kind: "recency_months", months: 6 }],
  ["profile_updated_within", { kind: "recency_months", months: 6 }],
  ["recently_changed_jobs", { kind: "boolean", value: true }],
  ["open_to_work", { kind: "boolean", value: true }],
  ["no_current_employment", { kind: "boolean", value: true }],
  [
    "education_field_of_study",
    {
      kind: "text",
      match: "all_words",
      polarity: "include",
      value: "Computer Science",
    },
  ],
] as const;

export type A5FiltersV3CanaryCase =
  | "strategy_filters_account_shapes"
  | "strategy_filters_vocabulary_follow_up"
  | "strategy_filters_mapping_recheck";

/**
 * Prefix queries leave labels unobserved, so the follow-up asks each reviewed
 * label exactly. One known-unsupported filter field returns the provider's
 * supported filter-field list with a free validation error.
 */
const followUpAutocompleteCases = [
  {
    id: "seniority_exact_manager",
    vocabulary: "seniority" as const,
    field: "experience.employment_details.current.seniority_level",
    query: "Manager",
  },
  ...[
    "Accounting",
    "Administrative",
    "Business Development",
    "Community and Social Services",
    "Education",
    "Entrepreneurship",
    "Healthcare Services",
    "Information Technology",
    "Media and Communication",
    "Military and Protective Services",
    "Program and Project Management",
    "Purchasing",
    "Quality Assurance",
    "Real Estate",
    "Support",
  ].map((query) => ({
    id: `function_exact_${query.toLowerCase().replace(/[^a-z]+/gu, "_")}`,
    vocabulary: "function" as const,
    field: "experience.employment_details.current.function_category",
    query,
  })),
] as const;

function packetChecksum(packet: unknown) {
  return createHash("sha256")
    .update(canonicalStrategyJson(packet))
    .digest("hex");
}

function followUpPlan() {
  const packet = {
    apiVersion: "2025-11-01",
    asOfDateUtc,
    autocomplete: followUpAutocompleteCases,
    explain: [
      {
        id: "explain_supported_filter_fields",
        body: {
          explain: true,
          fields: ["crustdata_person_id"],
          filters: {
            conditions: [
              {
                field: "experience.employment_details.past.end_date",
                type: "=>",
                value: asOfDateUtc,
              },
            ],
            op: "and",
          },
          limit: 1,
        },
      },
    ],
    probes: [] as readonly never[],
    sortSample: null,
  };
  return Object.freeze({
    ...packet,
    caseId: "strategy_filters_vocabulary_follow_up" as const,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits: 30,
    maximumReturnedProfiles: 1,
    requestChecksum: packetChecksum(packet),
    reserveCredits,
  });
}

async function compileV3(filters: unknown) {
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc,
    filters: filters as Parameters<
      typeof compileStrategyCrustdataFilters
    >[0]["filters"],
    mappingContractId: strategyCrustdataMappingContractIdV3,
  });
  if (!compiled.ok)
    throw new Error("A reviewed canary filter did not compile.");
  return compiled.value;
}

function goldenVector(id: string) {
  const vector = strategyCrustdataGoldenVectorsV3.find(
    (candidate) => candidate.id === id,
  );
  if (!vector) throw new Error("A reviewed canary vector is missing.");
  return vector;
}

function limitOneExplain(filters: unknown) {
  return { explain: true, fields: ["crustdata_person_id"], filters, limit: 1 };
}

/**
 * After the account refused `past.end_date` and left "Manager" and fifteen
 * function labels unobserved, recheck the corrected recency path, confirm the
 * removed labels match nobody, and re-probe the updated reviewed vectors.
 */
async function mappingRecheckPlan() {
  const recency = await compileV3({
    hardConstraints: [],
    root: {
      children: [
        {
          field: "past_role_ended_within",
          id: "leaf",
          kind: "recency_months",
          months: 6,
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 3,
  });
  const nyc = await compileV3(goldenVector("nyc_senior_ic").input.filters);
  const coverage = await compileV3(goldenVector("all_v3_fields").input.filters);
  const removedLabel = (field: string, value: string) => ({
    conditions: [{ field, type: "=", value }],
    op: "and",
  });
  const packet = {
    apiVersion: "2025-11-01",
    asOfDateUtc,
    autocomplete: [] as readonly never[],
    explain: [
      {
        id: "explain_past_role_ended_within_any_employment",
        body: limitOneExplain(recency.wireFilter),
      },
      {
        id: "explain_removed_seniority_manager",
        body: limitOneExplain(
          removedLabel(
            "experience.employment_details.current.seniority_level",
            "Manager",
          ),
        ),
      },
      {
        id: "explain_removed_function_accounting",
        body: limitOneExplain(
          removedLabel(
            "experience.employment_details.current.function_category",
            "Accounting",
          ),
        ),
      },
    ],
    probes: [
      {
        id: "probe_nyc_senior_ic",
        request: (await buildStrategyPoolProbeRequest(nyc)).request,
      },
      {
        id: "probe_all_v3_fields",
        request: (await buildStrategyPoolProbeRequest(coverage)).request,
      },
    ],
    sortSample: null,
  };
  return Object.freeze({
    ...packet,
    caseId: "strategy_filters_mapping_recheck" as const,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits: 150,
    maximumReturnedProfiles: 5,
    requestChecksum: packetChecksum(packet),
    reserveCredits,
  });
}

/** Fixed, reviewable request packet. Nothing here pages, retries or replaces. */
export async function a5FiltersV3CanaryPlan(
  caseId: A5FiltersV3CanaryCase = "strategy_filters_account_shapes",
) {
  if (caseId === "strategy_filters_vocabulary_follow_up") return followUpPlan();
  if (caseId === "strategy_filters_mapping_recheck")
    return mappingRecheckPlan();
  const explain = [];
  for (const [field, leaf] of leafCases) {
    const compiled = await compileV3({
      hardConstraints: [],
      root: {
        children: [{ ...leaf, field, id: "leaf" }],
        id: "root",
        kind: "all",
      },
      schemaVersion: 3,
    });
    explain.push({
      id: `explain_${field}`,
      body: {
        explain: true,
        fields: ["crustdata_person_id"],
        filters: compiled.wireFilter,
        limit: 1,
      },
    });
  }
  const nyc = await compileV3(goldenVector("nyc_senior_ic").input.filters);
  const coverage = await compileV3(goldenVector("all_v3_fields").input.filters);
  const runRequest = await buildStrategyCrustdataSearchRequest({
    compiled: nyc,
    excludedLinkedInProfileUrls: [],
    maximumExclusions: 0,
    requestedBatchSize: 100,
  });
  if (!runRequest.ok)
    throw new Error("The reviewed Run request did not build.");
  const probes = [];
  for (const [id, compiled] of [
    ["probe_nyc_senior_ic", nyc],
    ["probe_all_v3_fields", coverage],
  ] as const) {
    probes.push({
      id,
      request: (await buildStrategyPoolProbeRequest(compiled)).request,
    });
  }
  const sortSample = {
    id: "sort_sample_nyc_senior_ic",
    body: {
      fields: ["crustdata_person_id", "metadata.updated_at"],
      filters: nyc.wireFilter,
      limit: 3,
      sorts: runRequest.value.request.sorts,
    },
  };
  const packet = {
    apiVersion: "2025-11-01",
    asOfDateUtc,
    autocomplete: autocompleteCases,
    explain,
    probes,
    sortSample,
  };
  return Object.freeze({
    ...packet,
    // The canary journal accepts lowercase letters and underscores only.
    caseId: "strategy_filters_account_shapes" as const,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits: explain.length * 30 + probes.length * 30 + 90,
    maximumReturnedProfiles: 3 + probes.length + explain.length,
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(packet))
      .digest("hex"),
    reserveCredits,
  });
}

export type A5FiltersV3CanaryPlan = Awaited<
  ReturnType<typeof a5FiltersV3CanaryPlan>
>;

type HttpResult = Readonly<{
  status: number;
  creditsMilli: number | null;
  json: unknown;
}>;

export type A5FiltersV3CanaryDependencies = Readonly<{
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

/** Field names from a provider "Supported fields" validation list, narrowed to dates and history. */
function supportedFilterFields(json: unknown): readonly string[] {
  const message = isRecord(json)
    ? isRecord(json.error)
      ? json.error.message
      : json.message
    : null;
  if (typeof message !== "string") return [];
  const start = message.indexOf("Supported fields:");
  if (start < 0) return [];
  return [
    ...new Set(
      [...message.slice(start).matchAll(/'([A-Za-z0-9_.]{1,120})'/gu)]
        .map((match) => match[1] ?? "")
        .filter((field) =>
          /date|end|past|recent|updated|change|tenure|years|employ/u.test(
            field,
          ),
        ),
    ),
  ].sort();
}

function topLevelKeys(json: unknown): readonly string[] {
  return isRecord(json)
    ? Object.keys(json)
        .filter((key) => /^[A-Za-z_]{1,40}$/u.test(key))
        .sort()
    : [];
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

function updatedAt(row: unknown): unknown {
  if (!isRecord(row)) return undefined;
  if (isRecord(row.metadata)) return row.metadata.updated_at;
  return row["metadata.updated_at"];
}

function valueFormat(value: unknown): string {
  if (value === undefined || value === null) return "absent";
  if (typeof value === "number") return "number";
  if (typeof value !== "string") return "other";
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return "iso_date";
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/u.test(value)) return "iso_datetime";
  return "other_string";
}

function suggestions(json: unknown): readonly string[] {
  if (!isRecord(json) || !Array.isArray(json.suggestions)) return [];
  const values = json.suggestions
    .map((item) => (isRecord(item) ? item.value : item))
    .filter(
      (value): value is string =>
        typeof value === "string" && value.length >= 1 && value.length <= 80,
    );
  return [...new Set(values)].sort();
}

/**
 * A manual canary is not business Run intent. Output is an aggregate allowlist:
 * no person identifier, profile field value, request id or credential crosses.
 */
export async function executeA5FiltersV3Canary(
  command: Readonly<{
    caseId: A5FiltersV3CanaryCase;
    authorizedRequestChecksum: string;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  dependencies: A5FiltersV3CanaryDependencies,
) {
  const plan = await a5FiltersV3CanaryPlan(command.caseId);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    apiVersion: plan.apiVersion,
  } as const;
  if (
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

  const vocabularyObserved = {
    seniority: new Set<string>(),
    function: new Set<string>(),
    company_status: new Set<string>(),
    open_to_cards: new Set<string>(),
  };
  for (const item of plan.autocomplete) {
    if (stopped !== null) break;
    const result = await dependencies.post(autocompleteUrl, {
      field: item.field,
      query: item.query,
      limit: 10,
    });
    const values = suggestions(result.json);
    for (const value of values) vocabularyObserved[item.vocabulary].add(value);
    record({
      id: item.id,
      endpoint: "autocomplete",
      httpStatus: result.status,
      creditsMilli: result.creditsMilli,
      suggestionCount: values.length,
      error: result.status >= 400 ? providerMessage(result.json) : null,
    });
    if (result.status === 401 || result.status === 403)
      stopped = "unauthorized";
    await dependencies.sleep(2_100);
  }
  const vocabulary = Object.fromEntries(
    (
      [
        ["seniority", strategyEnumSetVocabularyV3("current_seniority")],
        ["function", strategyEnumSetVocabularyV3("current_function")],
        [
          "company_status",
          strategyEnumSetVocabularyV3("current_company_status"),
        ],
        ["open_to_cards", ["CAREER_INTEREST"]],
      ] as const
    ).map(([name, reviewedValues]) => {
      const reviewed: readonly string[] = reviewedValues;
      const observed = [...vocabularyObserved[name]].sort();
      return [
        name,
        {
          observed,
          outsideReviewed: observed.filter(
            (value) => !reviewed.includes(value),
          ),
          reviewedNotObserved: reviewed.filter(
            (value) => !vocabularyObserved[name].has(value),
          ),
        },
      ];
    }),
  );

  if (stopped === null) {
    account.before = await dependencies.readCredits();
    if (account.before === null || account.before < reserveCredits)
      stopped = "reserve_protected";
  }

  for (const item of plan.explain) {
    if (stopped !== null) break;
    const result = await dependencies.post(searchUrl, item.body);
    record({
      id: item.id,
      endpoint: "search_explain",
      httpStatus: result.status,
      creditsMilli: result.creditsMilli,
      topLevelKeys: topLevelKeys(result.json),
      totalCount: totalCount(result.json),
      returnedRows: rows(result.json).length,
      error: result.status >= 400 ? providerMessage(result.json) : null,
      supportedFieldsMatching:
        result.status >= 400 ? supportedFilterFields(result.json) : [],
    });
    if (result.status === 401 || result.status === 403)
      stopped = "unauthorized";
    await dependencies.sleep(2_100);
  }

  if (stopped === null && plan.probes.length > 0) {
    const probe = await dependencies.createPoolProbe();
    for (const item of plan.probes) {
      if (stopped !== null) break;
      const observation = await probe.probe(item.request);
      record({
        id: item.id,
        endpoint: "search_pool_probe_adapter",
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

  if (stopped === null && plan.sortSample !== null) {
    const result = await dependencies.post(searchUrl, plan.sortSample.body);
    const returned = rows(result.json);
    const stamps = returned.map((row) => updatedAt(row));
    const times = stamps.map((value) =>
      typeof value === "string" ? Date.parse(value) : Number.NaN,
    );
    record({
      id: plan.sortSample.id,
      endpoint: "search_sorted_sample",
      httpStatus: result.status,
      creditsMilli: result.creditsMilli,
      topLevelKeys: topLevelKeys(result.json),
      totalCount: totalCount(result.json),
      returnedRows: returned.length,
      updatedAtFormats: [...new Set(stamps.map(valueFormat))].sort(),
      updatedAtNonIncreasing:
        times.length > 0 && times.every((time) => Number.isFinite(time))
          ? times.every(
              (time, index) => index === 0 || time <= times[index - 1]!,
            )
          : null,
      error: result.status >= 400 ? providerMessage(result.json) : null,
    });
  }

  account.after = await dependencies.readCredits();
  return {
    ...base,
    outcome: stopped ?? "operator_review_required",
    reportedMilliCredits: spentMilli,
    accountCreditsBefore: account.before,
    accountCreditsAfter: account.after,
    vocabulary,
    calls,
  } as const;
}
