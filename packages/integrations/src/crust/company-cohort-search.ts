import "server-only";

import { z } from "zod";

import {
  crustCompanyApiVersion,
  employerFactSearchObservationSchema,
  percentToBasisPoints,
  type EmployerFactSearchObservation,
} from "./company-facts.ts";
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

export const crustCompanyCohortSearchUrl =
  "https://api.crustdata.com/company/search" as const;

/** A resolved cohort's matches are Company Search rows: the same shape. */
export const companyCohortObservationSchema = employerFactSearchObservationSchema;
export type CompanyCohortObservation = EmployerFactSearchObservation;

/** Fifty companies at 30 milli-credits each is the reviewed per-route ceiling. */
const companyCohortLimitMaximum = 50 as const;
const companyCohortNameMaximumCount = 10 as const;
const companyCohortIndustryMaximumCount = 5 as const;
const companyCohortSearchResponseByteLimit = 2 * 1024 * 1024;

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  });
const domainSchema = z
  .string()
  .regex(/^[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}$/u);
const literalSchema = z
  .string()
  .min(1)
  .max(120)
  .refine((value) => value === value.trim() && !/\p{Cc}/u.test(value));

function utf8Before(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const length = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    const difference = leftBytes[index]! - rightBytes[index]!;
    if (difference !== 0) return difference < 0;
  }
  return leftBytes.length < rightBytes.length;
}

function sortedUnique<T extends z.ZodType<string>>(schema: T, maximum: number) {
  return z
    .array(schema)
    .min(1)
    .max(maximum)
    .refine(
      (values) =>
        values.every(
          (value, index) =>
            index === 0 || utf8Before(values[index - 1]!, value),
        ),
      { message: "Cohort values must be unique and sorted by UTF-8 bytes." },
    );
}

const anchorConditionSchema = z.discriminatedUnion("field", [
  z
    .object({
      field: z.literal("basic_info.name"),
      type: z.literal("in"),
      value: sortedUnique(literalSchema, companyCohortNameMaximumCount),
    })
    .strict(),
  z
    .object({
      field: z.literal("basic_info.primary_domain"),
      type: z.literal("in"),
      value: sortedUnique(domainSchema, companyCohortNameMaximumCount),
    })
    .strict(),
  z
    .object({
      field: z.literal("taxonomy.professional_network_industry"),
      type: z.literal("in"),
      value: sortedUnique(literalSchema, companyCohortIndustryMaximumCount),
    })
    .strict(),
]);

const boundConditionSchema = z.union([
  z
    .object({
      field: z.literal("headcount.total"),
      type: z.enum(["=>", "=<"]),
      value: z.number().int().min(1).max(10_000_000),
    })
    .strict(),
  z
    .object({
      field: z.enum([
        "headcount.growth_percent.3m",
        "headcount.growth_percent.6m",
        "headcount.growth_percent.12m",
      ]),
      type: z.enum(["=>", "=<"]),
      value: z.number().int().min(-100).max(1000),
    })
    .strict(),
  z
    .object({
      field: z.literal("revenue.acquisition_status"),
      type: z.literal("="),
      value: z.literal("acquired"),
    })
    .strict(),
  z
    .object({
      field: z.literal("funding.last_fundraise_date"),
      type: z.literal("=<"),
      value: isoDateSchema,
    })
    .strict(),
]);

/**
 * The only Company Search a cohort route may send: any anchor, every bound,
 * the reviewed projection and order, and a limit of at most fifty. This wire
 * contract is Crustdata's own; it is kept beside the adapter for a future
 * caller to target directly, decoupled from whatever compiles a cohort route.
 */
export const crustCompanyCohortSearchRequestSchema = z
  .object({
    fields: z.tuple([
      z.literal("crustdata_company_id"),
      z.literal("basic_info.name"),
      z.literal("headcount.total"),
      z.literal("headcount.growth_percent"),
      z.literal("funding.last_round_type"),
      z.literal("funding.last_fundraise_date"),
      z.literal("revenue.acquisition_status"),
    ]),
    filters: z
      .object({
        conditions: z
          .tuple([
            z
              .object({
                conditions: z.array(anchorConditionSchema).min(1).max(3),
                op: z.literal("or"),
              })
              .strict(),
          ])
          .rest(boundConditionSchema)
          .refine((conditions) => conditions.length <= 7),
        op: z.literal("and"),
      })
      .strict(),
    limit: z.number().int().min(1).max(companyCohortLimitMaximum),
    sorts: z.tuple([
      z
        .object({
          field: z.literal("headcount.total"),
          order: z.literal("desc"),
        })
        .strict(),
      z
        .object({
          field: z.literal("crustdata_company_id"),
          order: z.literal("asc"),
        })
        .strict(),
    ]),
  })
  .strict();
export type CrustCompanyCohortSearchRequest = z.output<
  typeof crustCompanyCohortSearchRequestSchema
>;

export type CompanyCohortSearchOutcome =
  | Readonly<{
      dispatched: true;
      metadata: CrustReceiptMetadata;
      outcome: "accepted";
      value: Readonly<{
        observations: readonly CompanyCohortObservation[];
        responseBytes: number;
        responseChecksum: string;
        totalCount: number | null;
      }>;
    }>
  | Readonly<{
      dispatched: boolean;
      errorCode: ProfessionalSearchErrorCode;
      metadata: CrustReceiptMetadata;
      outcome: "ambiguous" | "failed";
    }>;

export type CompanyCohortSearchPort = Readonly<{
  provider: "crust";
  searchCompanyCohort: (
    request: CrustCompanyCohortSearchRequest,
    context: Readonly<{ correlationId: string; deadline: Date }>,
  ) => Promise<CompanyCohortSearchOutcome>;
}>;

const unavailableMetadata: CrustReceiptMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableCompanyCohortSearch: CompanyCohortSearchPort =
  Object.freeze({
    provider: "crust",
    searchCompanyCohort: async () =>
      Object.freeze({
        dispatched: false,
        errorCode: "provider_not_configured",
        metadata: unavailableMetadata,
        outcome: "failed",
      }),
  });

type Projection =
  | Readonly<{
      ok: true;
      value: CompanyCohortObservation[];
      totalCount: number | null;
    }>
  | Readonly<{
      ok: false;
      errorCode:
        "provider_response_malformed" | "provider_response_over_cardinality";
    }>;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function path(value: unknown, keys: readonly string[]): unknown {
  let current = value;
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

/**
 * Company Search rows as company-level match evidence. The live account
 * returns growth windows as `1m`…`12m` percentages (A5-19 and A5-24 canaries).
 */
export function parseCrustCompanyCohortSearchResponse(
  body: unknown,
  limit: number,
): Projection {
  const companies = path(body, ["companies"]);
  if (!Array.isArray(companies))
    return { ok: false, errorCode: "provider_response_malformed" };
  if (companies.length > limit)
    return { ok: false, errorCode: "provider_response_over_cardinality" };
  const totalCount = nonnegativeInteger(path(body, ["total_count"]));
  const seen = new Set<number>();
  const observations: CompanyCohortObservation[] = [];
  for (const company of companies) {
    const growth = path(company, ["headcount", "growth_percent"]);
    const candidate = companyCohortObservationSchema.safeParse({
      acquisitionStatus: token(
        path(company, ["revenue", "acquisition_status"]),
      ),
      companyName: text(path(company, ["basic_info", "name"]), 500),
      headcountGrowth12mBp: percentToBasisPoints(path(growth, ["12m"])),
      headcountGrowth1mBp: percentToBasisPoints(path(growth, ["1m"])),
      headcountGrowth3mBp: percentToBasisPoints(path(growth, ["3m"])),
      headcountGrowth6mBp: percentToBasisPoints(path(growth, ["6m"])),
      headcountTotal: nonnegativeInteger(path(company, ["headcount", "total"])),
      lastFundingRoundType: token(
        path(company, ["funding", "last_round_type"]),
      ),
      lastFundraiseOn: isoDate(
        path(company, ["funding", "last_fundraise_date"]),
      ),
      providerCompanyId: path(company, ["crustdata_company_id"]),
    });
    if (!candidate.success || seen.has(candidate.data.providerCompanyId))
      return { ok: false, errorCode: "provider_response_malformed" };
    seen.add(candidate.data.providerCompanyId);
    observations.push(candidate.data);
  }
  return { ok: true, value: observations, totalCount };
}

export type CrustCompanyCohortSearchOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
}>;

/**
 * Fixed-origin Company Search for one frozen cohort request. Durable
 * admission and the paid-call fence belong to the worker; this adapter never
 * retries, pages or widens the reviewed request.
 */
export function createCrustCompanyCohortSearch(
  options: CrustCompanyCohortSearchOptions,
): CompanyCohortSearchPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableCompanyCohortSearch;
  const port: CompanyCohortSearchPort = {
    provider: "crust",
    async searchCompanyCohort(
      request: CrustCompanyCohortSearchRequest,
      context,
    ): Promise<CompanyCohortSearchOutcome> {
      const parsed = crustCompanyCohortSearchRequestSchema.safeParse(request);
      if (!parsed.success)
        return {
          outcome: "failed",
          errorCode: "provider_invalid_request",
          dispatched: false,
          metadata: unavailableMetadata,
        };
      const now = options.now ?? Date.now;
      const startedAt = now();
      const suppliedDeadline =
        context.deadline instanceof Date
          ? context.deadline.valueOf()
          : Number.NaN;
      const duration =
        Math.min(startedAt + 30_000, suppliedDeadline) - startedAt;
      if (
        !Number.isFinite(startedAt) ||
        !Number.isFinite(duration) ||
        duration <= 0
      )
        return {
          outcome: "failed",
          errorCode: "provider_timeout",
          dispatched: false,
          metadata: unavailableMetadata,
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
      let receiptMetadata: CrustReceiptMetadata = unavailableMetadata;
      let responseBytes = 0;
      try {
        const response = await Promise.race([
          options.fetchApi(crustCompanyCohortSearchUrl, {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              Accept: "application/json",
              "x-api-version": crustCompanyApiVersion,
            },
            body: JSON.stringify(parsed.data),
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
              readJson(
                response,
                controller.signal,
                companyCohortSearchResponseByteLimit,
                (bytes) => {
                  responseBytes = bytes;
                },
              ),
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
        const projected = parseCrustCompanyCohortSearchResponse(
          body,
          parsed.data.limit,
        );
        if (!projected.ok)
          return {
            outcome: "failed",
            errorCode: projected.errorCode,
            dispatched: true,
            metadata: receiptMetadata,
          };
        return {
          outcome: "accepted",
          dispatched: true,
          metadata: receiptMetadata,
          value: Object.freeze({
            observations: Object.freeze(projected.value),
            responseBytes,
            responseChecksum: await crustResponseChecksum({
              observations: projected.value,
              tier: "company_cohort",
              totalCount: projected.totalCount,
            }),
            totalCount: projected.totalCount,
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
    },
  };
  return Object.freeze(port);
}
