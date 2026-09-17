import "server-only";

import { z } from "zod";

import {
  BodySizeLimitError,
  crustResponseChecksum,
  DeadlineError,
  MalformedBodyError,
  readJson,
} from "./http.ts";
import { readCrustReceiptMetadata, type CrustReceiptMetadata } from "./metadata.ts";
import {
  crustProfessionalSearchHttpFailure,
  type ProfessionalSearchErrorCode,
} from "./professional-search-contract.ts";

export type EmployerFactsErrorCode = ProfessionalSearchErrorCode;
export type EmployerFactsCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type EmployerFactsOutcome<T> =
  | Readonly<{
      dispatched: true;
      metadata: CrustReceiptMetadata;
      outcome: "accepted";
      value: Readonly<{
        observations: readonly T[];
        responseBytes: number;
        responseChecksum: string;
      }>;
    }>
  | Readonly<{
      dispatched: boolean;
      errorCode: EmployerFactsErrorCode;
      metadata: CrustReceiptMetadata;
      outcome: "ambiguous" | "failed";
    }>;

export type EmployerFactsPort = Readonly<{
  provider: "crust";
  enrichCompany: (
    request: Readonly<{ providerCompanyId: number }>,
    context: EmployerFactsCallContext,
  ) => Promise<EmployerFactsOutcome<EmployerFactEnrichObservation>>;
  searchCompanies: (
    request: Readonly<{ providerCompanyIds: readonly number[] }>,
    context: EmployerFactsCallContext,
  ) => Promise<EmployerFactsOutcome<EmployerFactSearchObservation>>;
}>;

const unavailableMetadata: CrustReceiptMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableEmployerFacts: EmployerFactsPort = Object.freeze({
  provider: "crust",
  enrichCompany: async () =>
    Object.freeze({
      dispatched: false,
      errorCode: "provider_not_configured",
      metadata: unavailableMetadata,
      outcome: "failed",
    }),
  searchCompanies: async () =>
    Object.freeze({
      dispatched: false,
      errorCode: "provider_not_configured",
      metadata: unavailableMetadata,
      outcome: "failed",
    }),
});

/**
 * Reviewed employer-facts bounds. The database pins the same per-Run totals
 * in `sourcing_run_jobs.employer_facts_maximum_milli_credits`; only the
 * per-call Search cardinality cap is still read here.
 */
const employerFactsPolicyV1 = Object.freeze({
  searchCompaniesPerCallMaximum: 15,
} as const);

const maximumSafeInteger = Number.MAX_SAFE_INTEGER;
const growthBasisPoints = z.number().int().min(-10_000).max(1_000_000);
const tokenSchema = z.string().regex(/^[a-z0-9][a-z0-9_]{0,79}$/u);
const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === value &&
      value >= "1900-01-01" &&
      value <= "2100-12-31"
    );
  });
function boundedText(maximum: number) {
  return z
    .string()
    .min(1)
    .max(maximum)
    .refine(
      (value) =>
        value === value.trim() &&
        [...value].length <= maximum &&
        !/\p{Cc}/u.test(value),
    );
}

export const employerFundingRoundSchema = z
  .object({
    amountUsd: z.number().int().min(0).max(maximumSafeInteger).nullable(),
    announcedOn: isoDateSchema.nullable(),
    roundType: tokenSchema.nullable(),
  })
  .strict();
export type EmployerFundingRound = z.infer<typeof employerFundingRoundSchema>;

const searchObservationShape = {
  acquisitionStatus: tokenSchema.nullable(),
  companyName: boundedText(500).nullable(),
  headcountGrowth12mBp: growthBasisPoints.nullable(),
  headcountGrowth1mBp: growthBasisPoints.nullable(),
  headcountGrowth3mBp: growthBasisPoints.nullable(),
  headcountGrowth6mBp: growthBasisPoints.nullable(),
  headcountTotal: z.number().int().min(0).max(maximumSafeInteger).nullable(),
  lastFundingRoundType: tokenSchema.nullable(),
  lastFundraiseOn: isoDateSchema.nullable(),
  providerCompanyId: z.number().int().min(1).max(maximumSafeInteger),
};

/**
 * Company Search tier. A null value was not observed; it is never a zero.
 * `company-cohort-search.ts` reuses this exact shape: a resolved cohort's
 * matches are Company Search rows too.
 */
export const employerFactSearchObservationSchema = z
  .object(searchObservationShape)
  .strict();
export type EmployerFactSearchObservation = z.infer<
  typeof employerFactSearchObservationSchema
>;

/**
 * Company Enrich tier. Employee reviews and news bodies are not part of it.
 * Openings growth is the provider's quarter and year windows; it reports no
 * six-month window.
 */
export const employerFactEnrichObservationSchema = z
  .object({
    ...searchObservationShape,
    fundingRounds: z.array(employerFundingRoundSchema).max(20).nullable(),
    jobOpeningsCount: z.number().int().min(0).max(maximumSafeInteger).nullable(),
    jobOpeningsGrowth12mBp: growthBasisPoints.nullable(),
    jobOpeningsGrowth3mBp: growthBasisPoints.nullable(),
    newsTitles: z.array(boundedText(300)).max(10).nullable(),
  })
  .strict();
export type EmployerFactEnrichObservation = z.infer<
  typeof employerFactEnrichObservationSchema
>;

export const crustCompanySearchUrl =
  "https://api.crustdata.com/company/search" as const;
export const crustCompanyEnrichUrl =
  "https://api.crustdata.com/company/enrich" as const;
export const crustCompanyApiVersion = "2025-11-01" as const;

/**
 * The reviewed projections. Search takes dot paths; Enrich takes section
 * groups only. Neither requests people, employee reviews or social posts.
 */
export const crustCompanySearchFieldsV1 = Object.freeze([
  "crustdata_company_id",
  "basic_info.name",
  "headcount.total",
  "headcount.growth_percent",
  "funding.last_round_type",
  "funding.last_fundraise_date",
  "revenue.acquisition_status",
] as const);
export const crustCompanyEnrichFieldsV1 = Object.freeze([
  "basic_info",
  "headcount",
  "funding",
  "revenue",
  "hiring",
  "news",
] as const);

const searchResponseByteLimit = 2 * 1024 * 1024;
// One observed Enrich for a mid-size company was 140 KB, most of it headcount
// breakdowns; the bound leaves room for large employers whose call is billed.
const enrichResponseByteLimit = 4 * 1024 * 1024;

type ContractResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; errorCode: EmployerFactsErrorCode }>;

const providerIdSchema =
  employerFactSearchObservationSchema.shape.providerCompanyId;

/** Closed Company Search request: one exact-ID `in` filter, at most fifteen IDs. */
export function parseCrustCompanySearchRequest(input: unknown): ContractResult<
  Readonly<{
    filters: Readonly<{
      field: "crustdata_company_id";
      type: "in";
      value: readonly number[];
    }>;
    fields: readonly string[];
    limit: number;
  }>
> {
  if (
    typeof input !== "object" ||
    input === null ||
    Object.keys(input).join(",") !== "providerCompanyIds"
  )
    return { ok: false, errorCode: "provider_invalid_request" };
  const ids = (input as { providerCompanyIds: unknown }).providerCompanyIds;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > employerFactsPolicyV1.searchCompaniesPerCallMaximum ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !providerIdSchema.safeParse(id).success)
  )
    return { ok: false, errorCode: "provider_invalid_request" };
  return {
    ok: true,
    value: Object.freeze({
      filters: Object.freeze({
        field: "crustdata_company_id" as const,
        type: "in" as const,
        value: Object.freeze([...(ids as number[])]),
      }),
      fields: crustCompanySearchFieldsV1,
      limit: ids.length,
    }),
  };
}

/** Closed Company Enrich request: exactly one exact provider company ID. */
export function parseCrustCompanyEnrichRequest(input: unknown): ContractResult<
  Readonly<{
    crustdata_company_ids: readonly number[];
    fields: readonly string[];
  }>
> {
  if (
    typeof input !== "object" ||
    input === null ||
    Object.keys(input).join(",") !== "providerCompanyId" ||
    !providerIdSchema.safeParse(
      (input as { providerCompanyId: unknown }).providerCompanyId,
    ).success
  )
    return { ok: false, errorCode: "provider_invalid_request" };
  return {
    ok: true,
    value: Object.freeze({
      crustdata_company_ids: Object.freeze([
        (input as { providerCompanyId: number }).providerCompanyId,
      ]),
      fields: crustCompanyEnrichFieldsV1,
    }),
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function path(value: unknown, keys: readonly string[]): unknown {
  let current: unknown = value;
  for (const key of keys) {
    const next = record(current);
    if (next === null) return undefined;
    current = next[key];
  }
  return current;
}

function text(value: unknown, maximum: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return cleaned === "" ? null : [...cleaned].slice(0, maximum).join("").trim();
}

function token(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 80)
    .replace(/_+$/u, "");
  return normalized === "" ? null : normalized;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T)/u.exec(value.trim());
  if (!match?.[1]) return null;
  const parsed = new Date(`${match[1]}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === match[1] &&
    match[1] >= "1900-01-01" &&
    match[1] <= "2100-12-31"
    ? match[1]
    : null;
}

function nonnegativeInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

/** Percent growth to basis points through the decimal string; out-of-range is unobserved. */
export function percentToBasisPoints(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const [whole = "0", fraction = ""] = Math.abs(value).toFixed(6).split(".");
  const hundredths = Number(`${whole}${fraction.slice(0, 2)}`);
  const roundUp = Number(fraction.slice(2, 3)) >= 5 ? 1 : 0;
  const magnitude = hundredths + roundUp;
  const basisPoints = value < 0 && magnitude !== 0 ? -magnitude : magnitude;
  return Number.isSafeInteger(basisPoints) &&
    basisPoints >= -10_000 &&
    basisPoints <= 1_000_000
    ? basisPoints
    : null;
}

/** Search reports growth windows as `1m`…`12m`; Enrich as `mom`…`yoy`. */
const searchGrowthKeys = Object.freeze({
  "1m": "1m",
  "3m": "3m",
  "6m": "6m",
  "12m": "12m",
});
const enrichGrowthKeys = Object.freeze({
  "1m": "mom",
  "3m": "qoq",
  "6m": "six_months",
  "12m": "yoy",
});

function baseObservation(
  company: unknown,
  growthKeys: Readonly<Record<"1m" | "3m" | "6m" | "12m", string>>,
) {
  const growth = path(company, ["headcount", "growth_percent"]);
  return {
    acquisitionStatus: token(path(company, ["revenue", "acquisition_status"])),
    companyName: text(path(company, ["basic_info", "name"]), 500),
    headcountGrowth12mBp: percentToBasisPoints(
      path(growth, [growthKeys["12m"]]),
    ),
    headcountGrowth1mBp: percentToBasisPoints(path(growth, [growthKeys["1m"]])),
    headcountGrowth3mBp: percentToBasisPoints(path(growth, [growthKeys["3m"]])),
    headcountGrowth6mBp: percentToBasisPoints(path(growth, [growthKeys["6m"]])),
    headcountTotal: nonnegativeInteger(path(company, ["headcount", "total"])),
    lastFundingRoundType: token(path(company, ["funding", "last_round_type"])),
    lastFundraiseOn: isoDate(path(company, ["funding", "last_fundraise_date"])),
    providerCompanyId: path(company, ["crustdata_company_id"]),
  };
}

function searchObservation(
  company: unknown,
): EmployerFactSearchObservation | null {
  const candidate = employerFactSearchObservationSchema.safeParse(
    baseObservation(company, searchGrowthKeys),
  );
  return candidate.success ? candidate.data : null;
}

/**
 * Enrich reports rounds as `funding.milestones`. A milestone marked `is_fund`
 * is a fund the company raised as an investor, not a round it took. Investor
 * names and permalinks are never read.
 */
function fundingRounds(value: unknown): readonly EmployerFundingRound[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) return null;
  const rounds = value.flatMap((round): EmployerFundingRound[] => {
    if (record(round) === null || path(round, ["is_fund"]) === true) return [];
    return [
      {
        amountUsd: nonnegativeInteger(path(round, ["amount_usd"])),
        announcedOn:
          isoDate(path(round, ["funding_date"])) ??
          isoDate(path(round, ["date"])),
        roundType: token(path(round, ["round_type"])),
      },
    ];
  });
  // Keep the twenty most recent rounds; undated rounds sort last.
  return Object.freeze(
    rounds
      .sort((left, right) =>
        (right.announcedOn ?? "").localeCompare(left.announcedOn ?? ""),
      )
      .slice(0, 20),
  );
}

function newsTitles(value: unknown): readonly string[] | null {
  if (value === undefined || value === null || !Array.isArray(value))
    return null;
  // Only the headline is kept, from the ten most recent articles; the date only
  // orders them. URLs, publishers and any body stay behind.
  return Object.freeze(
    value
      .flatMap((item) => {
        const title = text(path(item, ["article_title"]), 300);
        return title === null
          ? []
          : [
              {
                publishedOn: isoDate(path(item, ["article_publish_date"])),
                title,
              },
            ];
      })
      .sort((left, right) =>
        (right.publishedOn ?? "").localeCompare(left.publishedOn ?? ""),
      )
      .slice(0, 10)
      .map((item) => item.title),
  );
}

/**
 * Openings growth is a fraction despite its `_percent` name (-0.45 is -45%),
 * unlike headcount growth, which is a percentage. Out-of-range is unobserved.
 */
export function fractionToBasisPoints(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const [whole = "0", fraction = ""] = Math.abs(value).toFixed(8).split(".");
  const units = Number(`${whole}${fraction.slice(0, 4)}`);
  const roundUp = Number(fraction.slice(4, 5)) >= 5 ? 1 : 0;
  const magnitude = units + roundUp;
  const basisPoints = value < 0 && magnitude !== 0 ? -magnitude : magnitude;
  return Number.isSafeInteger(basisPoints) &&
    basisPoints >= -10_000 &&
    basisPoints <= 1_000_000
    ? basisPoints
    : null;
}

function enrichObservation(
  company: unknown,
): EmployerFactEnrichObservation | null {
  const openingsGrowth = path(company, ["hiring", "openings_growth_percent"]);
  const candidate = employerFactEnrichObservationSchema.safeParse({
    ...baseObservation(company, enrichGrowthKeys),
    fundingRounds: fundingRounds(path(company, ["funding", "milestones"])),
    jobOpeningsCount: nonnegativeInteger(
      path(company, ["hiring", "openings_count"]),
    ),
    jobOpeningsGrowth12mBp: fractionToBasisPoints(
      path(openingsGrowth, ["yoy"]),
    ),
    jobOpeningsGrowth3mBp: fractionToBasisPoints(path(openingsGrowth, ["qoq"])),
    newsTitles: newsTitles(path(company, ["news"])),
  });
  return candidate.success ? candidate.data : null;
}

function projectCompanies<T extends { providerCompanyId: number }>(
  companies: readonly unknown[],
  requested: readonly number[],
  project: (company: unknown) => T | null,
): ContractResult<readonly T[]> {
  if (companies.length > requested.length)
    return { ok: false, errorCode: "provider_response_over_cardinality" };
  const seen = new Set<number>();
  const observations: T[] = [];
  for (const company of companies) {
    const observation = project(company);
    if (
      observation === null ||
      !requested.includes(observation.providerCompanyId) ||
      seen.has(observation.providerCompanyId)
    )
      return { ok: false, errorCode: "provider_response_malformed" };
    seen.add(observation.providerCompanyId);
    observations.push(observation);
  }
  return { ok: true, value: Object.freeze(observations) };
}

export function parseCrustCompanySearchResponse(
  body: unknown,
  requested: readonly number[],
): ContractResult<readonly EmployerFactSearchObservation[]> {
  const companies = path(body, ["companies"]);
  if (!Array.isArray(companies))
    return { ok: false, errorCode: "provider_response_malformed" };
  return projectCompanies(companies, requested, searchObservation);
}

/**
 * Enrich answers one `{matched_on, match_type, matches[]}` entry per identifier;
 * an empty `matches` is not found. Every match must carry a requested ID.
 */
export function parseCrustCompanyEnrichResponse(
  body: unknown,
  requested: readonly number[],
): ContractResult<readonly EmployerFactEnrichObservation[]> {
  if (!Array.isArray(body))
    return { ok: false, errorCode: "provider_response_malformed" };
  if (body.length > requested.length)
    return { ok: false, errorCode: "provider_response_over_cardinality" };
  const companies: unknown[] = [];
  for (const entry of body) {
    const matches = path(entry, ["matches"]);
    if (!Array.isArray(matches))
      return { ok: false, errorCode: "provider_response_malformed" };
    for (const match of matches) {
      const company = path(match, ["company_data"]);
      if (record(company) === null)
        return { ok: false, errorCode: "provider_response_malformed" };
      companies.push(company);
    }
  }
  return projectCompanies(companies, requested, enrichObservation);
}

export type CrustEmployerFactsOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
}>;

const unknownMetadata: CrustReceiptMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

async function dispatch<T>(
  options: CrustEmployerFactsOptions,
  apiKey: string,
  input: Readonly<{
    url: string;
    body: unknown;
    byteLimit: number;
    tier: "search" | "enrich";
    parse: (body: unknown) => ContractResult<readonly T[]>;
  }>,
  context: EmployerFactsCallContext,
): Promise<EmployerFactsOutcome<T>> {
  const now = options.now ?? Date.now;
  const startedAt = now();
  const suppliedDeadline =
    context.deadline instanceof Date ? context.deadline.valueOf() : Number.NaN;
  const duration = Math.min(startedAt + 30_000, suppliedDeadline) - startedAt;
  if (
    !Number.isFinite(startedAt) ||
    !Number.isFinite(duration) ||
    duration <= 0
  )
    return {
      outcome: "failed",
      errorCode: "provider_timeout",
      dispatched: false,
      metadata: unknownMetadata,
    };
  const random = (options.random ?? Math.random)();
  const jitterMs =
    Number.isFinite(random) && random >= 0 && random < 1
      ? Math.floor(random * 251)
      : 0;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DeadlineError());
    }, duration);
  });
  let receiptMetadata = unknownMetadata;
  let responseBytes = 0;
  try {
    const response = await Promise.race([
      options.fetchApi(input.url, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-version": crustCompanyApiVersion,
        },
        body: JSON.stringify(input.body),
        signal: controller.signal,
      }),
      timeout,
    ]);
    receiptMetadata = readCrustReceiptMetadata(
      response.headers,
      response.status,
      jitterMs,
    );
    let body: unknown = undefined;
    const contentType = response.headers.get("content-type");
    if (response.ok || response.status === 403) {
      if (
        response.ok &&
        (contentType === null ||
          !/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/iu.test(
            contentType,
          ))
      ) {
        void response.body?.cancel().catch(() => undefined);
        return {
          outcome: "failed",
          errorCode: "provider_response_malformed",
          dispatched: true,
          metadata: receiptMetadata,
        };
      }
      try {
        body = await Promise.race([
          readJson(response, controller.signal, input.byteLimit, (bytes) => {
            responseBytes = bytes;
          }),
          timeout,
        ]);
      } catch (error) {
        if (!response.ok) body = undefined;
        else throw error;
      }
    } else {
      void response.body?.cancel().catch(() => undefined);
    }
    const httpFailure = crustProfessionalSearchHttpFailure(
      response.status,
      body,
    );
    if (httpFailure)
      return {
        outcome: "failed",
        errorCode: httpFailure,
        dispatched: true,
        metadata: receiptMetadata,
      };
    const parsed = input.parse(body);
    if (!parsed.ok)
      return {
        outcome: "failed",
        errorCode: parsed.errorCode,
        dispatched: true,
        metadata: receiptMetadata,
      };
    return {
      outcome: "accepted",
      dispatched: true,
      metadata: receiptMetadata,
      value: Object.freeze({
        observations: parsed.value,
        responseBytes,
        responseChecksum: await crustResponseChecksum({
          observations: parsed.value,
          tier: input.tier,
        }),
      }),
    };
  } catch (error) {
    if (error instanceof BodySizeLimitError)
      return {
        outcome: "failed",
        errorCode: "provider_response_oversized",
        dispatched: true,
        metadata: receiptMetadata,
      };
    if (error instanceof MalformedBodyError)
      return {
        outcome: "failed",
        errorCode: "provider_response_malformed",
        dispatched: true,
        metadata: receiptMetadata,
      };
    return {
      outcome: "ambiguous",
      errorCode:
        controller.signal.aborted || error instanceof DeadlineError
          ? "provider_timeout"
          : "provider_unavailable",
      dispatched: true,
      metadata: receiptMetadata,
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * Fixed-origin Company Search and Company Enrich. Durable admission and the
 * paid-call fence belong to the worker; this adapter never retries.
 */
export function createCrustEmployerFacts(
  options: CrustEmployerFactsOptions,
): EmployerFactsPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableEmployerFacts;
  const port: EmployerFactsPort = {
    provider: "crust",
    async searchCompanies(request, context) {
      const parsed = parseCrustCompanySearchRequest(request);
      if (!parsed.ok)
        return {
          outcome: "failed",
          errorCode: parsed.errorCode,
          dispatched: false,
          metadata: unknownMetadata,
        };
      return dispatch(
        options,
        apiKey,
        {
          body: parsed.value,
          byteLimit: searchResponseByteLimit,
          parse: (body) =>
            parseCrustCompanySearchResponse(body, parsed.value.filters.value),
          tier: "search",
          url: crustCompanySearchUrl,
        },
        context,
      );
    },
    async enrichCompany(request, context) {
      const parsed = parseCrustCompanyEnrichRequest(request);
      if (!parsed.ok)
        return {
          outcome: "failed",
          errorCode: parsed.errorCode,
          dispatched: false,
          metadata: unknownMetadata,
        };
      return dispatch(
        options,
        apiKey,
        {
          body: parsed.value,
          byteLimit: enrichResponseByteLimit,
          parse: (body) =>
            parseCrustCompanyEnrichResponse(
              body,
              parsed.value.crustdata_company_ids,
            ),
          tier: "enrich",
          url: crustCompanyEnrichUrl,
        },
        context,
      );
    },
  };
  return Object.freeze(port);
}
