import "server-only";

import type {
  MarketHeadcountCallContext,
  MarketHeadcountFetchOutcome,
  MarketHeadcountHistoryPort,
  MarketHeadcountIdentifyCandidate,
  MarketHeadcountIdentifyOutcome,
} from "@provena/application";
import { isCanonicalWireLiteral } from "@provena/contracts";
import type { MarketHeadcountProviderErrorCode } from "@provena/domain";

import {
  crustCompanyEnrichUrl,
  projectCompanyEnrichObservations,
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

const historyResponseByteLimit = 4 * 1024 * 1024;
const historyTimeoutMaximumMs = 30_000;
const crustCompanyIdPattern = /^[1-9][0-9]{0,18}$/u;
const industriesMaximum = 10;
const industryLengthMaximum = 100;

export type CrustMarketHeadcountHistoryOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
}>;

export const unavailableMarketHeadcountHistory: MarketHeadcountHistoryPort =
  Object.freeze({
    identify: async () =>
      Object.freeze({
        outcome: "failed" as const,
        errorCode: "provider_not_configured" as const,
      }),
    fetchHistory: async () =>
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

function candidate(
  shape: CrustCompanyIdentifyCandidateShape,
): MarketHeadcountIdentifyCandidate {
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

/**
 * The Crustdata calls of the market headcount backfill. `identify` is free and
 * returns every named candidate for the caller to judge; `fetchHistory` is the
 * paid `/company/enrich` for one id with `fields: ["headcount"]`, the exact body
 * the manual probe observed (`company-history-probe.ts`). It never retries, and
 * it keeps every answer apart because the caller settles each one differently:
 *
 *   * `accepted`: a 2xx whose envelope names the requested id, with its points
 *     (none when `matches` is empty).
 *   * `refused`: a 4xx or 5xx that reported no charge, with the cooldown the
 *     answer carried. 404 and 410 are `provider_endpoint_unavailable`, so a
 *     retired endpoint shows up as itself.
 *   * `failed`: a 4xx or 5xx that reported a charge.
 *   * `ambiguous`: anything that may have been charged and cannot be read: a
 *     timeout, a reset, a non-JSON, malformed or oversized 2xx, or a status no
 *     code names.
 *   * `not_sent`: nothing left this process.
 *
 * The shared enrich parser reads the envelope; this module does not copy it.
 */
export function createCrustMarketHeadcountHistory(
  options: CrustMarketHeadcountHistoryOptions,
): MarketHeadcountHistoryPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableMarketHeadcountHistory;
  const now = options.now ?? Date.now;
  const port: MarketHeadcountHistoryPort = {
    async identify(
      name: string,
      context: MarketHeadcountCallContext,
    ): Promise<MarketHeadcountIdentifyOutcome> {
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

    async fetchHistory(
      crustCompanyId: string,
      context: MarketHeadcountCallContext,
    ): Promise<MarketHeadcountFetchOutcome> {
      const notSent = (
        errorCode: MarketHeadcountProviderErrorCode,
      ): MarketHeadcountFetchOutcome =>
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
        Math.min(startedAt + historyTimeoutMaximumMs, suppliedDeadline) -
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
      ): MarketHeadcountFetchOutcome =>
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
              fields: ["headcount"],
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
                readJson(response, controller.signal, historyResponseByteLimit),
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
          readJson(response, controller.signal, historyResponseByteLimit),
          timeout,
        ]);
        const projected = Array.isArray(body)
          ? projectCompanyEnrichObservations(body, [providerId])
          : null;
        const observation = projected?.length === 1 ? projected[0] : undefined;
        if (observation === undefined) {
          return ambiguous("provider_response_malformed");
        }
        return Object.freeze({
          outcome: "accepted" as const,
          points: Object.freeze(
            observation.history.map((point) =>
              Object.freeze({
                headcount: point.headcount,
                observedOn: point.observedOn,
              }),
            ),
          ),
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
