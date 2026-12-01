import "server-only";

import { z } from "zod";

import { crustCompanyApiVersion } from "./company-facts.ts";
import { crustProfessionalSearchHttpFailure } from "./professional-search-contract.ts";
import type { ProfessionalSearchCallContext } from "./professional-search-contract.ts";
import { DeadlineError, readJson } from "./http.ts";
import { readCrustReceiptMetadata } from "./metadata.ts";

/**
 * S3 (PRO-302). `POST /company/enrich` for the weekly headcount history and
 * dated funding rounds an `employer_definition` requirement's "while there"
 * growth needs. Confirmed by the Step 0 probe (2026-09-26, via the vendor's
 * MCP wrapper, `x-api-version 2025-11-01`, 2 real ids, 4.0 credits total --
 * i.e. 2 credits per company): a batch of up to two ids was accepted and
 * billed per company; the maximum batch size was not probed further, so this
 * adapter ships the conservative `crustCompanyEnrichMaximum` of 10 ids per
 * call as a named constant rather than assuming the account's true ceiling.
 * All numeric values below (credits, point counts, dates) are invented
 * synthetic figures for illustration in this comment only, never the
 * probe's own payload.
 */

export const crustCompanyEnrichUrl =
  "https://api.crustdata.com/company/enrich" as const;
export const crustCompanyEnrichMaximum = 10;

const enrichResponseByteLimit = 4 * 1024 * 1024;

const providerCompanyIdSchema = z.number().int().positive();

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function path(value: unknown, keys: readonly string[]): unknown {
  let current: unknown = value;
  for (const key of keys) {
    const next = record(current);
    if (next === null) return undefined;
    current = next[key];
  }
  return current;
}

export function token(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 80)
    .replace(/_+$/u, "");
  return normalized === "" ? null : normalized;
}

export function isoDate(value: unknown): string | null {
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

export function nonnegativeInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export type CompanyEnrichHeadcountPoint = Readonly<{
  headcount: number;
  observedOn: string;
}>;

export type CompanyEnrichFundingRound = Readonly<{
  amountUsd: number | null;
  announcedOn: string;
  roundType: string;
}>;

/**
 * A milestone marked `is_fund` is a fund the company raised as an investor,
 * not a round it took (`company-facts.ts`'s own `fundingRounds()` reader
 * makes the same distinction; reimplemented here rather than importing a
 * private helper).
 */
function fundingRounds(value: unknown): readonly CompanyEnrichFundingRound[] {
  if (!Array.isArray(value)) return [];
  const rounds = value.flatMap((round): CompanyEnrichFundingRound[] => {
    if (record(round) === null || path(round, ["is_fund"]) === true) return [];
    const roundType = token(path(round, ["round_type"]));
    const announcedOn =
      isoDate(path(round, ["funding_date"])) ?? isoDate(path(round, ["date"]));
    if (roundType === null || announcedOn === null) return [];
    return [
      {
        amountUsd: nonnegativeInteger(path(round, ["amount_usd"])),
        announcedOn,
        roundType,
      },
    ];
  });
  return Object.freeze(
    rounds
      .sort((left, right) => right.announcedOn.localeCompare(left.announcedOn))
      .slice(0, 20),
  );
}

function headcountTimeseries(
  value: unknown,
): readonly CompanyEnrichHeadcountPoint[] {
  if (!Array.isArray(value)) return [];
  const points = value.flatMap((point): CompanyEnrichHeadcountPoint[] => {
    const observedOn = isoDate(path(point, ["date"]));
    const headcount = nonnegativeInteger(path(point, ["employee_count"]));
    return observedOn === null || headcount === null
      ? []
      : [{ headcount, observedOn }];
  });
  return Object.freeze(
    [...points].sort((left, right) =>
      left.observedOn.localeCompare(right.observedOn),
    ),
  );
}

export type CompanyEnrichObservation = Readonly<{
  history: readonly CompanyEnrichHeadcountPoint[];
  providerCompanyId: number;
  rounds: readonly CompanyEnrichFundingRound[];
}>;

/**
 * Crustdata's 2025-11-01 reference types `matched_on` as a string (the
 * `crustdata_company_ids` example is the quoted `"628895"`), so a canonical
 * decimal string and a positive integer are both read as the requested id.
 * Leading zeros, signs, spaces and fractions are not.
 */
function matchedOnCompanyId(value: unknown): number | null {
  if (typeof value === "string") {
    if (!/^[1-9][0-9]*$/u.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  const parsed = providerCompanyIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * What one entry of the answer says: the id it matched and either the company's data or that Crustdata does
 * not know the id (an empty `matches`). This is the envelope rule, written once: `matched_on` must be the
 * canonical id, the first match must be an object, and a `crustdata_company_id` it carries must be the id
 * `matched_on` echoed.
 */
export type CompanyEnrichEntry =
  | Readonly<{
      kind: "matched";
      providerCompanyId: number;
      company: Record<string, unknown>;
    }>
  | Readonly<{ kind: "not_found"; providerCompanyId: number }>;

function enrichEntry(entry: unknown): CompanyEnrichEntry | null {
  const matchedOn = matchedOnCompanyId(path(entry, ["matched_on"]));
  if (matchedOn === null) return null;
  const matches = path(entry, ["matches"]);
  if (!Array.isArray(matches) || matches.length === 0) {
    return Object.freeze({ kind: "not_found", providerCompanyId: matchedOn });
  }
  const company = record(path(matches[0], ["company_data"]));
  if (company === null) return null;
  // A numeric `crustdata_company_id` is the provider's own statement of which
  // company this is: when present it must be the id `matched_on` echoed.
  const dataId = company["crustdata_company_id"];
  if (dataId !== undefined) {
    const parsedDataId = providerCompanyIdSchema.safeParse(dataId);
    if (!parsedDataId.success || parsedDataId.data !== matchedOn) return null;
  }
  return Object.freeze({
    company,
    kind: "matched",
    providerCompanyId: matchedOn,
  });
}

/**
 * The answer of a call for one id: exactly one entry, for that id. Null when the answer is not that, so the
 * caller treats it as unreadable.
 */
export function readCompanyEnrichEntry(
  entries: unknown,
  requestedId: number,
): CompanyEnrichEntry | null {
  if (!Array.isArray(entries) || entries.length !== 1) return null;
  const entry = enrichEntry(entries[0]);
  return entry !== null && entry.providerCompanyId === requestedId
    ? entry
    : null;
}

function observation(entry: unknown): CompanyEnrichObservation | null {
  const read = enrichEntry(entry);
  if (read === null) return null;
  if (read.kind === "not_found") {
    return Object.freeze({
      history: [],
      providerCompanyId: read.providerCompanyId,
      rounds: [],
    });
  }
  return Object.freeze({
    history: headcountTimeseries(
      path(read.company, ["headcount", "timeseries"]),
    ),
    providerCompanyId: read.providerCompanyId,
    rounds: fundingRounds(path(read.company, ["funding", "milestones"])),
  });
}

export function projectCompanyEnrichObservations(
  entries: readonly unknown[],
  requested: readonly number[],
): readonly CompanyEnrichObservation[] | null {
  if (entries.length > requested.length) return null;
  const seen = new Set<number>();
  const observations: CompanyEnrichObservation[] = [];
  for (const entry of entries) {
    const parsed = observation(entry);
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

export type CrustCompanyEnrichOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
}>;

export type CrustCompanyEnrichResult = Readonly<{
  creditsUsedMilli: number | null;
  results: readonly CompanyEnrichObservation[];
}>;

export interface CrustCompanyEnrichPort {
  readonly enrich: (
    providerCompanyIds: readonly number[],
    context: ProfessionalSearchCallContext,
  ) => Promise<CrustCompanyEnrichResult>;
}

export const unavailableCompanyEnrich: CrustCompanyEnrichPort = Object.freeze({
  enrich: async () => Object.freeze({ creditsUsedMilli: null, results: [] }),
});

/**
 * Fixed-origin `/company/enrich`, at most `crustCompanyEnrichMaximum` ids per
 * call. No free-call rule (this is always a paid endpoint): a failed,
 * ambiguous or malformed response settles as an empty result, exactly like
 * `company-search-by-ids.ts`, so `ensureCompanyFacts` leaves the company's
 * history reservation for a later retry rather than throwing.
 */
export function createCrustCompanyEnrich(
  options: CrustCompanyEnrichOptions,
): CrustCompanyEnrichPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableCompanyEnrich;
  const port: CrustCompanyEnrichPort = {
    async enrich(providerCompanyIds, context) {
      if (
        providerCompanyIds.length === 0 ||
        providerCompanyIds.length > crustCompanyEnrichMaximum
      ) {
        return Object.freeze({ creditsUsedMilli: null, results: [] });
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
        return Object.freeze({ creditsUsedMilli: null, results: [] });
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
          options.fetchApi(crustCompanyEnrichUrl, {
            body: JSON.stringify({
              crustdata_company_ids: providerCompanyIds,
              fields: ["headcount", "funding"],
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
            return Object.freeze({ creditsUsedMilli, results: [] });
          }
          try {
            body = await Promise.race([
              readJson(
                response,
                controller.signal,
                enrichResponseByteLimit,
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
          return Object.freeze({ creditsUsedMilli, results: [] });
        if (!Array.isArray(body)) {
          return Object.freeze({ creditsUsedMilli, results: [] });
        }
        const projected = projectCompanyEnrichObservations(
          body,
          providerCompanyIds,
        );
        return Object.freeze({ creditsUsedMilli, results: projected ?? [] });
      } catch (error) {
        void error;
        return Object.freeze({ creditsUsedMilli, results: [] });
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    },
  };
  return Object.freeze(port);
}
