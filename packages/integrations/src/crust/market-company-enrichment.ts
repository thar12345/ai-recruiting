import "server-only";

import type {
  MarketCompanyEnrichmentCallContext,
  MarketCompanyEnrichmentFetchOutcome,
  MarketCompanyEnrichmentIdentifyOutcome,
  MarketCompanyEnrichmentProviderPort,
} from "@provena/application";
import { isCanonicalWireLiteral } from "@provena/contracts";
import type {
  MarketCompanyEnrichmentAnswer,
  MarketCompanyEnrichmentFunctionPointInput,
  MarketCompanyEnrichmentOpenJobsPointInput,
  MarketCompanyEnrichmentRoundInput,
  MarketCompanyEnrichmentSeriesStatus,
  MarketHeadcountProviderErrorCode,
} from "@provena/domain";

import {
  crustCompanyEnrichUrl,
  isoDate,
  nonnegativeInteger,
  path,
  readCompanyEnrichEntry,
  record,
  token,
} from "./company-enrich.ts";
import { crustCompanyApiVersion } from "./company-facts.ts";
import {
  createCrustCompanyIdentify,
  type CrustCompanyIdentifyCandidateShape,
} from "./company-identify.ts";
import {
  BodySizeLimitError,
  DeadlineError,
  MalformedBodyError,
  readJson,
} from "./http.ts";
import { readCrustReceiptMetadata } from "./metadata.ts";
import {
  crustProfessionalSearchHttpFailure,
  type ProfessionalSearchErrorCode,
} from "./professional-search-contract.ts";

const enrichmentResponseByteLimit = 4 * 1024 * 1024;
const enrichmentTimeoutMaximumMs = 30_000;
const crustCompanyIdPattern = /^[1-9][0-9]{0,18}$/u;
const industriesMaximum = 10;
const industryLengthMaximum = 100;

/**
 * The `investors_detailed[].type` values that denote a firm. Empty until a recorded answer proves one: the
 * only value the repository has seen is `person`. While it is empty no lead investor is kept, and a round's
 * lead investors are stored as unknown rather than guessed.
 */
export const crustFirmInvestorTypes: readonly string[] = Object.freeze([]);

export type CrustMarketCompanyEnrichmentOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
  /** The investor types that denote a firm. Tests inject one; production passes none. */
  firmInvestorTypes?: readonly string[];
}>;

export const unavailableMarketCompanyEnrichment: MarketCompanyEnrichmentProviderPort =
  Object.freeze({
    identify: async () =>
      Object.freeze({
        outcome: "failed" as const,
        errorCode: "provider_not_configured" as const,
      }),
    fetchEnrichment: async () =>
      Object.freeze({
        outcome: "not_sent" as const,
        errorCode: "provider_not_configured" as const,
      }),
  });

/** The shared identify transport's codes are this vocabulary's, less one that no call here makes. */
function providerErrorCode(
  code: ProfessionalSearchErrorCode,
): MarketHeadcountProviderErrorCode {
  return code === "provider_response_over_cardinality"
    ? "provider_response_malformed"
    : code;
}

/** Trimmed, one to 100 characters each, distinct, at most ten: what the identity door stores. */
function storableIndustries(value: readonly string[] | null): string[] {
  const kept = new Set<string>();
  for (const industry of value ?? []) {
    const trimmed = industry.trim();
    if (trimmed.length >= 1 && trimmed.length <= industryLengthMaximum) {
      kept.add(trimmed);
    }
    if (kept.size === industriesMaximum) break;
  }
  return [...kept];
}

function candidate(shape: CrustCompanyIdentifyCandidateShape) {
  return Object.freeze({
    confidence: shape.confidence,
    crustCompanyId: String(shape.companyId),
    domain: shape.domain,
    industries: Object.freeze(storableIndustries(shape.industries)),
  });
}

function isJson(response: Response): boolean {
  const contentType = response.headers.get("content-type");
  return (
    contentType !== null &&
    /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/iu.test(contentType)
  );
}

const normalizedName = (name: string) => name.trim().toLocaleLowerCase("en-US");

/**
 * The lead investors of one milestone, as firms only. The names come from `lead_investors`, a string or an
 * array of strings, never split. A name is kept only when `investors_detailed` has an object with the same
 * name (trimmed, case-insensitive) whose `type` is one of `firmTypes`; a `person` type, a name with no entry
 * and a list with no detail are withheld, and then the whole list is unknown (`null`), never a part of it.
 * No lead named at all is the empty list. Nothing but the names of `lead_investors` is ever returned: the
 * detail is read for the comparison only.
 */
export function selectFirmLeadInvestors(
  milestone: unknown,
  firmTypes: readonly string[],
): readonly string[] | null {
  const raw = path(milestone, ["lead_investors"]);
  let names: string[];
  if (raw === undefined || raw === null) {
    names = [];
  } else if (typeof raw === "string") {
    names = [raw];
  } else if (
    Array.isArray(raw) &&
    raw.every((name) => typeof name === "string")
  ) {
    names = raw as string[];
  } else {
    return null;
  }
  names = names.map((name) => name.trim()).filter((name) => name !== "");
  if (names.length === 0) return Object.freeze([]);
  const details = path(milestone, ["investors_detailed"]);
  if (!Array.isArray(details)) return null;
  const firms = new Set<string>();
  const others = new Set<string>();
  for (const detail of details) {
    const name = path(detail, ["name"]);
    const type = path(detail, ["type"]);
    if (typeof name !== "string") continue;
    if (
      typeof type === "string" &&
      firmTypes.some(
        (firmType) => normalizedName(firmType) === normalizedName(type),
      )
    ) {
      firms.add(normalizedName(name));
    } else {
      others.add(normalizedName(name));
    }
  }
  const kept = names.every(
    (name) =>
      firms.has(normalizedName(name)) && !others.has(normalizedName(name)),
  );
  return kept ? Object.freeze(names) : null;
}

type ReadSeries<T> = Readonly<{
  status: MarketCompanyEnrichmentSeriesStatus;
  items: readonly T[];
  dropped: number;
}>;

const absent = Object.freeze({
  dropped: 0,
  items: [],
  status: "absent",
}) as ReadSeries<never>;
const unrecognized = (dropped = 0) =>
  Object.freeze({
    dropped,
    items: [],
    status: "unrecognized",
  }) as ReadSeries<never>;

/** `funding.milestones`: an array is stored, even when empty; a fund the company raised is not a round. */
function readFunding(
  company: Record<string, unknown>,
  firmTypes: readonly string[],
): ReadSeries<MarketCompanyEnrichmentRoundInput> {
  const milestones = path(company, ["funding", "milestones"]);
  if (milestones === undefined || milestones === null) return absent;
  if (!Array.isArray(milestones)) return unrecognized();
  const rounds: MarketCompanyEnrichmentRoundInput[] = [];
  let dropped = 0;
  for (const milestone of milestones) {
    if (record(milestone) === null) {
      dropped += 1;
      continue;
    }
    if (path(milestone, ["is_fund"]) === true) continue;
    const roundType = token(path(milestone, ["round_type"]));
    const announcedOn =
      isoDate(path(milestone, ["funding_date"])) ??
      isoDate(path(milestone, ["date"]));
    if (roundType === null || announcedOn === null) {
      dropped += 1;
      continue;
    }
    rounds.push({
      amountUsd: nonnegativeInteger(path(milestone, ["amount_usd"])),
      announcedOn,
      leadInvestors: selectFirmLeadInvestors(milestone, firmTypes),
      roundType,
    });
  }
  return Object.freeze({ dropped, items: rounds, status: "stored" });
}

/**
 * `headcount.by_function_timeseries`, whose shape no recorded answer has shown: accepted only as an object
 * whose keys are team names and whose values are arrays of the `{date, employee_count}` points of
 * `headcount.timeseries`. A point that is not one is dropped and counted; a value that is not an array, or a
 * top-level value that is not an object, is unrecognized and stores nothing.
 */
function readFunctionHeadcount(
  company: Record<string, unknown>,
): ReadSeries<MarketCompanyEnrichmentFunctionPointInput> {
  const series = path(company, ["headcount", "by_function_timeseries"]);
  if (series === undefined || series === null) return absent;
  const teams = record(series);
  if (teams === null) return unrecognized();
  const points: MarketCompanyEnrichmentFunctionPointInput[] = [];
  let dropped = 0;
  for (const [label, values] of Object.entries(teams)) {
    if (!Array.isArray(values)) return unrecognized();
    for (const point of values) {
      const observedOn = isoDate(path(point, ["date"]));
      const headcount = nonnegativeInteger(path(point, ["employee_count"]));
      if (observedOn === null || headcount === null) {
        dropped += 1;
        continue;
      }
      points.push({ headcount, observedOn, providerLabel: label });
    }
  }
  return Object.freeze({ dropped, items: points, status: "stored" });
}

/**
 * `hiring.open_jobs_timeseries`, proven only by a synthetic fixture: an array of `{date, open_jobs}` with a
 * day or a datetime and a count. A point that is not one is dropped and counted. An array with points of
 * which none is that shape, or a value that is not an array, is unrecognized and stores nothing.
 */
function readOpenJobs(
  company: Record<string, unknown>,
): ReadSeries<MarketCompanyEnrichmentOpenJobsPointInput> {
  const series = path(company, ["hiring", "open_jobs_timeseries"]);
  if (series === undefined || series === null) return absent;
  if (!Array.isArray(series)) return unrecognized();
  const points: MarketCompanyEnrichmentOpenJobsPointInput[] = [];
  let dropped = 0;
  for (const point of series) {
    const observedOn = isoDate(path(point, ["date"]));
    const openJobs = nonnegativeInteger(path(point, ["open_jobs"]));
    if (observedOn === null || openJobs === null) {
      dropped += 1;
      continue;
    }
    points.push({ observedOn, openJobs });
  }
  if (series.length > 0 && points.length === 0) return unrecognized(dropped);
  return Object.freeze({ dropped, items: points, status: "stored" });
}

function readAnswer(
  company: Record<string, unknown>,
  firmTypes: readonly string[],
): MarketCompanyEnrichmentAnswer {
  const funding = readFunding(company, firmTypes);
  const functions = readFunctionHeadcount(company);
  const jobs = readOpenJobs(company);
  return Object.freeze({
    droppedCount: funding.dropped + functions.dropped + jobs.dropped,
    functionHeadcount: Object.freeze(functions.items),
    functionHeadcountStatus: functions.status,
    fundingRounds: Object.freeze(funding.items),
    fundingStatus: funding.status,
    openJobs: Object.freeze(jobs.items),
    openJobsStatus: jobs.status,
  });
}

/**
 * The Crustdata calls of the monthly company enrichment. `identify` is free and returns every named
 * candidate for the caller to judge; `fetchEnrichment` is the paid `/company/enrich` for one id with
 * `fields: ["headcount", "funding", "hiring"]`. It never retries, and it keeps every answer apart because
 * the caller settles each one differently:
 *
 *   * `accepted`: a 2xx whose envelope names the requested id, with what the answer holds for each series
 *     and the status of each (or `matched: false` when `matches` is empty).
 *   * `refused`: a 4xx or 5xx that reported no charge, with the cooldown the answer carried. 404 and 410
 *     are `provider_endpoint_unavailable`, so a retired endpoint shows up as itself.
 *   * `failed`: a 4xx or 5xx that reported a charge.
 *   * `ambiguous`: anything that may have been charged and cannot be read: a timeout, a reset, a non-JSON,
 *     malformed or oversized 2xx, or a status no code names.
 *   * `not_sent`: nothing left this process.
 *
 * Only funding, headcount by function and open jobs are read. News, people, recent openings and any other
 * part of the answer are never read, so a person named in them cannot reach a caller.
 */
export function createCrustMarketCompanyEnrichment(
  options: CrustMarketCompanyEnrichmentOptions,
): MarketCompanyEnrichmentProviderPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableMarketCompanyEnrichment;
  const now = options.now ?? Date.now;
  const firmTypes = options.firmInvestorTypes ?? crustFirmInvestorTypes;
  const port: MarketCompanyEnrichmentProviderPort = {
    async identify(
      name: string,
      context: MarketCompanyEnrichmentCallContext,
    ): Promise<MarketCompanyEnrichmentIdentifyOutcome> {
      if (!isCanonicalWireLiteral(name)) {
        return Object.freeze({ outcome: "name_refused" as const });
      }
      let shapes: readonly CrustCompanyIdentifyCandidateShape[] = [];
      const result = await createCrustCompanyIdentify({
        apiKey,
        fetchApi: options.fetchApi,
        now,
        observeCandidates: (observed) => {
          shapes = observed;
        },
      }).identify([name], context);
      if (result.outcome !== "accepted") {
        return Object.freeze({
          outcome: "failed" as const,
          errorCode: providerErrorCode(result.errorCode),
        });
      }
      return Object.freeze({
        outcome: "accepted" as const,
        candidates: Object.freeze(shapes.map(candidate)),
      });
    },

    async fetchEnrichment(
      crustCompanyId: string,
      context: MarketCompanyEnrichmentCallContext,
    ): Promise<MarketCompanyEnrichmentFetchOutcome> {
      const notSent = (
        errorCode: MarketHeadcountProviderErrorCode,
      ): MarketCompanyEnrichmentFetchOutcome =>
        Object.freeze({ outcome: "not_sent" as const, errorCode });
      const providerId = Number(crustCompanyId);
      if (
        !crustCompanyIdPattern.test(crustCompanyId) ||
        !Number.isSafeInteger(providerId)
      ) {
        return notSent("provider_invalid_request");
      }
      const startedAt = now();
      const suppliedDeadline =
        context.deadline instanceof Date
          ? context.deadline.valueOf()
          : Number.NaN;
      const duration =
        Math.min(startedAt + enrichmentTimeoutMaximumMs, suppliedDeadline) -
        startedAt;
      if (
        !Number.isFinite(startedAt) ||
        !Number.isFinite(duration) ||
        duration <= 0
      ) {
        return notSent("provider_timeout");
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
      const ambiguous = (
        errorCode: MarketHeadcountProviderErrorCode,
      ): MarketCompanyEnrichmentFetchOutcome =>
        Object.freeze({
          outcome: "ambiguous" as const,
          errorCode,
          creditsUsedMilli,
        });
      try {
        const response = await Promise.race([
          options.fetchApi(crustCompanyEnrichUrl, {
            body: JSON.stringify({
              crustdata_company_ids: [providerId],
              fields: ["headcount", "funding", "hiring"],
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
        const receipt = readCrustReceiptMetadata(
          response.headers,
          response.status,
          jitterMs,
        );
        creditsUsedMilli = receipt.creditsUsedMilli;
        if (!response.ok) {
          let body: unknown;
          if (response.status === 403) {
            try {
              body = await Promise.race([
                readJson(
                  response,
                  controller.signal,
                  enrichmentResponseByteLimit,
                ),
                timeout,
              ]);
            } catch {
              body = undefined;
            }
          } else {
            void response.body?.cancel().catch(() => undefined);
          }
          const errorCode: MarketHeadcountProviderErrorCode =
            response.status === 404 || response.status === 410
              ? "provider_endpoint_unavailable"
              : providerErrorCode(
                  crustProfessionalSearchHttpFailure(response.status, body) ??
                    "provider_response_malformed",
                );
          if (errorCode === "provider_response_malformed") {
            return ambiguous(errorCode);
          }
          return creditsUsedMilli !== null && creditsUsedMilli > 0
            ? Object.freeze({
                outcome: "failed" as const,
                errorCode,
                creditsUsedMilli,
              })
            : Object.freeze({
                outcome: "refused" as const,
                errorCode,
                retryAfterMs: receipt.retryAfterMs,
              });
        }
        if (!isJson(response)) {
          void response.body?.cancel().catch(() => undefined);
          return ambiguous("provider_response_malformed");
        }
        const body = await Promise.race([
          readJson(response, controller.signal, enrichmentResponseByteLimit),
          timeout,
        ]);
        const entry = readCompanyEnrichEntry(body, providerId);
        if (entry === null) return ambiguous("provider_response_malformed");
        if (entry.kind === "not_found") {
          return Object.freeze({
            outcome: "accepted" as const,
            matched: false as const,
            creditsUsedMilli,
          });
        }
        return Object.freeze({
          outcome: "accepted" as const,
          matched: true as const,
          answer: readAnswer(entry.company, firmTypes),
          creditsUsedMilli,
        });
      } catch (error) {
        return ambiguous(
          error instanceof BodySizeLimitError
            ? "provider_response_oversized"
            : error instanceof MalformedBodyError
              ? "provider_response_malformed"
              : controller.signal.aborted || error instanceof DeadlineError
                ? "provider_timeout"
                : "provider_unavailable",
        );
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    },
  };
  return Object.freeze(port);
}
