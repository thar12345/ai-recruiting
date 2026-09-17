import "server-only";

import { normalizeSuppressionLinkedInUrl } from "@provena/domain";

import {
  BodySizeLimitError,
  crustResponseChecksum,
  DeadlineError,
  MalformedBodyError,
  readJson,
} from "./http.ts";
import { readCrustReceiptMetadata } from "./metadata.ts";
import { crustProfessionalSearchHttpFailure } from "./professional-search-contract.ts";

export const crustPersonEnrichUrl =
  "https://api.crustdata.com/person/enrich" as const;
export const crustPersonEnrichApiVersion = "2025-11-01" as const;

/** The two reviewed evidence phases this adapter requests. */
type CrustPersonEnrichPhase = "profile" | "dev_platform";

/**
 * The reviewed projections (live account inventory, 2026-09-12). The
 * professional phase requests the groups the normalizer reads and never
 * contact, social posts, professional-network or GitHub data; certifications
 * are disabled on the account and not requested. The dev-platform phase
 * requests only aggregate and repository sub-fields: the GitHub email, name,
 * bio, profile and website URLs, handles, organisations and repository names
 * are never requested.
 */
export const crustPersonEnrichFieldsV1 = Object.freeze({
  profile: Object.freeze([
    "crustdata_person_id",
    "basic_profile",
    "social_handles.professional_network_identifier.profile_url",
    "experience",
    "education",
    "skills",
    "honors",
    "profile_ranking",
    "metadata",
  ] as const),
  dev_platform: Object.freeze([
    "crustdata_person_id",
    "dev_platform_profiles.all_languages",
    "dev_platform_profiles.all_topics",
    "dev_platform_profiles.max_stars",
    "dev_platform_profiles.public_repo_count",
    "dev_platform_profiles.total_repos",
    "dev_platform_profiles.total_stars",
    "dev_platform_profiles.repos.archived",
    "dev_platform_profiles.repos.description",
    "dev_platform_profiles.repos.github_pushed_at",
    "dev_platform_profiles.repos.is_fork",
    "dev_platform_profiles.repos.primary_language",
    "dev_platform_profiles.repos.stars",
    "dev_platform_profiles.repos.topics",
  ] as const),
} as const satisfies Readonly<
  Record<CrustPersonEnrichPhase, readonly string[]>
>);

/** A single profile is far below this; the bound caps an unexpected answer. */
const responseByteLimit = 4 * 1024 * 1024;

export type CrustPersonEnrichErrorCode =
  | "provider_not_configured"
  | "provider_invalid_request"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_timeout"
  | "provider_response_malformed"
  | "provider_response_oversized"
  | "provider_response_over_cardinality"
  | "provider_identity_ambiguous";

type ContractResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; errorCode: CrustPersonEnrichErrorCode }>;

export type CrustPersonEnrichOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
}>;

export type CrustPersonEnrichWireRequest = Readonly<{
  fields: readonly string[];
  professional_network_profile_urls: readonly [string];
}>;

/** Closed request: exactly one canonical LinkedIn URL and one reviewed phase. */
export function parseCrustPersonEnrichRequest(
  input: unknown,
): ContractResult<
  Readonly<{ body: CrustPersonEnrichWireRequest; profileUrl: string }>
> {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    Object.keys(input).sort().join(",") !== "phase,profileUrl"
  )
    return { ok: false, errorCode: "provider_invalid_request" };
  const { phase, profileUrl } = input as {
    phase: unknown;
    profileUrl: unknown;
  };
  if (phase !== "profile" && phase !== "dev_platform")
    return { ok: false, errorCode: "provider_invalid_request" };
  const normalized = normalizeSuppressionLinkedInUrl(profileUrl);
  if (!normalized.ok)
    return { ok: false, errorCode: "provider_invalid_request" };
  const canonical = `https://www.${normalized.value.normalizedValue}`;
  return {
    ok: true,
    value: Object.freeze({
      body: Object.freeze({
        fields: crustPersonEnrichFieldsV1[phase],
        professional_network_profile_urls: Object.freeze([
          canonical,
        ]) as readonly [string],
      }),
      profileUrl: canonical,
    }),
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function structurallyBounded(value: unknown): boolean {
  const pending: Array<readonly [unknown, number]> = [[value, 0]];
  let nodes = 0;
  while (pending.length > 0) {
    const [current, depth] = pending.pop() ?? [null, 0];
    nodes += 1;
    if (nodes > 250_000 || depth > 64) return false;
    if (current === null || typeof current !== "object") continue;
    const children = Array.isArray(current)
      ? current
      : Object.values(current as Record<string, unknown>);
    for (const child of children) pending.push([child, depth + 1]);
  }
  return true;
}

function sameProfile(left: unknown, requested: string): boolean {
  const normalizedLeft = normalizeSuppressionLinkedInUrl(left);
  const normalizedRight = normalizeSuppressionLinkedInUrl(requested);
  return (
    normalizedLeft.ok &&
    normalizedRight.ok &&
    normalizedLeft.value.normalizedValue ===
      normalizedRight.value.normalizedValue
  );
}

export type CrustPersonEnrichMatch =
  | Readonly<{ matchStatus: "matched"; personData: Record<string, unknown> }>
  | Readonly<{ matchStatus: "not_found" | "redacted"; personData: null }>;

/**
 * One entry per submitted URL. An explicit `not_found` or `redacted` carries no
 * match; an empty match list without a status is not found. Several matches,
 * or one whose confidence is below 1, are an ambiguous identity.
 */
export function parseCrustPersonEnrichResponse(
  body: unknown,
  requestedProfileUrl: string,
): ContractResult<CrustPersonEnrichMatch> {
  if (!Array.isArray(body) || !structurallyBounded(body))
    return { ok: false, errorCode: "provider_response_malformed" };
  if (body.length > 1)
    return { ok: false, errorCode: "provider_response_over_cardinality" };
  const entry = record(body[0]);
  if (entry === null || !sameProfile(entry.matched_on, requestedProfileUrl))
    return { ok: false, errorCode: "provider_response_malformed" };
  const status = entry.match_status;
  if (
    status !== undefined &&
    status !== null &&
    status !== "matched" &&
    status !== "not_found" &&
    status !== "redacted"
  )
    return { ok: false, errorCode: "provider_response_malformed" };
  const matches = entry.matches ?? [];
  if (!Array.isArray(matches) || matches.length > 50)
    return { ok: false, errorCode: "provider_response_malformed" };
  if (status === "not_found" || status === "redacted")
    return matches.length === 0
      ? { ok: true, value: { matchStatus: status, personData: null } }
      : { ok: false, errorCode: "provider_response_malformed" };
  if (matches.length === 0)
    return status === "matched"
      ? { ok: false, errorCode: "provider_response_malformed" }
      : { ok: true, value: { matchStatus: "not_found", personData: null } };
  if (matches.length > 1)
    return { ok: false, errorCode: "provider_identity_ambiguous" };
  const match = record(matches[0]);
  const personData = record(match?.person_data);
  if (match === null || personData === null)
    return { ok: false, errorCode: "provider_response_malformed" };
  if (match.confidence_score !== 1)
    return typeof match.confidence_score === "number"
      ? { ok: false, errorCode: "provider_identity_ambiguous" }
      : { ok: false, errorCode: "provider_response_malformed" };
  return { ok: true, value: { matchStatus: "matched", personData } };
}

export type CrustPersonEnrichMetadata = Readonly<{
  creditsUsedMilli: number | null;
  privateRequestId: string | null;
  rateRemaining: number | null;
  retryAfterMs: number | null;
}>;

export type CrustPersonEnrichCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type CrustPersonEnrichReceipt =
  | Readonly<{
      matchStatus: "matched";
      personData: Record<string, unknown>;
      responseBytes: number;
      responseChecksum: string;
    }>
  | Readonly<{
      matchStatus: "not_found" | "redacted";
      personData: null;
      responseBytes: number;
      responseChecksum: string;
    }>;

export type CrustPersonEnrichOutcome =
  | Readonly<{
      outcome: "accepted";
      value: CrustPersonEnrichReceipt;
      metadata: CrustPersonEnrichMetadata;
      dispatched: true;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: CrustPersonEnrichErrorCode;
      metadata: CrustPersonEnrichMetadata;
      dispatched: boolean;
    }>
  | Readonly<{
      outcome: "ambiguous";
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: CrustPersonEnrichMetadata;
      dispatched: true;
    }>;

export interface CrustPersonEnrichPort {
  readonly provider: "crust";
  readonly enrich: (
    request: unknown,
    context: CrustPersonEnrichCallContext,
  ) => Promise<CrustPersonEnrichOutcome>;
}

const unknownMetadata: CrustPersonEnrichMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableCrustPersonEnrich: CrustPersonEnrichPort =
  Object.freeze({
    provider: "crust",
    enrich: async (): Promise<CrustPersonEnrichOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: unknownMetadata,
    }),
  });

function failed(
  errorCode: CrustPersonEnrichErrorCode,
  dispatched: boolean,
  receiptMetadata: CrustPersonEnrichMetadata,
): CrustPersonEnrichOutcome {
  return Object.freeze({
    outcome: "failed" as const,
    errorCode,
    dispatched,
    metadata: receiptMetadata,
  });
}

/**
 * Fixed-origin Person Enrich for one LinkedIn URL. Durable admission and the
 * paid-call fence belong to the worker; this adapter never retries or batches.
 */
export function createCrustPersonEnrich(
  options: CrustPersonEnrichOptions,
): CrustPersonEnrichPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableCrustPersonEnrich;
  const now = options.now ?? Date.now;
  const port: CrustPersonEnrichPort = {
    provider: "crust",
    async enrich(
      input: unknown,
      context: CrustPersonEnrichCallContext,
    ): Promise<CrustPersonEnrichOutcome> {
      const request = parseCrustPersonEnrichRequest(input);
      if (!request.ok) return failed(request.errorCode, false, unknownMetadata);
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
        return failed("provider_timeout", false, unknownMetadata);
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
          options.fetchApi(crustPersonEnrichUrl, {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              Accept: "application/json",
              "x-api-version": crustPersonEnrichApiVersion,
            },
            body: JSON.stringify(request.value.body),
            signal: controller.signal,
          }),
          timeout,
        ]);
        receiptMetadata = readCrustReceiptMetadata(
          response.headers,
          response.status,
          jitterMs,
        );
        const contentType = response.headers.get("content-type");
        let body: unknown = undefined;
        if (response.ok || response.status === 403) {
          if (
            response.ok &&
            (contentType === null ||
              !/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/iu.test(
                contentType,
              ))
          ) {
            void response.body?.cancel().catch(() => undefined);
            return failed("provider_response_malformed", true, receiptMetadata);
          }
          try {
            body = await Promise.race([
              readJson(
                response,
                controller.signal,
                responseByteLimit,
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
        if (httpFailure) return failed(httpFailure, true, receiptMetadata);
        const parsed = parseCrustPersonEnrichResponse(
          body,
          request.value.profileUrl,
        );
        if (!parsed.ok) return failed(parsed.errorCode, true, receiptMetadata);
        const responseChecksum = await crustResponseChecksum({
          matchStatus: parsed.value.matchStatus,
          personData: parsed.value.personData,
        });
        const value: CrustPersonEnrichReceipt =
          parsed.value.matchStatus === "matched"
            ? Object.freeze({
                matchStatus: "matched" as const,
                personData: parsed.value.personData,
                responseBytes: Math.max(1, responseBytes),
                responseChecksum,
              })
            : Object.freeze({
                matchStatus: parsed.value.matchStatus,
                personData: null,
                responseBytes: Math.max(1, responseBytes),
                responseChecksum,
              });
        return Object.freeze({
          outcome: "accepted" as const,
          dispatched: true as const,
          metadata: receiptMetadata,
          value,
        });
      } catch (error) {
        if (error instanceof BodySizeLimitError)
          return failed("provider_response_oversized", true, receiptMetadata);
        if (error instanceof MalformedBodyError)
          return failed("provider_response_malformed", true, receiptMetadata);
        return Object.freeze({
          outcome: "ambiguous" as const,
          errorCode:
            controller.signal.aborted || error instanceof DeadlineError
              ? ("provider_timeout" as const)
              : ("provider_unavailable" as const),
          dispatched: true as const,
          metadata: receiptMetadata,
        });
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    },
  };
  return Object.freeze(port);
}
