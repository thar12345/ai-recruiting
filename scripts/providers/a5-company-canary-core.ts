import { createHash } from "node:crypto";

import {
  executeEmployerFactsCall,
  type EmployerFactSettlement,
  type EmployerFactsPort,
  type EmployerFactsStore,
} from "@provena/application";
import {
  employerFactsPolicyV1,
  type EmployerFactsTier,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

export const a5CompanyCanaryCases = Object.freeze([
  "company_account",
  "company_identify",
  "company_search",
  "company_enrich",
] as const);
export type A5CompanyCanaryCase = (typeof a5CompanyCanaryCases)[number];

const apiVersion = "2025-11-01" as const;
const urls = Object.freeze({
  endpoints: "https://api.crustdata.com/account/endpoints",
  credits: "https://api.crustdata.com/account/credits",
  identify: "https://api.crustdata.com/company/identify",
});
/** The balance below which verification must not spend (acceptance reserve). */
export const a5CompanyCanaryReserveCredits = 200;
/** Memory-only tee bound; a paid body larger than the adapter's still gets described. */
const responseByteLimit = 20 * 1024 * 1024;
const domainPattern = /^[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4}$/u;

export type A5CompanyCanaryPlan = Readonly<{
  apiVersion: typeof apiVersion;
  caseId: A5CompanyCanaryCase;
  journaled: boolean;
  maximumCalls: number;
  maximumMilliCredits: number;
  request: unknown;
  requestChecksum: string;
}>;

function checksum(value: unknown): string {
  return createHash("sha256")
    .update(canonicalStrategyJson(value))
    .digest("hex");
}

function plan(
  caseId: A5CompanyCanaryCase,
  request: unknown,
  maximumCalls: number,
  maximumMilliCredits: number,
): A5CompanyCanaryPlan {
  return Object.freeze({
    apiVersion,
    caseId,
    journaled: caseId !== "company_account",
    maximumCalls,
    maximumMilliCredits,
    request,
    requestChecksum: checksum({ apiVersion, caseId, request }),
  });
}

export type A5CompanyCanaryTarget =
  | Readonly<{ caseId: "company_account" }>
  | Readonly<{ caseId: "company_identify"; domains: readonly string[] }>
  | Readonly<{
      caseId: "company_search";
      providerCompanyIds: readonly number[];
    }>
  | Readonly<{ caseId: "company_enrich"; providerCompanyId: number }>;

/**
 * Fixed, reviewable requests. Search and Enrich bodies are exactly what the
 * production adapter sends; the canary cannot widen fields, limit or IDs.
 */
export function a5CompanyCanaryPlan(
  target: A5CompanyCanaryTarget,
  requestParsers: Readonly<{
    search: (input: unknown) => unknown;
    enrich: (input: unknown) => unknown;
  }>,
): A5CompanyCanaryPlan | null {
  switch (target.caseId) {
    case "company_account":
      return plan(
        "company_account",
        { get: [urls.endpoints, urls.credits] },
        2,
        0,
      );
    case "company_identify": {
      const domains = target.domains;
      if (
        domains.length < 1 ||
        domains.length > 3 ||
        new Set(domains).size !== domains.length ||
        domains.some((domain) => !domainPattern.test(domain))
      )
        return null;
      return plan(
        "company_identify",
        { domains: [...domains], exact_match: true },
        1,
        0,
      );
    }
    case "company_search": {
      const ids = target.providerCompanyIds;
      // Verification spends at most three returned companies per Search.
      if (ids.length < 1 || ids.length > 3) return null;
      const parsed = requestParsers.search({ providerCompanyIds: [...ids] });
      if (!isOk(parsed)) return null;
      return plan(
        "company_search",
        parsed.value,
        1,
        ids.length * employerFactsPolicyV1.searchMilliCreditsPerCompany,
      );
    }
    case "company_enrich": {
      const parsed = requestParsers.enrich({
        providerCompanyId: target.providerCompanyId,
      });
      if (!isOk(parsed)) return null;
      return plan(
        "company_enrich",
        parsed.value,
        1,
        employerFactsPolicyV1.enrichMilliCreditsPerCall,
      );
    }
  }
}

function isOk(value: unknown): value is { ok: true; value: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { ok?: unknown }).ok === true
  );
}

const enumKeys = new Set([
  "acquisition_status",
  "code",
  "type",
  "funding_type",
  "investment_type",
  "last_round_type",
  "match_type",
  "round_type",
  "status",
]);
/** Sections whose contents a verification report must never describe. */
const opaqueKeys = new Set([
  "employee_reviews",
  "people",
  "reviews",
  "social_posts",
]);

function normalizedToken(value: string): string {
  return value
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 40);
}

function numberKind(value: number): string {
  const magnitude = Math.abs(value);
  const bucket =
    magnitude === 0
      ? "0"
      : magnitude <= 1
        ? "le1"
        : magnitude <= 100
          ? "le100"
          : magnitude <= 1_000_000
            ? "le1e6"
            : "gt1e6";
  return `${Number.isInteger(value) ? "integer" : "decimal"}:${value < 0 ? "neg_" : ""}${bucket}`;
}

function stringKind(key: string, value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return "date";
  if (/^\d{4}-\d{2}-\d{2}[T ]/u.test(value)) return "datetime";
  if (/^https?:\/\//iu.test(value)) return "url";
  if (enumKeys.has(key) && /^[A-Za-z0-9 _-]{1,40}$/u.test(value))
    return /^[a-z0-9_]+$/u.test(value)
      ? `token:${value}`
      : `enum_text:${normalizedToken(value)}`;
  return "text";
}

/**
 * Redacted structural description: key paths with JSON kinds, magnitude
 * buckets and closed enum tokens only. Free text, names and URLs never cross.
 */
export function describeA5CompanyShape(
  value: unknown,
): Readonly<Record<string, readonly string[]>> {
  const shape = new Map<string, Set<string>>();
  const add = (path: string, kind: string) => {
    if (!shape.has(path) && shape.size >= 600) return;
    const kinds = shape.get(path) ?? new Set<string>();
    kinds.add(kind);
    shape.set(path, kinds);
  };
  const visit = (node: unknown, path: string, key: string, depth: number) => {
    const at = path === "" ? "$" : path;
    if (node === null) return add(at, "null");
    if (Array.isArray(node)) {
      add(
        at,
        `array:${node.length === 0 ? "0" : node.length <= 3 ? "le3" : node.length <= 20 ? "le20" : "gt20"}`,
      );
      if (depth < 8)
        for (const item of node.slice(0, 50))
          visit(item, `${path}[]`, key, depth + 1);
      return;
    }
    switch (typeof node) {
      case "boolean":
        return add(at, "boolean");
      case "number":
        return add(at, numberKind(node));
      case "string":
        return add(at, stringKind(key, node));
      case "object": {
        add(at, "object");
        if (opaqueKeys.has(key) || depth >= 8) return;
        for (const [child, childValue] of Object.entries(node)) {
          const safeKey = /^[a-z0-9_]{1,64}$/u.test(child) ? child : "<key>";
          visit(
            childValue,
            path === "" ? safeKey : `${path}.${safeKey}`,
            safeKey,
            depth + 1,
          );
        }
        return;
      }
      default:
        return add(at, "unsupported");
    }
  };
  visit(value, "", "", 0);
  return Object.freeze(
    Object.fromEntries(
      [...shape.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([path, kinds]) => [path, Object.freeze([...kinds].sort())]),
    ),
  );
}

type AccountEndpoint = Readonly<{
  path: string;
  status: "enabled" | "disabled";
  effective_rate_limit_rpm: number | null;
  fields?: Readonly<{ enabled: string[]; disabled: string[] }>;
  cost: Readonly<{
    baseCredits: number | null;
    premium: readonly Readonly<{ name: string; credits: number }>[];
  }>;
}>;

/** Reported price only: base credits and named premium fields, filters and modes. */
function endpointCost(entry: Record<string, unknown>): AccountEndpoint["cost"] {
  const base = entry.base_credits;
  const premium: { name: string; credits: number }[] = [];
  for (const [list, key] of [
    ["premium_fields", "field"],
    ["premium_filters", "field"],
    ["premium_modes", "mode"],
  ] as const) {
    const items = entry[list];
    if (!Array.isArray(items)) continue;
    for (const item of items.slice(0, 64)) {
      const value = objectValue(item);
      const name = value?.[key];
      const credits = value?.credits;
      if (
        typeof name === "string" &&
        /^[A-Za-z0-9_.]{1,128}$/u.test(name) &&
        typeof credits === "number" &&
        Number.isFinite(credits) &&
        credits >= 0
      )
        premium.push({ name: `${list}:${name}`, credits });
    }
  }
  return Object.freeze({
    baseCredits:
      typeof base === "number" && Number.isFinite(base) && base >= 0
        ? base
        : null,
    premium: Object.freeze(
      premium.sort((left, right) => left.name.localeCompare(right.name)),
    ),
  });
}
type Parsed<T> = { success: true; data: T } | { success: false };

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function rpm(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
  );
}

function fieldList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 4096 &&
    value.every(
      (field) =>
        typeof field === "string" && /^[A-Za-z0-9_.]{1,256}$/u.test(field),
    )
  );
}

/** Closed parse of the account inventory; unknown entry keys are ignored. */
const permissionsSchema = Object.freeze({
  safeParse(value: unknown): Parsed<{
    api_version: string;
    token_limit_rpm: number | null;
    endpoints: AccountEndpoint[];
  }> {
    const body = objectValue(value);
    if (
      body === null ||
      typeof body.api_version !== "string" ||
      body.api_version.length > 40 ||
      !rpm(body.token_limit_rpm) ||
      !Array.isArray(body.endpoints) ||
      body.endpoints.length > 256
    )
      return { success: false };
    const endpoints: AccountEndpoint[] = [];
    for (const candidate of body.endpoints) {
      const entry = objectValue(candidate);
      const fields = entry === null ? null : objectValue(entry.fields);
      if (
        entry === null ||
        typeof entry.path !== "string" ||
        entry.path.length < 1 ||
        entry.path.length > 256 ||
        (entry.status !== "enabled" && entry.status !== "disabled") ||
        !rpm(entry.effective_rate_limit_rpm) ||
        (entry.fields !== undefined &&
          (fields === null ||
            !fieldList(fields.enabled) ||
            !fieldList(fields.disabled)))
      )
        return { success: false };
      endpoints.push({
        path: entry.path,
        status: entry.status,
        effective_rate_limit_rpm: entry.effective_rate_limit_rpm,
        cost: endpointCost(entry),
        ...(fields === null
          ? {}
          : {
              fields: {
                enabled: fields.enabled as string[],
                disabled: fields.disabled as string[],
              },
            }),
      });
    }
    return {
      success: true,
      data: {
        api_version: body.api_version,
        token_limit_rpm: body.token_limit_rpm,
        endpoints,
      },
    };
  },
});

const creditsSchema = Object.freeze({
  safeParse(value: unknown): Parsed<{ account: { credits: number | null } }> {
    const account = objectValue(objectValue(value)?.account);
    const credits = account?.credits;
    if (
      account === null ||
      (credits !== undefined &&
        credits !== null &&
        (typeof credits !== "number" ||
          !Number.isFinite(credits) ||
          credits < 0))
    )
      return { success: false };
    return {
      success: true,
      data: { account: { credits: (credits as number | null) ?? null } },
    };
  },
});

export type A5CompanyCanaryHttp = Readonly<{
  fetchApi: typeof fetch;
  apiKey: string;
  now: () => number;
  wait: (milliseconds: number) => Promise<void>;
}>;

/** Serialized size per company section, summed over the returned companies. */
function sectionBytes(body: unknown): Readonly<Record<string, number>> {
  const companies: unknown[] = Array.isArray(body)
    ? body.flatMap((entry) => {
        const matches = objectValue(entry)?.matches;
        return Array.isArray(matches)
          ? matches.map((match) => objectValue(match)?.company_data)
          : [];
      })
    : ((objectValue(body)?.companies as unknown[] | undefined) ?? []);
  const sizes: Record<string, number> = {};
  for (const company of companies) {
    const value = objectValue(company);
    if (value === null) continue;
    for (const [key, section] of Object.entries(value)) {
      const safeKey = /^[a-z0-9_]{1,64}$/u.test(key) ? key : "<key>";
      sizes[safeKey] =
        (sizes[safeKey] ?? 0) +
        new TextEncoder().encode(JSON.stringify(section) ?? "").byteLength;
    }
  }
  return Object.freeze(
    Object.fromEntries(
      Object.entries(sizes).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
  );
}

type ReadResult = Readonly<{
  jsonBytes: number | null;
  httpStatus: number;
  creditsUsedHeader: string | null;
  rateHeadersPresent: readonly string[];
  body: unknown;
}>;

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > responseByteLimit)
    throw new Error("Canary response oversized.");
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function receipt(response: Response, body: unknown): ReadResult {
  const creditsUsed = response.headers.get("x-credits-used");
  return Object.freeze({
    httpStatus: response.status,
    creditsUsedHeader:
      creditsUsed !== null && /^\d+(?:\.\d+)?$/u.test(creditsUsed)
        ? creditsUsed
        : null,
    rateHeadersPresent: Object.freeze(
      [
        "x-ratelimit-limit",
        "x-ratelimit-remaining",
        "x-ratelimit-reset",
      ].filter((name) => response.headers.has(name)),
    ),
    jsonBytes:
      body === undefined
        ? null
        : new TextEncoder().encode(JSON.stringify(body)).byteLength,
    body,
  });
}

async function send(
  http: A5CompanyCanaryHttp,
  url: string,
  init: Readonly<{ method: "GET" | "POST"; body?: unknown }>,
): Promise<ReadResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await http.fetchApi(url, {
      method: init.method,
      redirect: "error",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${http.apiKey}`,
        Accept: "application/json",
        "x-api-version": apiVersion,
        ...(init.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: controller.signal,
    });
    return receipt(response, await readBody(response));
  } finally {
    clearTimeout(timer);
  }
}

export type A5CompanyAccountObservation = Readonly<{
  apiVersionMatches: boolean;
  tokenLimitRpm: number | null;
  endpointEntryShape: Readonly<Record<string, readonly string[]>>;
  companyEndpoints: readonly Readonly<{
    path: string;
    status: "enabled" | "disabled";
    effectiveRateLimitRpm: number | null;
    fieldsEnabled: readonly string[] | null;
    fieldsDisabled: readonly string[] | null;
    cost: AccountEndpoint["cost"];
  }>[];
  personSearch: Readonly<{
    status: "enabled" | "disabled" | "absent";
    effectiveRateLimitRpm: number | null;
  }>;
  discoveryBilled: boolean;
  creditsKnown: boolean;
  /** Operator-only: printed for the spend log, withheld from committed evidence. */
  creditsRemaining: number | null;
  httpStatuses: readonly number[];
}>;

/** Two free account reads; only `/company/*` rows and the person Search row cross. */
export async function observeA5CompanyAccount(
  http: A5CompanyCanaryHttp,
): Promise<A5CompanyAccountObservation | null> {
  const endpoints = await send(http, urls.endpoints, { method: "GET" });
  const permissions = permissionsSchema.safeParse(endpoints.body);
  if (endpoints.httpStatus !== 200 || !permissions.success) return null;
  const rate = permissions.data.token_limit_rpm;
  await http.wait(
    rate === null || rate === 0 ? 2000 : Math.ceil(60_000 / rate),
  );
  const credits = await send(http, urls.credits, { method: "GET" });
  const balance = creditsSchema.safeParse(credits.body);
  const person = permissions.data.endpoints.find(
    (entry) => entry.path === "/person/search",
  );
  const billed = [endpoints, credits].some(
    (read) =>
      read.creditsUsedHeader !== null && Number(read.creditsUsedHeader) > 0,
  );
  return Object.freeze({
    apiVersionMatches: permissions.data.api_version === apiVersion,
    tokenLimitRpm: rate,
    endpointEntryShape: describeA5CompanyShape(
      (endpoints.body as { endpoints?: unknown }).endpoints,
    ),
    companyEndpoints: Object.freeze(
      permissions.data.endpoints
        .filter((entry) => entry.path.startsWith("/company/"))
        .sort((left, right) => left.path.localeCompare(right.path))
        .map((entry) =>
          Object.freeze({
            path: entry.path,
            status: entry.status,
            effectiveRateLimitRpm: entry.effective_rate_limit_rpm,
            fieldsEnabled: entry.fields
              ? Object.freeze([...entry.fields.enabled].sort())
              : null,
            fieldsDisabled: entry.fields
              ? Object.freeze([...entry.fields.disabled].sort())
              : null,
            cost: entry.cost,
          }),
        ),
    ),
    personSearch: Object.freeze({
      status: person?.status ?? "absent",
      effectiveRateLimitRpm: person?.effective_rate_limit_rpm ?? null,
    }),
    discoveryBilled: billed,
    creditsKnown:
      credits.httpStatus === 200 &&
      balance.success &&
      typeof balance.data.account.credits === "number",
    creditsRemaining:
      credits.httpStatus === 200 && balance.success
        ? (balance.data.account.credits ?? null)
        : null,
    httpStatuses: Object.freeze([endpoints.httpStatus, credits.httpStatus]),
  });
}

/** Paid admission for the canary itself: exact endpoint grant and reserve. */
export function a5CompanyCanaryAccountRefusal(
  account: A5CompanyAccountObservation | null,
  endpointPath: "/company/search" | "/company/enrich",
  maximumMilliCredits: number,
): string | null {
  if (account === null) return "account_unavailable";
  if (!account.apiVersionMatches) return "api_version_mismatch";
  if (account.discoveryBilled) return "discovery_billed";
  const endpoint = account.companyEndpoints.find(
    (entry) => entry.path === endpointPath,
  );
  if (endpoint === undefined) return "endpoint_grant_unobserved";
  if (endpoint.status !== "enabled") return "endpoint_not_entitled";
  if ((endpoint.effectiveRateLimitRpm ?? 0) <= 0)
    return "endpoint_rate_unknown";
  if (account.creditsRemaining === null) return "credits_unknown";
  if (
    account.creditsRemaining * 1000 - maximumMilliCredits <
    a5CompanyCanaryReserveCredits * 1000
  )
    return "credits_below_reserve";
  return null;
}

function nonNullCounts(
  observations: readonly Readonly<Record<string, unknown>>[],
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const observation of observations)
    for (const [key, value] of Object.entries(observation))
      counts[key] = (counts[key] ?? 0) + (value === null ? 0 : 1);
  return Object.freeze(
    Object.fromEntries(
      Object.entries(counts).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
  );
}

function listEvidence(
  observations: readonly Readonly<Record<string, unknown>>[],
) {
  const rounds = observations.flatMap((observation) =>
    Array.isArray(observation.fundingRounds) ? observation.fundingRounds : [],
  ) as Readonly<Record<string, unknown>>[];
  const titles = observations.map((observation) =>
    Array.isArray(observation.newsTitles)
      ? observation.newsTitles.length
      : null,
  );
  return Object.freeze({
    fundingRoundCounts: observations.map((observation) =>
      Array.isArray(observation.fundingRounds)
        ? observation.fundingRounds.length
        : null,
    ),
    fundingRoundFieldNonNull: nonNullCounts(rounds),
    fundingRoundTypeTokens: Object.freeze(
      [
        ...new Set(
          rounds
            .map((round) => round.roundType)
            .filter((value): value is string => typeof value === "string"),
        ),
      ].sort(),
    ),
    newsTitleCounts: titles,
  });
}

export type A5CompanyCanaryDependencies = Readonly<{
  now: () => number;
  wait: (milliseconds: number) => Promise<void>;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: A5CompanyCanaryCase;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /** Called only after authorization and, when journaled, a durable claim. */
  loadApiKey: () => Promise<string>;
  fetchApi: typeof fetch;
  createEmployerFacts: (
    options: Readonly<{ apiKey: string; fetchApi: typeof fetch }>,
  ) => EmployerFactsPort;
}>;

const syntheticCommand = Object.freeze({
  sourcingRunId: "a5190000-0000-4000-8000-000000000001",
  expectedGeneration: 1,
  correlationId: "a5190000-0000-4000-8000-000000000002",
});

/**
 * Runs one paid company operation through the production adapter and the
 * production use case against an in-memory store. The raw body is teed only
 * to describe its redacted shape.
 */
type SeriesPoint = Readonly<{ at: number; value: number }>;

function series(items: unknown, valueKey: string): readonly SeriesPoint[] {
  if (!Array.isArray(items)) return [];
  return items
    .flatMap((item): SeriesPoint[] => {
      const entry = objectValue(item);
      const date = entry?.date;
      const value = entry?.[valueKey];
      if (
        typeof date !== "string" ||
        typeof value !== "number" ||
        !Number.isFinite(value)
      )
        return [];
      const at = Date.parse(date.length === 10 ? `${date}T00:00:00Z` : date);
      return Number.isFinite(at) ? [{ at, value }] : [];
    })
    .sort((left, right) => left.at - right.at);
}

const dayMs = 86_400_000;

function windowRatio(points: readonly SeriesPoint[], days: number) {
  const latest = points.at(-1);
  if (latest === undefined) return null;
  const target = latest.at - days * dayMs;
  const tolerance = Math.max(10, days * 0.2) * dayMs;
  let best: SeriesPoint | null = null;
  for (const point of points.slice(0, -1))
    if (
      Math.abs(point.at - target) <= tolerance &&
      (best === null ||
        Math.abs(point.at - target) < Math.abs(best.at - target))
    )
      best = point;
  return best === null || best.value <= 0
    ? null
    : (latest.value - best.value) / best.value;
}

function cadenceDays(points: readonly SeriesPoint[]): number | null {
  const gaps = points
    .slice(1)
    .map((point, index) => point.at - (points[index]?.at ?? point.at))
    .sort((left, right) => left - right);
  const median = gaps[Math.floor(gaps.length / 2)];
  return median === undefined ? null : Math.round(median / dayMs);
}

/**
 * Whether a reported growth value is a fraction or a percentage, judged in
 * memory against the provider's own series. Values never leave this function.
 */
export function a5CompanyGrowthUnit(
  reported: unknown,
  ratio: number | null,
): "fraction" | "percent" | "indeterminate" | "unavailable" {
  if (typeof reported !== "number" || !Number.isFinite(reported))
    return "unavailable";
  if (ratio === null) return "unavailable";
  if (Math.abs(reported) < 0.005 && Math.abs(ratio) < 0.005)
    return "indeterminate";
  const asFraction = Math.abs(reported - ratio);
  const asPercent = Math.abs(reported / 100 - ratio);
  if (asFraction <= 0.03 && asFraction < asPercent) return "fraction";
  if (asPercent <= 0.03 && asPercent < asFraction) return "percent";
  return "indeterminate";
}

const growthWindows = Object.freeze({
  mom: 30,
  qoq: 91,
  six_months: 182,
  yoy: 365,
});

function enrichUnitChecks(body: unknown) {
  const entry = Array.isArray(body) ? objectValue(body[0]) : null;
  const matches = entry?.matches;
  const company = objectValue(
    objectValue(Array.isArray(matches) ? matches[0] : null)?.company_data,
  );
  const headcount = objectValue(company?.headcount);
  const hiring = objectValue(company?.hiring);
  const headcountSeries = series(headcount?.timeseries, "employee_count");
  const openingsSeries = series(hiring?.open_jobs_timeseries, "open_jobs");
  const headcountGrowth = objectValue(headcount?.growth_percent);
  const openingsGrowth = objectValue(hiring?.openings_growth_percent);
  return Object.freeze({
    headcountSeriesPoints: headcountSeries.length,
    headcountCadenceDays: cadenceDays(headcountSeries),
    latestEmployeeCountEqualsTotal:
      headcountSeries.length === 0
        ? null
        : headcountSeries.at(-1)?.value === headcount?.total,
    headcountGrowthUnit: Object.freeze(
      Object.fromEntries(
        Object.entries(growthWindows).map(([key, days]) => [
          key,
          a5CompanyGrowthUnit(
            headcountGrowth?.[key],
            windowRatio(headcountSeries, days),
          ),
        ]),
      ),
    ),
    openingsSeriesPoints: openingsSeries.length,
    openingsCadenceDays: cadenceDays(openingsSeries),
    latestOpenJobsEqualsOpeningsCount:
      openingsSeries.length === 0
        ? null
        : openingsSeries.at(-1)?.value === hiring?.openings_count,
    openingsGrowthUnit: Object.freeze(
      Object.fromEntries(
        (["mom", "qoq", "yoy"] as const).map((key) => [
          key,
          a5CompanyGrowthUnit(
            openingsGrowth?.[key],
            windowRatio(openingsSeries, growthWindows[key]),
          ),
        ]),
      ),
    ),
  });
}

async function executePaid(
  plan: A5CompanyCanaryPlan,
  tier: EmployerFactsTier,
  providerCompanyIds: readonly number[],
  dependencies: A5CompanyCanaryDependencies,
  apiKey: string,
) {
  let teed: Promise<ReadResult | null> = Promise.resolve(null);
  let calls = 0;
  const fetchApi: typeof fetch = async (input, init) => {
    calls += 1;
    const response = await dependencies.fetchApi(input, init);
    const copy = response.clone();
    teed = readBody(copy).then(
      (body) => receipt(copy, body),
      () => null,
    );
    return response;
  };
  const provider = dependencies.createEmployerFacts({ apiKey, fetchApi });
  let settlement: EmployerFactSettlement | null = null;
  const now = dependencies.now();
  const store: EmployerFactsStore = {
    registerEmployerFactRequests: async () => {
      throw new Error("Canary store has no registration.");
    },
    admitEmployerFactCall: async () => ({
      schemaVersion: 1,
      attemptId: "a5190000-0000-4000-8000-000000000003",
      claimToken: "a5190000-0000-4000-8000-000000000004",
      leaseExpiresAt: new Date(now + 120_000).toISOString(),
      maxCreditsMilli: plan.maximumMilliCredits,
      outcome: "calling",
      providerCompanyIds: [...providerCompanyIds],
      requestHash: plan.requestChecksum,
      tier,
    }),
    settleEmployerFactCall: async ({ result }) => {
      settlement = result;
      return {
        schemaVersion: 1,
        attemptState:
          result.outcome === "accepted"
            ? "succeeded"
            : result.outcome === "ambiguous"
              ? "unknown"
              : result.dispatched
                ? "refused"
                : "failed_before_dispatch",
        loadedCount: result.observations.length,
        notFoundCount: providerCompanyIds.length - result.observations.length,
        outcome: "settled",
      };
    },
  };
  const useCase = await executeEmployerFactsCall(
    { provider, store },
    syntheticCommand,
    { now: () => new Date(dependencies.now()) },
  );
  const raw = await teed;
  const settled = settlement as EmployerFactSettlement | null;
  const observations = (settled?.observations ?? []) as readonly Readonly<
    Record<string, unknown>
  >[];
  const actualMilliCredits = settled?.creditsUsedMilli ?? null;
  const expectedMilliCredits =
    tier === "search"
      ? observations.length * employerFactsPolicyV1.searchMilliCreditsPerCompany
      : observations.length * employerFactsPolicyV1.enrichMilliCreditsPerCall;
  const billing =
    actualMilliCredits === null
      ? "unknown"
      : actualMilliCredits === expectedMilliCredits
        ? "reconciled"
        : actualMilliCredits <= plan.maximumMilliCredits
          ? "below_ceiling_mismatch"
          : "over_ceiling";
  const rawShape = raw === null ? null : describeA5CompanyShape(raw.body);
  const forbiddenSections = rawShape
    ? Object.keys(rawShape).filter((path) =>
        /(?:^|\.)(?:employee_reviews|people|reviews|social_posts)$/u.test(path),
      )
    : null;
  const adapterAccepted = settled?.outcome === "accepted";
  return Object.freeze({
    calls,
    httpStatus: raw?.httpStatus ?? null,
    rateHeadersPresent: raw?.rateHeadersPresent ?? null,
    jsonBytes: raw?.jsonBytes ?? null,
    sectionBytes: raw === null ? null : sectionBytes(raw.body),
    useCaseOutcome: useCase.outcome,
    settlementOutcome: settled?.outcome ?? null,
    settlementErrorCode: settled?.errorCode ?? null,
    requested: providerCompanyIds.length,
    observed: observations.length,
    actualMilliCredits,
    expectedMilliCredits,
    billing,
    observationNonNull: nonNullCounts(observations),
    ...(tier === "enrich"
      ? {
          lists: listEvidence(observations),
          unitChecks: raw === null ? null : enrichUnitChecks(raw.body),
        }
      : {}),
    forbiddenSectionsReturned: forbiddenSections,
    rawShape,
    outcome:
      !adapterAccepted || billing === "over_ceiling" || calls !== 1
        ? ("acceptance_blocked" as const)
        : ("operator_shape_review_required" as const),
  });
}

export async function executeA5CompanyCanary(
  command: Readonly<{
    target: A5CompanyCanaryTarget;
    authorizedRequestChecksum: string;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  requestParsers: Parameters<typeof a5CompanyCanaryPlan>[1],
  dependencies: A5CompanyCanaryDependencies,
) {
  const reviewed = a5CompanyCanaryPlan(command.target, requestParsers);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: command.target.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: reviewed?.requestChecksum ?? null,
    maximumCalls: reviewed?.maximumCalls ?? 0,
    estimatedMaximumMilliCredits: reviewed?.maximumMilliCredits ?? 0,
    apiVersion,
  } as const;
  if (
    reviewed === null ||
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.expectedSourceSha !== command.sourceSha ||
    command.authorizedRequestChecksum !== reviewed.requestChecksum
  )
    return { ...base, outcome: "authorization_mismatch", calls: 0 } as const;
  if (
    reviewed.journaled &&
    !(await dependencies.claim({
      caseId: reviewed.caseId,
      requestChecksum: reviewed.requestChecksum,
      sourceSha: command.sourceSha,
    }))
  )
    return { ...base, outcome: "attempt_already_retained", calls: 0 } as const;

  let apiKey: string;
  try {
    apiKey = await dependencies.loadApiKey();
  } catch {
    return { ...base, outcome: "configuration_unavailable", calls: 0 } as const;
  }
  const http: A5CompanyCanaryHttp = {
    apiKey,
    fetchApi: dependencies.fetchApi,
    now: dependencies.now,
    wait: dependencies.wait,
  };
  try {
    const target = command.target;
    if (target.caseId === "company_account") {
      const account = await observeA5CompanyAccount(http);
      return {
        ...base,
        outcome:
          account === null
            ? ("acceptance_blocked" as const)
            : ("operator_shape_review_required" as const),
        calls: 2,
        account,
      } as const;
    }
    if (target.caseId === "company_identify") {
      const read = await send(http, urls.identify, {
        method: "POST",
        body: reviewed.request,
      });
      const entries = Array.isArray(read.body) ? read.body : null;
      const providerCompanyIds =
        entries?.map((entry) => {
          const matches = (entry as { matches?: unknown }).matches;
          const first = Array.isArray(matches) ? matches[0] : undefined;
          const id = (
            first as { company_data?: { crustdata_company_id?: unknown } }
          )?.company_data?.crustdata_company_id;
          return Number.isSafeInteger(id) && (id as number) > 0
            ? (id as number)
            : null;
        }) ?? null;
      return {
        ...base,
        outcome:
          read.httpStatus !== 200 ||
          entries === null ||
          (read.creditsUsedHeader !== null &&
            Number(read.creditsUsedHeader) > 0)
            ? ("acceptance_blocked" as const)
            : ("operator_shape_review_required" as const),
        calls: 1,
        httpStatus: read.httpStatus,
        creditsUsedHeader: read.creditsUsedHeader,
        entryCount: entries?.length ?? null,
        matchCounts:
          entries?.map((entry) => {
            const matches = (entry as { matches?: unknown }).matches;
            return Array.isArray(matches) ? matches.length : null;
          }) ?? null,
        rawShape: describeA5CompanyShape(read.body),
        /** Operator-only public company IDs; committed evidence replaces them. */
        providerCompanyIds,
      } as const;
    }
    const tier: EmployerFactsTier =
      target.caseId === "company_search" ? "search" : "enrich";
    const account = await observeA5CompanyAccount(http);
    const refusal = a5CompanyCanaryAccountRefusal(
      account,
      tier === "search" ? "/company/search" : "/company/enrich",
      reviewed.maximumMilliCredits,
    );
    if (refusal !== null)
      return {
        ...base,
        outcome: "account_preflight_refused" as const,
        refusal,
        calls: account === null ? null : 2,
        creditsBefore: account?.creditsRemaining ?? null,
      } as const;
    const endpoint = account?.companyEndpoints.find(
      (entry) =>
        entry.path ===
        (tier === "search" ? "/company/search" : "/company/enrich"),
    );
    const spacing = Math.max(
      2000,
      Math.ceil(60_000 / Math.max(1, endpoint?.effectiveRateLimitRpm ?? 1)),
      account?.tokenLimitRpm ? Math.ceil(60_000 / account.tokenLimitRpm) : 0,
    );
    await dependencies.wait(Math.min(spacing, 60_000));
    const ids =
      target.caseId === "company_search"
        ? target.providerCompanyIds
        : [target.providerCompanyId];
    const result = await executePaid(reviewed, tier, ids, dependencies, apiKey);
    return {
      ...base,
      creditsBefore: account?.creditsRemaining ?? null,
      ...result,
      calls: result.calls + 2,
    } as const;
  } catch {
    return {
      ...base,
      outcome: "dispatch_or_configuration_unknown",
      calls: null,
    } as const;
  }
}
