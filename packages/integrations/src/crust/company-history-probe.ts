import "server-only";

import type { ContactEnrichmentDiscoveryErrorCode } from "@provena/application";
import { normalizeCompanyWebsiteDomain } from "@provena/domain";

import {
  crustAccountHttpFailure,
  crustAccountResponseByteLimit,
  parseCrustCompanyHistoryEndpointGrants,
  type CrustCompanyHistoryEndpointGrants,
} from "./account-contract.ts";
import {
  projectCompanyEnrichObservations,
  crustCompanyEnrichUrl,
  type CompanyEnrichHeadcountPoint,
} from "./company-enrich.ts";
import { crustCompanyApiVersion } from "./company-facts.ts";
import {
  createCrustCompanyIdentify,
  crustCompanyIdentifyConfidenceFloor,
  type CrustCompanyIdentifyCandidateShape,
} from "./company-identify.ts";
import {
  BodySizeLimitError,
  DeadlineError,
  MalformedBodyError,
  readJson,
} from "./http.ts";
import { readCrustMetadata, readCrustReceiptMetadata } from "./metadata.ts";
import {
  crustProfessionalSearchHttpFailure,
  type ProfessionalSearchCallContext,
  type ProfessionalSearchErrorCode,
} from "./professional-search-contract.ts";

const accountEndpointsUrl = "https://api.crustdata.com/account/endpoints";
const historyResponseByteLimit = 4 * 1024 * 1024;

export type CrustCompanyHistoryProbeOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
}>;

export type CrustCompanyHistoryEndpointAccessOutcome =
  | Readonly<{
      outcome: "available";
      httpStatus: number;
      grants: CrustCompanyHistoryEndpointGrants;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode:
        ContactEnrichmentDiscoveryErrorCode | "provider_discovery_billed";
      httpStatus: number | null;
    }>;

/** Reduced to counts and an id: no candidate name leaves this module. */
export type CrustCompanyHistoryIdentifyOutcome = Readonly<{
  outcome: "accepted" | "failed" | "ambiguous";
  errorCode: ProfessionalSearchErrorCode | null;
  httpStatus: number | null;
  creditsUsedMilli: number | null;
  /** Best confidence over every named candidate, floor or not. */
  topConfidence: number | null;
  candidatesAtOrAboveFloor: number;
  /** Candidates at or above the floor whose domain equals the one given;
   * null when no domain was given. */
  candidatesWithMatchingDomain: number | null;
  /** Set only when exactly one named candidate reaches the floor, or, with a
   * domain, exactly one of them carries that domain. */
  resolvedCompanyId: number | null;
  industriesPresent: boolean | null;
  industryCount: number | null;
}>;

/**
 * What a 2xx enrich answer looked like, as booleans, counts and schema field
 * names only. It exists so a refused envelope can be explained without keeping
 * the body: no value, name, domain or id from the answer is in it.
 */
export type CrustCompanyHistoryResponseDiagnostics = Readonly<{
  contentTypeJson: boolean;
  /** Bytes read before the body ended or the limit tripped; null when no
   * read was attempted. */
  responseBytes: number | null;
  byteLimitExceeded: boolean;
  topLevelKind: "array" | "object" | "other" | "unreadable";
  entryCount: number | null;
  /** The first entry's `matched_on`; null when there is no first entry. */
  matchedOnKind: "string" | "number" | "other" | "absent" | null;
  /** The first entry's `matches` length. */
  matchCount: number | null;
  /** Sorted top-level keys of the first match's `company_data`, at most 30,
   * each lowercase snake case of at most 64 characters. */
  companyDataKeys: readonly string[];
  timeseriesPresent: boolean;
}>;

export type CrustCompanyHistoryFetchOutcome = Readonly<{
  outcome: "accepted" | "failed" | "ambiguous";
  errorCode:
    ProfessionalSearchErrorCode | "provider_endpoint_unavailable" | null;
  /** False only when no request left this process. */
  dispatched: boolean;
  httpStatus: number | null;
  creditsUsedMilli: number | null;
  envelopeAccepted: boolean;
  /** Null unless a 2xx answer was received. */
  diagnostics: CrustCompanyHistoryResponseDiagnostics | null;
  points: readonly CompanyEnrichHeadcountPoint[];
}>;

export interface CrustCompanyHistoryProbePort {
  readonly readEndpointAccess: (
    context: ProfessionalSearchCallContext,
  ) => Promise<CrustCompanyHistoryEndpointAccessOutcome>;
  readonly identify: (
    name: string,
    /** A domain already normalised by `normalizeCompanyWebsiteDomain`. */
    domain: string | null,
    context: ProfessionalSearchCallContext,
  ) => Promise<CrustCompanyHistoryIdentifyOutcome>;
  readonly fetchHistory: (
    providerCompanyId: number,
    context: ProfessionalSearchCallContext,
  ) => Promise<CrustCompanyHistoryFetchOutcome>;
}

function deadlineScope(
  now: () => number,
  context: ProfessionalSearchCallContext,
  maximumMs: number,
) {
  const startedAt = now();
  const supplied =
    context.deadline instanceof Date ? context.deadline.valueOf() : Number.NaN;
  const durationMs = Math.min(startedAt + maximumMs, supplied) - startedAt;
  if (!Number.isFinite(startedAt) || !Number.isFinite(durationMs)) return null;
  if (durationMs <= 0) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DeadlineError());
    }, durationMs);
  });
  return {
    controller,
    timeout,
    dispose: () => {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

function isJson(response: Response): boolean {
  const contentType = response.headers.get("content-type");
  return (
    contentType !== null &&
    /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/iu.test(contentType)
  );
}

const companyDataKeyLimit = 30;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function diagnoseBody(
  base: Pick<
    CrustCompanyHistoryResponseDiagnostics,
    "contentTypeJson" | "responseBytes" | "byteLimitExceeded"
  >,
  body: unknown,
): CrustCompanyHistoryResponseDiagnostics {
  const entries = Array.isArray(body) ? body : null;
  const first = asRecord(entries?.[0]);
  const matches = first === null ? undefined : first.matches;
  const matchedOn = first === null ? undefined : first.matched_on;
  const companyData = asRecord(
    asRecord(Array.isArray(matches) ? matches[0] : null)?.company_data,
  );
  return Object.freeze({
    ...base,
    topLevelKind:
      entries !== null ? "array" : asRecord(body) !== null ? "object" : "other",
    entryCount: entries?.length ?? null,
    matchedOnKind:
      first === null
        ? null
        : matchedOn === undefined
          ? "absent"
          : typeof matchedOn === "string"
            ? "string"
            : typeof matchedOn === "number"
              ? "number"
              : "other",
    matchCount: Array.isArray(matches) ? matches.length : null,
    companyDataKeys: Object.freeze(
      Object.keys(companyData ?? {})
        .filter((key) => key.length <= 64 && /^[a-z0-9_]+$/u.test(key))
        .sort()
        .slice(0, companyDataKeyLimit),
    ),
    timeseriesPresent: Array.isArray(
      asRecord(companyData?.headcount)?.timeseries,
    ),
  });
}

const unreadableBody = Object.freeze({
  topLevelKind: "unreadable" as const,
  entryCount: null,
  matchedOnKind: null,
  matchCount: null,
  companyDataKeys: Object.freeze([]),
  timeseriesPresent: false,
});

const unavailableProbe: CrustCompanyHistoryProbePort = Object.freeze({
  readEndpointAccess: async () => ({
    outcome: "failed" as const,
    errorCode: "provider_not_configured" as const,
    httpStatus: null,
  }),
  identify: async () => ({
    outcome: "failed" as const,
    errorCode: "provider_not_configured" as const,
    httpStatus: null,
    creditsUsedMilli: null,
    topConfidence: null,
    candidatesAtOrAboveFloor: 0,
    candidatesWithMatchingDomain: null,
    resolvedCompanyId: null,
    industriesPresent: null,
    industryCount: null,
  }),
  fetchHistory: async () => ({
    outcome: "failed" as const,
    errorCode: "provider_not_configured" as const,
    dispatched: false,
    httpStatus: null,
    creditsUsedMilli: null,
    envelopeAccepted: false,
    diagnostics: null,
    points: [],
  }),
});

/**
 * Manual proof surface for `scripts/providers/crustdata-probe.ts
 * --company-history`: one free account read, one free identify and one paid
 * `/company/enrich` for one id with `fields: ["headcount"]`, the exact body a
 * backfill would send. It never retries, and unlike
 * `createCrustCompanyEnrich` it keeps failed, ambiguous and malformed answers
 * apart, because the operator must see which one happened before any repeat is
 * authorised.
 */
export function createCrustCompanyHistoryProbe(
  options: CrustCompanyHistoryProbeOptions,
): CrustCompanyHistoryProbePort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableProbe;
  const now = options.now ?? Date.now;
  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${apiKey}`,
    "x-api-version": crustCompanyApiVersion,
  };
  const port: CrustCompanyHistoryProbePort = {
    async readEndpointAccess(context) {
      const scope = deadlineScope(now, context, 10_000);
      if (scope === null)
        return {
          outcome: "failed",
          errorCode: "provider_timeout",
          httpStatus: null,
        };
      let httpStatus: number | null = null;
      try {
        const response = await Promise.race([
          options.fetchApi(accountEndpointsUrl, {
            cache: "no-store",
            headers,
            method: "GET",
            redirect: "error",
            signal: scope.controller.signal,
          }),
          scope.timeout,
        ]);
        httpStatus = response.status;
        const observed = readCrustMetadata(response.headers, 0);
        if (observed.creditsUsed !== null && observed.creditsUsed > 0) {
          void response.body?.cancel().catch(() => undefined);
          return {
            outcome: "failed",
            errorCode: "provider_discovery_billed",
            httpStatus,
          };
        }
        let body: unknown;
        if (response.ok || response.status === 403) {
          try {
            body = await Promise.race([
              readJson(
                response,
                scope.controller.signal,
                crustAccountResponseByteLimit,
              ),
              scope.timeout,
            ]);
          } catch (error) {
            if (response.ok) throw error;
          }
        } else {
          void response.body?.cancel().catch(() => undefined);
        }
        const failure = crustAccountHttpFailure(response.status, body);
        if (failure !== null)
          return { outcome: "failed", errorCode: failure, httpStatus };
        const grants = parseCrustCompanyHistoryEndpointGrants(body);
        return grants.ok
          ? { outcome: "available", httpStatus, grants: grants.value }
          : { outcome: "failed", errorCode: grants.errorCode, httpStatus };
      } catch (error) {
        return {
          outcome: "failed",
          errorCode:
            error instanceof MalformedBodyError
              ? "provider_response_malformed"
              : scope.controller.signal.aborted ||
                  error instanceof DeadlineError
                ? "provider_timeout"
                : "provider_unavailable",
          httpStatus,
        };
      } finally {
        scope.dispose();
      }
    },

    async identify(name, domain, context) {
      let httpStatus: number | null = null;
      let shapes: readonly CrustCompanyIdentifyCandidateShape[] = [];
      const identify = createCrustCompanyIdentify({
        apiKey,
        fetchApi: async (input, init) => {
          const response = await options.fetchApi(input, init);
          httpStatus = response.status;
          return response;
        },
        now,
        observeCandidates: (observed) => {
          shapes = observed;
        },
      });
      const result = await identify.identify([name], context);
      const atOrAboveFloor = shapes.filter(
        (shape) => shape.confidence >= crustCompanyIdentifyConfidenceFloor,
      );
      const domainMatches =
        domain === null
          ? null
          : atOrAboveFloor.filter(
              (shape) => normalizeCompanyWebsiteDomain(shape.domain) === domain,
            );
      let resolved: CrustCompanyIdentifyCandidateShape | undefined;
      if (domainMatches !== null) {
        // The id comes from the matching candidate itself: the adapter's
        // projection keeps only the top three by confidence, which can leave
        // out the one whose domain matches.
        resolved = domainMatches.length === 1 ? domainMatches[0] : undefined;
      } else {
        const only =
          atOrAboveFloor.length === 1 ? atOrAboveFloor[0] : undefined;
        const groundable =
          result.outcome === "accepted" ? (result.value[0]?.matches ?? []) : [];
        resolved =
          only !== undefined &&
          groundable.length === 1 &&
          groundable[0]?.companyId === only.companyId
            ? only
            : undefined;
      }
      return {
        outcome: result.outcome,
        errorCode: result.outcome === "accepted" ? null : result.errorCode,
        httpStatus,
        creditsUsedMilli: result.metadata.creditsUsedMilli,
        topConfidence:
          shapes.length === 0
            ? null
            : Math.max(...shapes.map((shape) => shape.confidence)),
        candidatesAtOrAboveFloor: atOrAboveFloor.length,
        candidatesWithMatchingDomain: domainMatches?.length ?? null,
        resolvedCompanyId: resolved?.companyId ?? null,
        industriesPresent:
          resolved === undefined ? null : resolved.industryCount !== null,
        industryCount: resolved?.industryCount ?? null,
      };
    },

    async fetchHistory(providerCompanyId, context) {
      const refused = (
        errorCode: "provider_invalid_request" | "provider_timeout",
      ): CrustCompanyHistoryFetchOutcome => ({
        outcome: "failed",
        errorCode,
        dispatched: false,
        httpStatus: null,
        creditsUsedMilli: null,
        envelopeAccepted: false,
        diagnostics: null,
        points: [],
      });
      if (!Number.isSafeInteger(providerCompanyId) || providerCompanyId <= 0)
        return refused("provider_invalid_request");
      const scope = deadlineScope(now, context, 30_000);
      if (scope === null) return refused("provider_timeout");
      const random = (options.random ?? Math.random)();
      const jitterMs =
        Number.isFinite(random) && random >= 0 && random < 1
          ? Math.floor(random * 251)
          : 0;
      let httpStatus: number | null = null;
      let creditsUsedMilli: number | null = null;
      let diagnostics: CrustCompanyHistoryResponseDiagnostics | null = null;
      const ambiguous = (
        errorCode: ProfessionalSearchErrorCode,
      ): CrustCompanyHistoryFetchOutcome => ({
        outcome: "ambiguous",
        errorCode,
        dispatched: true,
        httpStatus,
        creditsUsedMilli,
        envelopeAccepted: false,
        diagnostics,
        points: [],
      });
      try {
        const response = await Promise.race([
          options.fetchApi(crustCompanyEnrichUrl, {
            body: JSON.stringify({
              crustdata_company_ids: [providerCompanyId],
              fields: ["headcount"],
            }),
            cache: "no-store",
            headers: { ...headers, "Content-Type": "application/json" },
            method: "POST",
            redirect: "error",
            signal: scope.controller.signal,
          }),
          scope.timeout,
        ]);
        httpStatus = response.status;
        creditsUsedMilli = readCrustReceiptMetadata(
          response.headers,
          response.status,
          jitterMs,
        ).creditsUsedMilli;
        if (!response.ok) {
          let body: unknown;
          if (response.status === 403) {
            try {
              body = await Promise.race([
                readJson(
                  response,
                  scope.controller.signal,
                  historyResponseByteLimit,
                ),
                scope.timeout,
              ]);
            } catch {
              body = undefined;
            }
          } else {
            void response.body?.cancel().catch(() => undefined);
          }
          return {
            outcome: "failed",
            errorCode:
              response.status === 404 || response.status === 410
                ? "provider_endpoint_unavailable"
                : (crustProfessionalSearchHttpFailure(response.status, body) ??
                  "provider_response_malformed"),
            dispatched: true,
            httpStatus,
            creditsUsedMilli,
            envelopeAccepted: false,
            diagnostics: null,
            points: [],
          };
        }
        if (!isJson(response)) {
          void response.body?.cancel().catch(() => undefined);
          diagnostics = Object.freeze({
            contentTypeJson: false,
            responseBytes: null,
            byteLimitExceeded: false,
            ...unreadableBody,
          });
          return ambiguous("provider_response_malformed");
        }
        // Counted on the way through, so an overrun still reports its size.
        let bytesRead = 0;
        const counted = new Response(
          response.body?.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform(chunk, controller) {
                bytesRead += chunk.byteLength;
                controller.enqueue(chunk);
              },
            }),
          ) ?? null,
        );
        let body: unknown;
        try {
          body = await Promise.race([
            readJson(
              counted,
              scope.controller.signal,
              historyResponseByteLimit,
            ),
            scope.timeout,
          ]);
        } catch (error) {
          diagnostics = Object.freeze({
            contentTypeJson: true,
            responseBytes: bytesRead,
            byteLimitExceeded: error instanceof BodySizeLimitError,
            ...unreadableBody,
          });
          throw error;
        }
        diagnostics = diagnoseBody(
          {
            contentTypeJson: true,
            responseBytes: bytesRead,
            byteLimitExceeded: false,
          },
          body,
        );
        const projected = Array.isArray(body)
          ? projectCompanyEnrichObservations(body, [providerCompanyId])
          : null;
        const observation = projected?.length === 1 ? projected[0] : undefined;
        if (observation === undefined)
          return ambiguous("provider_response_malformed");
        return {
          outcome: "accepted",
          errorCode: null,
          dispatched: true,
          httpStatus,
          creditsUsedMilli,
          envelopeAccepted: true,
          diagnostics,
          points: observation.history,
        };
      } catch (error) {
        return ambiguous(
          error instanceof BodySizeLimitError
            ? "provider_response_oversized"
            : error instanceof MalformedBodyError
              ? "provider_response_malformed"
              : scope.controller.signal.aborted ||
                  error instanceof DeadlineError
                ? "provider_timeout"
                : "provider_unavailable",
        );
      } finally {
        scope.dispose();
      }
    },
  };
  return Object.freeze(port);
}
