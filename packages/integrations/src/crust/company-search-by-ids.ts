import "server-only";

import { z } from "zod";

import {
  crustCompanyApiVersion,
  percentToBasisPoints,
} from "./company-facts.ts";
import { crustProfessionalSearchHttpFailure } from "./professional-search-contract.ts";
import type { ProfessionalSearchCallContext } from "./professional-search-contract.ts";
import { DeadlineError, readJson } from "./http.ts";
import { readCrustReceiptMetadata } from "./metadata.ts";

/**
 * S3 (PRO-302). `/company/search` by exact provider id, extended with the
 * three fields the Step 0 probe confirmed present on this v2 endpoint
 * (`basic_info.year_founded`, `funding.total_investment_usd`,
 * `revenue.public_markets.ipo_date`) beyond what `company-facts.ts`'s own
 * closed field list already reads. PRO-311 keeps the four fields the request
 * already asked for and paid for (`basic_info.name`, `headcount.total`,
 * `funding.last_round_type`, `funding.last_fundraise_date`), which the stage
 * and size checks read. A separate, self-contained adapter rather than a
 * refactor of `company-facts.ts` (deleted by a later cleanup): the two share
 * the small `record`/`path`/`text`/`token`/`isoDate`/`nonnegativeInteger`
 * parsing helpers by duplication for now.
 */

export const crustCompanySearchByIdsUrl =
  "https://api.crustdata.com/company/search" as const;

/** The A5 adapter's own limit (`company-cohort-search.ts`); the Step 0 probe
 * did not raise it, so this stays the conservative pinned ceiling. */
export const crustCompanySearchByIdsMaximum = 15;

const searchByIdsResponseByteLimit = 2 * 1024 * 1024;

const providerCompanyIdSchema = z.number().int().positive();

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

/** One line of display text: control characters to spaces, whitespace
 * collapsed, trimmed, at most `maximum` code points. */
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

function year(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1600 &&
    value <= 2100
    ? value
    : null;
}

export type CompanySearchByIdsObservation = Readonly<{
  acquisitionStatus: string | null;
  growthPctTwelveMonthToday: number | null;
  headcountTotal: number | null;
  ipoOn: string | null;
  lastFundraiseOn: string | null;
  lastRoundType: string | null;
  name: string | null;
  logoUrl: string | null;
  providerCompanyId: number;
  totalInvestmentUsd: number | null;
  yearFounded: number | null;
}>;

function logoUrl(value: unknown): string | null {
  const result = z.url().max(2048).safeParse(value);
  if (!result.success) return null;
  const url = new URL(result.data);
  return url.protocol === "https:" && url.username === "" && url.password === ""
    ? result.data
    : null;
}

function observation(company: unknown): CompanySearchByIdsObservation | null {
  const providerCompanyId = path(company, ["crustdata_company_id"]);
  const parsedId = providerCompanyIdSchema.safeParse(providerCompanyId);
  if (!parsedId.success) return null;
  const growth = path(company, ["headcount", "growth_percent"]);
  return Object.freeze({
    acquisitionStatus: token(path(company, ["revenue", "acquisition_status"])),
    growthPctTwelveMonthToday: percentToBasisPointsToPercent(
      path(growth, ["12m"]),
    ),
    headcountTotal: nonnegativeInteger(path(company, ["headcount", "total"])),
    ipoOn: isoDate(path(company, ["revenue", "public_markets", "ipo_date"])),
    lastFundraiseOn: isoDate(path(company, ["funding", "last_fundraise_date"])),
    lastRoundType: token(path(company, ["funding", "last_round_type"])),
    name: text(path(company, ["basic_info", "name"]), 500),
    logoUrl: logoUrl(path(company, ["basic_info", "logo_permalink"])),
    providerCompanyId: parsedId.data,
    totalInvestmentUsd: nonnegativeInteger(
      path(company, ["funding", "total_investment_usd"]),
    ),
    yearFounded: year(path(company, ["basic_info", "year_founded"])),
  });
}

/** `percentToBasisPoints` rounds to whole basis points; converting straight
 * back to a percent keeps one decimal, matching the application layer's own
 * `CompanyFactsView.growthPctTwelveMonthToday` unit. */
function percentToBasisPointsToPercent(value: unknown): number | null {
  const basisPoints = percentToBasisPoints(value);
  return basisPoints === null ? null : Math.round(basisPoints) / 100;
}

function projectObservations(
  companies: readonly unknown[],
  requested: readonly number[],
): readonly CompanySearchByIdsObservation[] | null {
  if (companies.length > requested.length) return null;
  const seen = new Set<number>();
  const observations: CompanySearchByIdsObservation[] = [];
  for (const company of companies) {
    const parsed = observation(company);
    if (
      parsed === null ||
      !requested.includes(parsed.providerCompanyId) ||
      seen.has(parsed.providerCompanyId)
    ) {
      return null;
    }
    seen.add(parsed.providerCompanyId);
    observations.push(parsed);
  }
  return Object.freeze(observations);
}

export type CrustCompanySearchByIdsOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
}>;

export type CrustCompanySearchByIdsResult = Readonly<{
  creditsUsedMilli: number | null;
  results: readonly CompanySearchByIdsObservation[];
  /**
   * True only for a well-formed successful answer, which may carry no company: the
   * provider was reached and had nothing to give. False for every other path, where the
   * empty `results` stands for a call that failed, whatever receipt it carried.
   */
  answered: boolean;
}>;

export interface CrustCompanySearchByIdsPort {
  readonly searchByIds: (
    providerCompanyIds: readonly number[],
    context: ProfessionalSearchCallContext,
  ) => Promise<CrustCompanySearchByIdsResult>;
}

export const unavailableCompanySearchByIds: CrustCompanySearchByIdsPort =
  Object.freeze({
    searchByIds: async () =>
      Object.freeze({ answered: false, creditsUsedMilli: null, results: [] }),
  });

/**
 * Fixed-origin `/company/search` by exact id, at most `crustCompanySearchByIdsMaximum`
 * ids per call. A failed, ambiguous or malformed response settles as an empty
 * result (the caller's reservations stay live for a later retry) rather than
 * throwing, since `ensureCompanyFacts` treats "found nothing this call" and
 * "call failed" the same way: leave the company unresolved.
 */
export function createCrustCompanySearchByIds(
  options: CrustCompanySearchByIdsOptions,
): CrustCompanySearchByIdsPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableCompanySearchByIds;
  const port: CrustCompanySearchByIdsPort = {
    async searchByIds(providerCompanyIds, context) {
      if (
        providerCompanyIds.length === 0 ||
        providerCompanyIds.length > crustCompanySearchByIdsMaximum
      ) {
        return Object.freeze({
          answered: false,
          creditsUsedMilli: null,
          results: [],
        });
      }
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
      ) {
        return Object.freeze({
          answered: false,
          creditsUsedMilli: null,
          results: [],
        });
      }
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
      let creditsUsedMilli: number | null = null;
      try {
        const response = await Promise.race([
          options.fetchApi(crustCompanySearchByIdsUrl, {
            body: JSON.stringify({
              fields: [
                "crustdata_company_id",
                "basic_info.name",
                "basic_info.logo_permalink",
                "basic_info.year_founded",
                "headcount.total",
                "headcount.growth_percent",
                "funding.last_round_type",
                "funding.last_fundraise_date",
                "funding.total_investment_usd",
                "revenue.acquisition_status",
                "revenue.public_markets.ipo_date",
              ],
              filters: {
                field: "crustdata_company_id",
                type: "in",
                value: providerCompanyIds,
              },
              limit: providerCompanyIds.length,
            }),
            cache: "no-store",
            headers: {
              Accept: "application/json",
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              "x-api-version": crustCompanyApiVersion,
            },
            method: "POST",
            redirect: "error",
            signal: controller.signal,
          }),
          timeout,
        ]);
        const receiptMetadata = readCrustReceiptMetadata(
          response.headers,
          response.status,
          jitterMs,
        );
        creditsUsedMilli = receiptMetadata.creditsUsedMilli;
        let body: unknown;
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
            return Object.freeze({
              answered: false,
              creditsUsedMilli,
              results: [],
            });
          }
          try {
            body = await Promise.race([
              readJson(
                response,
                controller.signal,
                searchByIdsResponseByteLimit,
                () => undefined,
              ),
              timeout,
            ]);
          } catch {
            body = undefined;
          }
        } else {
          void response.body?.cancel().catch(() => undefined);
        }
        const httpFailure = crustProfessionalSearchHttpFailure(
          response.status,
          body,
        );
        if (httpFailure)
          return Object.freeze({
            answered: false,
            creditsUsedMilli,
            results: [],
          });
        const companies = path(body, ["companies"]);
        if (!Array.isArray(companies)) {
          return Object.freeze({
            answered: false,
            creditsUsedMilli,
            results: [],
          });
        }
        const projected = projectObservations(companies, providerCompanyIds);
        return Object.freeze({
          answered: projected !== null && response.ok,
          creditsUsedMilli,
          results: projected ?? [],
        });
      } catch (error) {
        void error;
        return Object.freeze({
          answered: false,
          creditsUsedMilli,
          results: [],
        });
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    },
  };
  return Object.freeze(port);
}
