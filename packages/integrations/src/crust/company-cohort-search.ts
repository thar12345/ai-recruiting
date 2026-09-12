import "server-only";

import {
  unavailableCompanyCohortSearch,
  type CompanyCohortSearchOutcome,
  type CompanyCohortSearchPort,
} from "@provena/application";
import {
  companyCohortObservationSchema,
  crustCompanyCohortSearchRequestSchema,
  strategyCompanyCohortPolicyV1,
  type CompanyCohortObservation,
  type CrustCompanyCohortSearchRequest,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import {
  crustCompanyApiVersion,
  percentToBasisPoints,
} from "./company-facts.ts";
import {
  BodySizeLimitError,
  DeadlineError,
  MalformedBodyError,
  readJson,
} from "./http.ts";
import { readCrustMetadata } from "./metadata.ts";
import { crustProfessionalSearchHttpFailure } from "./professional-search-contract.ts";

export const crustCompanyCohortSearchUrl =
  "https://api.crustdata.com/company/search" as const;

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

const unknownMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

function metadata(headers: Headers, jitterMs: number) {
  const value = readCrustMetadata(headers, jitterMs);
  const rawCredits = headers.get("x-credits-used");
  let creditsUsedMilli: number | null = null;
  if (rawCredits !== null && /^\d+(?:\.\d{1,3})?$/u.test(rawCredits)) {
    const [whole = "0", fraction = ""] = rawCredits.split(".");
    const parsed = Number(`${whole}${fraction.padEnd(3, "0")}`);
    if (Number.isSafeInteger(parsed)) creditsUsedMilli = parsed;
  }
  return Object.freeze({
    creditsUsedMilli,
    privateRequestId: value.requestId,
    rateRemaining: value.rateRemaining,
    retryAfterMs: value.retryAfterMs,
  });
}

async function sha256(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalStrategyJson(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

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
          metadata: unknownMetadata,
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
      let receiptMetadata: CompanyCohortSearchOutcome["metadata"] =
        unknownMetadata;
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
        receiptMetadata = metadata(response.headers, jitterMs);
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
                strategyCompanyCohortPolicyV1.searchResponseByteLimit,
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
            responseChecksum: await sha256({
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
