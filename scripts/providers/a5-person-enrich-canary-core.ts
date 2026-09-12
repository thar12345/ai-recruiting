import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type {
  NormalizeSourcingDevPlatformEvidenceResult,
  NormalizeSourcingEnrichedProfileResult,
  SourcingPersonEnrichOutcome,
  SourcingPersonEnrichPort,
} from "@provena/application";
import type { SourcingEnrichmentPhase } from "@provena/contracts";
import {
  canonicalStrategyJson,
  normalizeSuppressionLinkedInUrl,
  sourcingEnrichedProfileIsThin,
} from "@provena/domain";

export const a5PersonEnrichCanaryCases = Object.freeze([
  "person_enrich_account",
  "person_enrich_profile",
  "person_enrich_dev_platform",
] as const);
export type A5PersonEnrichCanaryCase =
  (typeof a5PersonEnrichCanaryCases)[number];

/** The balance below which verification must not spend (acceptance reserve). */
export const a5PersonEnrichCanaryReserveCredits = 200;

const apiVersion = "2025-11-01" as const;
const urls = Object.freeze({
  endpoints: "https://api.crustdata.com/account/endpoints",
  credits: "https://api.crustdata.com/account/credits",
  search: "https://api.crustdata.com/person/search",
});
const responseByteLimit = 20 * 1024 * 1024;
/** 15 requests per minute on Person Enrich, with jitter headroom. */
const enrichSpacingMs = 4_500;

/** Every file whose bytes decide what a paid execution sends or keeps. */
const reviewedSources = Object.freeze([
  "scripts/providers/a5-person-enrich-canary.ts",
  "scripts/providers/a5-person-enrich-canary-core.ts",
  "scripts/providers/a5-canary-journal.ts",
  "scripts/providers/a5-crustdata-probe.ts",
  "scripts/providers/a5-crustdata-probe-configuration.ts",
  "packages/integrations/src/crust/person-enrich.ts",
  "packages/application/src/sourcing-enrichment-normalizer.ts",
  "packages/application/src/sourcing-search-normalizer.ts",
]);

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/**
 * A content checksum of the reviewed sources. It stands in for a commit pin so
 * a packet reviewed on an uncommitted worktree still refuses any changed byte.
 */
export async function a5PersonEnrichCanarySourceChecksum(
  root: string,
): Promise<string> {
  const entries = await Promise.all(
    reviewedSources.map(async (path) => [
      path,
      sha256(await readFile(resolve(root, path), "utf8")),
    ]),
  );
  return sha256(canonicalStrategyJson(entries));
}

const seedFields = Object.freeze([
  "crustdata_person_id",
  "social_handles.professional_network_identifier.profile_url",
] as const);
const titleCondition = Object.freeze({
  op: "or",
  conditions: Object.freeze([
    Object.freeze({
      field: "experience.employment_details.current.title",
      type: "[.]",
      value: "Software Engineer",
    }),
  ]),
});
const recentSorts = Object.freeze([
  Object.freeze({ field: "metadata.updated_at", order: "desc" }),
  Object.freeze({ field: "crustdata_person_id", order: "asc" }),
]);

/** Identity-only seeds; profile URLs stay in memory and never enter a report. */
export const a5PersonEnrichSeedRequests = Object.freeze({
  profile: Object.freeze({
    fields: seedFields,
    filters: Object.freeze({
      op: "and",
      conditions: Object.freeze([titleCondition]),
    }),
    limit: 3,
    sorts: recentSorts,
  }),
  devPlatform: Object.freeze({
    fields: seedFields,
    filters: Object.freeze({
      op: "and",
      conditions: Object.freeze([
        titleCondition,
        Object.freeze({
          field: "dev_platform_profiles.repos.github_updated_at",
          type: "=>",
          value: "2026-01-01",
        }),
      ]),
    }),
    limit: 1,
    sorts: recentSorts,
  }),
  devPlatformFallback: Object.freeze({
    fields: seedFields,
    filters: Object.freeze({
      op: "and",
      conditions: Object.freeze([titleCondition]),
    }),
    limit: 1,
    sorts: recentSorts,
  }),
});

export type A5PersonEnrichCanaryPlan = Readonly<{
  apiVersion: typeof apiVersion;
  caseId: A5PersonEnrichCanaryCase;
  journaled: boolean;
  maximumCalls: number;
  maximumMilliCredits: number;
  request: unknown;
  requestChecksum: string;
}>;

function plan(
  caseId: A5PersonEnrichCanaryCase,
  request: unknown,
  maximumCalls: number,
  maximumMilliCredits: number,
): A5PersonEnrichCanaryPlan {
  return Object.freeze({
    apiVersion,
    caseId,
    journaled: maximumMilliCredits > 0,
    maximumCalls,
    maximumMilliCredits,
    request,
    requestChecksum: sha256(
      canonicalStrategyJson({ apiVersion, caseId, request }),
    ),
  });
}

export function a5PersonEnrichCanaryPlan(
  caseId: A5PersonEnrichCanaryCase,
): A5PersonEnrichCanaryPlan {
  switch (caseId) {
    case "person_enrich_account":
      return plan(caseId, { get: [urls.endpoints, urls.credits] }, 2, 0);
    case "person_enrich_profile":
      // One 3-row identity Search, then at most three single-URL enrich calls.
      return plan(
        caseId,
        {
          seed: a5PersonEnrichSeedRequests.profile,
          enrich: { phase: "profile", maximumProfiles: 3 },
          maximumMilliCreditsPerEnrichCall: 1_000,
        },
        4,
        90 + 3 * 1_000,
      );
    case "person_enrich_dev_platform":
      // One GitHub-filtered identity Search (fallback without the filter),
      // then exactly one dev-platform enrich call.
      return plan(
        caseId,
        {
          seed: a5PersonEnrichSeedRequests.devPlatform,
          fallbackSeed: a5PersonEnrichSeedRequests.devPlatformFallback,
          enrich: { phase: "dev_platform", maximumProfiles: 1 },
          maximumMilliCreditsPerEnrichCall: 2_000,
        },
        3,
        30 + 30 + 2_000,
      );
  }
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const enumKeys = new Set([
  "match_status",
  "match_type",
  "platform",
  "seniority_level",
  "function_category",
  "employment_type",
  "company_status",
]);
/** Sections whose contents a verification report must never describe. */
const opaqueKeys = new Set(["social_posts", "contact"]);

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
      : `enum_text:${value
          .toLocaleLowerCase("en-US")
          .replace(/[^a-z0-9]+/gu, "_")
          .replace(/^_+|_+$/gu, "")
          .slice(0, 40)}`;
  return "text";
}

/**
 * Redacted structural description: key paths with JSON kinds, magnitude
 * buckets and closed enum tokens only. Free text, names and URLs never cross.
 */
export function describeA5PersonEnrichShape(
  value: unknown,
): Readonly<Record<string, readonly string[]>> {
  const shape = new Map<string, Set<string>>();
  const add = (path: string, kind: string) => {
    if (!shape.has(path) && shape.size >= 800) return;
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
      if (depth < 10)
        for (const item of node.slice(0, 100))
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
        if (opaqueKeys.has(key) || depth >= 10) return;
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

/** Schema paths (never values) of any contact-like key in a response. */
export function contactKeyPaths(value: unknown): readonly string[] {
  const found = new Set<string>();
  const visit = (node: unknown, path: string, depth: number) => {
    if (depth > 12 || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 100))
        visit(item, `${path}[]`, depth + 1);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      const safeKey = /^[a-z0-9_]{1,64}$/u.test(key) ? key : "<key>";
      const at = path === "" ? safeKey : `${path}.${safeKey}`;
      if (/(email|phone|telephone|contact)/iu.test(key)) found.add(at);
      visit(child, at, depth + 1);
    }
  };
  visit(value, "", 0);
  return Object.freeze([...found].sort());
}

type AccountEndpoint = Readonly<{
  path: string;
  status: "enabled" | "disabled";
  effectiveRateLimitRpm: number | null;
  fieldsEnabled: readonly string[] | null;
  fieldsDisabled: readonly string[] | null;
  cost: Readonly<{
    baseCredits: number | null;
    premium: readonly Readonly<{ name: string; credits: number }>[];
  }>;
}>;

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

function fieldList(value: unknown): readonly string[] | null {
  return Array.isArray(value) &&
    value.length <= 4096 &&
    value.every(
      (field) =>
        typeof field === "string" && /^[A-Za-z0-9_.]{1,256}$/u.test(field),
    )
    ? Object.freeze([...(value as string[])].sort())
    : null;
}

function rpm(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export type A5PersonEnrichCanaryHttp = Readonly<{
  fetchApi: typeof fetch;
  apiKey: string;
  wait: (milliseconds: number) => Promise<void>;
}>;

type ReadResult = Readonly<{
  body: unknown;
  creditsUsedMilli: number | null;
  httpStatus: number;
}>;

function creditsMilli(header: string | null): number | null {
  if (header === null || !/^\d+(?:\.\d{1,3})?$/u.test(header)) return null;
  const [whole = "0", fraction = ""] = header.split(".");
  const parsed = Number(`${whole}${fraction.padEnd(3, "0")}`);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

async function send(
  http: A5PersonEnrichCanaryHttp,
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
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > responseByteLimit)
      throw new Error("Canary response oversized.");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    return Object.freeze({
      body,
      creditsUsedMilli: creditsMilli(response.headers.get("x-credits-used")),
      httpStatus: response.status,
    });
  } finally {
    clearTimeout(timer);
  }
}

export type A5PersonEnrichAccountObservation = Readonly<{
  apiVersionMatches: boolean;
  tokenLimitRpm: number | null;
  personEnrich: AccountEndpoint | null;
  personSearch: Readonly<{
    status: "enabled" | "disabled" | "absent";
    effectiveRateLimitRpm: number | null;
  }>;
  devPlatformFields: Readonly<{
    enabled: readonly string[];
    disabled: readonly string[];
    /** Field names whose leaf names identity, handles, links or contact. */
    identifyingCandidates: readonly string[];
  }>;
  discoveryBilled: boolean;
  /** Operator-only: printed for the spend log, withheld from committed evidence. */
  creditsRemaining: number | null;
  httpStatuses: readonly number[];
}>;

const identifyingLeaf =
  /(?:^|[._])(?:username|login|name|full_name|url|html_url|avatar_url|profile_url|email|bio|blog|twitter_username|company|location|handle|id)$/u;

/** Two free account reads; only the person endpoint rows cross. */
export async function observeA5PersonEnrichAccount(
  http: A5PersonEnrichCanaryHttp,
): Promise<A5PersonEnrichAccountObservation | null> {
  const endpoints = await send(http, urls.endpoints, { method: "GET" });
  const body = objectValue(endpoints.body);
  if (
    endpoints.httpStatus !== 200 ||
    body === null ||
    !Array.isArray(body.endpoints)
  )
    return null;
  const rows = body.endpoints
    .map(objectValue)
    .filter((entry): entry is Record<string, unknown> => entry !== null);
  const project = (path: string): AccountEndpoint | null => {
    const entry = rows.find((row) => row.path === path);
    if (entry === undefined) return null;
    const fields = objectValue(entry.fields);
    return Object.freeze({
      path,
      status: entry.status === "enabled" ? "enabled" : "disabled",
      effectiveRateLimitRpm: rpm(entry.effective_rate_limit_rpm),
      fieldsEnabled: fields === null ? null : fieldList(fields.enabled),
      fieldsDisabled: fields === null ? null : fieldList(fields.disabled),
      cost: endpointCost(entry),
    });
  };
  const rate = rpm(body.token_limit_rpm);
  await http.wait(
    rate === null || rate === 0 ? 2_000 : Math.ceil(60_000 / rate),
  );
  const credits = await send(http, urls.credits, { method: "GET" });
  const account = objectValue(objectValue(credits.body)?.account);
  const balance =
    credits.httpStatus === 200 &&
    typeof account?.credits === "number" &&
    Number.isFinite(account.credits) &&
    account.credits >= 0
      ? account.credits
      : null;
  const enrich = project("/person/enrich");
  const search = project("/person/search");
  const devEnabled = (enrich?.fieldsEnabled ?? []).filter((field) =>
    field.startsWith("dev_platform_profiles"),
  );
  const devDisabled = (enrich?.fieldsDisabled ?? []).filter((field) =>
    field.startsWith("dev_platform_profiles"),
  );
  return Object.freeze({
    apiVersionMatches: body.api_version === apiVersion,
    tokenLimitRpm: rate,
    personEnrich: enrich,
    personSearch: Object.freeze({
      status: search?.status ?? "absent",
      effectiveRateLimitRpm: search?.effectiveRateLimitRpm ?? null,
    }),
    devPlatformFields: Object.freeze({
      enabled: Object.freeze(devEnabled),
      disabled: Object.freeze(devDisabled),
      identifyingCandidates: Object.freeze(
        [...devEnabled, ...devDisabled]
          .filter((field) => identifyingLeaf.test(field))
          .sort(),
      ),
    }),
    discoveryBilled: [endpoints, credits].some(
      (read) => (read.creditsUsedMilli ?? 0) > 0,
    ),
    creditsRemaining: balance,
    httpStatuses: Object.freeze([endpoints.httpStatus, credits.httpStatus]),
  });
}

/** Paid admission for the canary itself: exact endpoint grants and reserve. */
export function a5PersonEnrichCanaryAccountRefusal(
  account: A5PersonEnrichAccountObservation | null,
  maximumMilliCredits: number,
): string | null {
  if (account === null) return "account_unavailable";
  if (!account.apiVersionMatches) return "api_version_mismatch";
  if (account.discoveryBilled) return "discovery_billed";
  if (account.personEnrich === null) return "endpoint_grant_unobserved";
  if (account.personEnrich.status !== "enabled") return "endpoint_not_entitled";
  if ((account.personEnrich.effectiveRateLimitRpm ?? 0) <= 0)
    return "endpoint_rate_unknown";
  if (account.personSearch.status !== "enabled") return "search_not_entitled";
  if (account.creditsRemaining === null) return "credits_unknown";
  if (
    account.creditsRemaining * 1000 - maximumMilliCredits <
    a5PersonEnrichCanaryReserveCredits * 1000
  )
    return "credits_below_reserve";
  return null;
}

type SeedIdentity = Readonly<{
  profileUrl: string;
  providerPersonId: number | null;
}>;

/** Integer identities and canonical profile URLs kept in memory only. */
async function seedIdentities(
  http: A5PersonEnrichCanaryHttp,
  request: unknown,
  limit: number,
): Promise<
  Readonly<{
    creditsUsedMilli: number | null;
    httpStatus: number;
    identities: readonly SeedIdentity[];
    returned: number;
  }>
> {
  const read = await send(http, urls.search, {
    method: "POST",
    body: request,
  });
  const profiles = objectValue(read.body)?.profiles;
  const identities: SeedIdentity[] = [];
  if (read.httpStatus === 200 && Array.isArray(profiles)) {
    for (const profile of profiles.slice(0, limit)) {
      const row = objectValue(profile);
      const rawUrl = objectValue(
        objectValue(row?.social_handles)?.professional_network_identifier,
      )?.profile_url;
      const normalized = normalizeSuppressionLinkedInUrl(rawUrl);
      const id = row?.crustdata_person_id;
      if (!normalized.ok) continue;
      identities.push(
        Object.freeze({
          profileUrl: `https://www.${normalized.value.normalizedValue}`,
          providerPersonId:
            Number.isSafeInteger(id) && (id as number) > 0
              ? (id as number)
              : null,
        }),
      );
    }
  }
  return Object.freeze({
    creditsUsedMilli: read.creditsUsedMilli,
    httpStatus: read.httpStatus,
    identities: Object.freeze(identities),
    returned: Array.isArray(profiles) ? profiles.length : 0,
  });
}

type ProfileNormalizer = (
  personData: unknown,
  input: Readonly<{ observedAt: string }>,
) => Promise<NormalizeSourcingEnrichedProfileResult>;
type DevPlatformNormalizer = (
  personData: unknown,
) => NormalizeSourcingDevPlatformEvidenceResult;

export type A5PersonEnrichCanaryDependencies = Readonly<{
  now: () => number;
  wait: (milliseconds: number) => Promise<void>;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: string;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /** Called only after authorization and, when journaled, a durable claim. */
  loadApiKey: () => Promise<string>;
  fetchApi: typeof fetch;
  createPersonEnrich: (
    options: Readonly<{ apiKey: string; fetchApi: typeof fetch }>,
  ) => Promise<SourcingPersonEnrichPort>;
  normalizers: () => Promise<
    Readonly<{ devPlatform: DevPlatformNormalizer; profile: ProfileNormalizer }>
  >;
}>;

/** Keeps each enrich body's redacted shape; the adapter reads the original. */
function recordingFetch(fetchApi: typeof fetch) {
  const bodies: unknown[] = [];
  const recording: typeof fetch = async (input, init) => {
    const response = await fetchApi(input, init);
    try {
      bodies.push(await response.clone().json());
    } catch {
      bodies.push(undefined);
    }
    return response;
  };
  return { fetchApi: recording, bodies };
}

function evidenceAvailability(value: unknown): string | null {
  const record = objectValue(value);
  return typeof record?.availability === "string" ? record.availability : null;
}

function presentCount(rows: readonly unknown[], key: string): number {
  return rows.filter(
    (row) => evidenceAvailability(objectValue(row)?.[key]) === "present",
  ).length;
}

/** Every string at an identifying key of a raw subtree, for in-memory checks. */
function identifyingStrings(value: unknown): readonly string[] {
  const found: string[] = [];
  const visit = (node: unknown, key: string, depth: number) => {
    if (depth > 12 || node === null) return;
    if (typeof node === "string") {
      if (identifyingLeaf.test(key) && node.trim().length >= 3)
        found.push(node.trim().toLocaleLowerCase("en-US"));
      return;
    }
    if (typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 200)) visit(item, key, depth + 1);
      return;
    }
    for (const [child, childValue] of Object.entries(node))
      visit(childValue, child, depth + 1);
  };
  visit(value, "", 0);
  return Object.freeze(found);
}

function enrichCallSummary(
  ordinal: number,
  outcome: SourcingPersonEnrichOutcome,
) {
  return Object.freeze({
    ordinal,
    outcome: outcome.outcome,
    dispatched: outcome.dispatched,
    errorCode: outcome.outcome === "accepted" ? null : outcome.errorCode,
    matchStatus:
      outcome.outcome === "accepted" ? outcome.value.matchStatus : null,
    creditsUsedMilli: outcome.metadata.creditsUsedMilli,
    rateRemainingPresent: outcome.metadata.rateRemaining !== null,
    responseBytesBucket:
      outcome.outcome !== "accepted"
        ? null
        : outcome.value.responseBytes <= 16_384
          ? "le16k"
          : outcome.value.responseBytes <= 131_072
            ? "le128k"
            : "gt128k",
  });
}

export async function executeA5PersonEnrichCanary(
  command: Readonly<{
    caseId: A5PersonEnrichCanaryCase;
    authorizedRequestChecksum: string;
    sourceChecksum: string;
  }>,
  dependencies: A5PersonEnrichCanaryDependencies,
) {
  const reviewed = a5PersonEnrichCanaryPlan(command.caseId);
  const base = {
    caseId: reviewed.caseId,
    requestChecksum: reviewed.requestChecksum,
    sourceChecksum: command.sourceChecksum,
    observedAt: new Date(dependencies.now()).toISOString(),
    contactFieldsRequested: false,
    rawResponseRetention: "memory_only_redacted_shape" as const,
  };
  if (
    command.authorizedRequestChecksum !== reviewed.requestChecksum ||
    !/^[0-9a-f]{64}$/u.test(command.sourceChecksum)
  )
    return { ...base, calls: 0, outcome: "authorization_mismatch" as const };
  if (
    reviewed.journaled &&
    !(await dependencies.claim({
      caseId: reviewed.caseId,
      requestChecksum: reviewed.requestChecksum,
      sourceSha: command.sourceChecksum.slice(0, 40),
    }))
  )
    return { ...base, calls: 0, outcome: "attempt_already_retained" as const };
  let apiKey: string;
  try {
    apiKey = await dependencies.loadApiKey();
  } catch {
    return {
      ...base,
      calls: 0,
      outcome: "configuration_unavailable_keep_journal" as const,
    };
  }
  const http: A5PersonEnrichCanaryHttp = {
    apiKey,
    fetchApi: dependencies.fetchApi,
    wait: dependencies.wait,
  };
  const before = await observeA5PersonEnrichAccount(http);
  if (reviewed.caseId === "person_enrich_account")
    return {
      ...base,
      calls: 2,
      account: before === null ? null : { ...before, creditsRemaining: null },
      creditsRemaining: before?.creditsRemaining ?? null,
      outcome:
        before === null
          ? ("account_unavailable" as const)
          : ("operator_quality_review_required" as const),
    };
  const refusal = a5PersonEnrichCanaryAccountRefusal(
    before,
    reviewed.maximumMilliCredits,
  );
  if (refusal !== null)
    return {
      ...base,
      calls: 2,
      refusal,
      creditsBefore: before?.creditsRemaining ?? null,
      outcome: "refused_before_paid_call" as const,
    };
  const recorder = recordingFetch(dependencies.fetchApi);
  const port = await dependencies.createPersonEnrich({
    apiKey,
    fetchApi: recorder.fetchApi,
  });
  const normalizers = await dependencies.normalizers();
  const paidCalls: { endpoint: string; creditsUsedMilli: number | null }[] = [];
  const phase: SourcingEnrichmentPhase =
    reviewed.caseId === "person_enrich_profile" ? "profile" : "dev_platform";

  let seed = await seedIdentities(
    http,
    phase === "profile"
      ? a5PersonEnrichSeedRequests.profile
      : a5PersonEnrichSeedRequests.devPlatform,
    phase === "profile" ? 3 : 1,
  );
  paidCalls.push({
    endpoint: "/person/search",
    creditsUsedMilli: seed.creditsUsedMilli,
  });
  const primarySeedStatus = seed.httpStatus;
  let fallbackUsed = false;
  if (phase === "dev_platform" && seed.identities.length === 0) {
    await dependencies.wait(2_000);
    fallbackUsed = true;
    seed = await seedIdentities(
      http,
      a5PersonEnrichSeedRequests.devPlatformFallback,
      1,
    );
    paidCalls.push({
      endpoint: "/person/search",
      creditsUsedMilli: seed.creditsUsedMilli,
    });
  }

  const calls: ReturnType<typeof enrichCallSummary>[] = [];
  const profiles: unknown[] = [];
  const devPlatform: unknown[] = [];
  for (const [index, identity] of seed.identities.entries()) {
    await dependencies.wait(index === 0 ? 2_000 : enrichSpacingMs);
    let outcome: SourcingPersonEnrichOutcome;
    try {
      outcome = await port.enrich(
        { phase, profileUrl: identity.profileUrl },
        {
          correlationId: "a5210000-0000-4000-8000-000000000021",
          deadline: new Date(dependencies.now() + 30_000),
        },
      );
    } catch {
      calls.push(
        Object.freeze({
          ordinal: index,
          outcome: "failed" as const,
          dispatched: true,
          errorCode: "adapter_threw" as never,
          matchStatus: null,
          creditsUsedMilli: null,
          rateRemainingPresent: false,
          responseBytesBucket: null,
        }),
      );
      break;
    }
    calls.push(enrichCallSummary(index, outcome));
    paidCalls.push({
      endpoint: "/person/enrich",
      creditsUsedMilli: outcome.metadata.creditsUsedMilli,
    });
    if (
      outcome.outcome === "accepted" &&
      outcome.value.matchStatus === "matched"
    ) {
      const personData = outcome.value.personData;
      if (phase === "profile") {
        const normalized = await normalizers.profile(personData, {
          observedAt: new Date(dependencies.now()).toISOString(),
        });
        const snapshot = normalized.ok ? normalized.record.snapshot : null;
        profiles.push(
          Object.freeze({
            ordinal: index,
            normalizerOk: normalized.ok,
            schemaVersion: snapshot?.schemaVersion ?? null,
            evidenceScope: snapshot?.evidenceScope ?? null,
            providerPersonIdMatchesSeed:
              snapshot === null ||
              snapshot.providerPersonId.availability !== "present" ||
              identity.providerPersonId === null
                ? null
                : snapshot.providerPersonId.value === identity.providerPersonId,
            profileUrlMatchesRequest:
              snapshot === null ||
              snapshot.professionalNetworkProfileUrl.availability !== "present"
                ? null
                : snapshot.professionalNetworkProfileUrl.value ===
                  identity.profileUrl,
            availability:
              snapshot === null
                ? null
                : {
                    summary: evidenceAvailability(snapshot.profileSummary),
                    skills: evidenceAvailability(snapshot.skills),
                    honors: evidenceAvailability(snapshot.honors),
                    certifications: evidenceAvailability(
                      snapshot.certifications,
                    ),
                    headline: evidenceAvailability(snapshot.headline),
                    locationRaw: evidenceAvailability(snapshot.location.raw),
                  },
            counts:
              snapshot === null
                ? null
                : {
                    currentEmployment: snapshot.currentEmployment.length,
                    pastEmployment: snapshot.pastEmployment.length,
                    education: snapshot.education.length,
                    currentDescriptionsPresent: presentCount(
                      snapshot.currentEmployment,
                      "description",
                    ),
                    pastDescriptionsPresent: presentCount(
                      snapshot.pastEmployment,
                      "description",
                    ),
                    skillsCount: Array.isArray(snapshot.skills.value)
                      ? snapshot.skills.value.length
                      : null,
                  },
            thin:
              snapshot === null
                ? null
                : sourcingEnrichedProfileIsThin(snapshot),
            contactKeysInSnapshot:
              snapshot === null ? null : contactKeyPaths(snapshot).length > 0,
          }),
        );
      } else {
        const raw = objectValue(personData)?.dev_platform_profiles;
        const normalized = normalizers.devPlatform(personData);
        const serialized = normalized.ok
          ? JSON.stringify(normalized.evidence).toLocaleLowerCase("en-US")
          : "";
        const identifying = identifyingStrings(raw);
        devPlatform.push(
          Object.freeze({
            rawShape: describeA5PersonEnrichShape(raw ?? null),
            identifyingTextKeysPresent: identifying.length > 0,
            normalizerOk: normalized.ok,
            availability: normalized.ok
              ? normalized.evidence.availability
              : null,
            primaryLanguageCount:
              normalized.ok && normalized.evidence.value !== null
                ? normalized.evidence.value.primaryLanguages.length
                : null,
            topRepositoryCount:
              normalized.ok && normalized.evidence.value !== null
                ? normalized.evidence.value.topRepositories.length
                : null,
            repositoryCountPresent:
              normalized.ok &&
              normalized.evidence.value !== null &&
              normalized.evidence.value.repositoryCount !== null,
            lastPushedOnPresent:
              normalized.ok &&
              normalized.evidence.value !== null &&
              normalized.evidence.value.lastPushedOn !== null,
            redactionHeld:
              normalized.ok &&
              identifying.every((text) => !serialized.includes(text)) &&
              !/https?:|github\.com|@[a-z0-9_-]{2,}/u.test(serialized),
          }),
        );
      }
    }
  }
  await dependencies.wait(2_000);
  const after = await observeA5PersonEnrichAccount(http);
  return {
    ...base,
    calls: 2 + paidCalls.length + 2,
    seed: {
      primaryHttpStatus: primarySeedStatus,
      fallbackUsed,
      finalHttpStatus: seed.httpStatus,
      returned: seed.returned,
      identitiesWithProfileUrl: seed.identities.length,
    },
    enrichCalls: calls,
    responseShape: describeA5PersonEnrichShape(recorder.bodies),
    contactKeyPathsInResponses: contactKeyPaths(recorder.bodies),
    profiles,
    devPlatform,
    paidCalls,
    creditsBefore: before?.creditsRemaining ?? null,
    creditsAfter: after?.creditsRemaining ?? null,
    outcome: "operator_quality_review_required" as const,
  };
}
