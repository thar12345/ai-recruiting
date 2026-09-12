import "server-only";

import { sourcingRunPolicyV1 } from "@provena/contracts";
import {
  unavailableProfessionalSearch,
  type ProfessionalSearchCallContext,
  type ProfessionalSearchMetadata,
  type ProfessionalSearchOutcome,
  type ProfessionalSearchPort,
} from "@provena/application";
import { canonicalStrategyJson } from "@provena/domain";

import {
  crustProfessionalSearchApiVersion,
  crustProfessionalSearchHttpFailure,
  crustProfessionalSearchUrl,
  parseCrustProfessionalSearchRequest,
  parseCrustProfessionalSearchResponse,
  type ProfessionalSearchContractResult,
} from "./professional-search-contract.ts";
import {
  BodySizeLimitError,
  DeadlineError,
  MalformedBodyError,
  readJson,
} from "./http.ts";
import { readCrustMetadata } from "./metadata.ts";
import { crustSearchFieldPath } from "./search-field-aliases.ts";

export type CrustProfessionalSearchOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
  /** Exact-`1` `A5_RANKED_ROUTE_ENABLED` selects ranked Search; default off. */
  rankedRoutesEnabled?: boolean;
}>;

const unknownMetadata: ProfessionalSearchMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

function metadata(
  headers: Headers,
  jitterMs: number,
): ProfessionalSearchMetadata {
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

function timeoutPromise(
  controller: AbortController,
  timeoutMs: number,
): Readonly<{
  promise: Promise<never>;
  cancel: () => void;
}> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    promise: new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new DeadlineError());
      }, timeoutMs);
    }),
    cancel: () => clearTimeout(timer),
  };
}

/**
 * Fixed-origin Crust Professional Search. The port exposes no URL, method,
 * projection, cursor, retry, contact-enrichment or profile-enrichment control.
 */
export function createCrustProfessionalSearch(
  options: CrustProfessionalSearchOptions,
): ProfessionalSearchPort {
  if (!options.apiKey?.trim()) return unavailableProfessionalSearch;
  const rankedRoutesEnabled = options.rankedRoutesEnabled === true;
  return createCrustBoundedSearch(options, (input) =>
    parseCrustProfessionalSearchRequest(input, { rankedRoutesEnabled }),
  );
}

/** Package-internal transport shared by two independently closed request parsers. */
export function createCrustBoundedSearch(
  options: CrustProfessionalSearchOptions,
  parseRequest: (
    input: unknown,
  ) => ProfessionalSearchContractResult<
    Readonly<{ fields: readonly string[]; limit: number }>
  >,
): Readonly<{
  provider: "crust";
  search: (
    input: unknown,
    context: ProfessionalSearchCallContext,
  ) => Promise<ProfessionalSearchOutcome>;
}> {
  if (!options.apiKey?.trim())
    return {
      provider: "crust",
      search: async () => ({
        outcome: "failed",
        errorCode: "provider_not_configured",
        dispatched: false,
        metadata: unknownMetadata,
      }),
    };
  const apiKey = options.apiKey.trim();
  const now = options.now ?? Date.now;
  return Object.freeze({
    provider: "crust",
    search: async (
      rawRequest: unknown,
      context: ProfessionalSearchCallContext,
    ): Promise<ProfessionalSearchOutcome> => {
      const request = parseRequest(rawRequest);
      if (!request.ok)
        return {
          outcome: "failed",
          errorCode: request.errorCode,
          dispatched: false,
          metadata: unknownMetadata,
        };
      const startedAt = now();
      const suppliedDeadline =
        context.deadline instanceof Date
          ? context.deadline.valueOf()
          : Number.NaN;
      const expiresAt = Math.min(startedAt + 30_000, suppliedDeadline);
      const duration = expiresAt - startedAt;
      if (
        !Number.isFinite(startedAt) ||
        !Number.isFinite(suppliedDeadline) ||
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
      const timeout = timeoutPromise(controller, duration);
      let receiptMetadata = unknownMetadata;
      let responseBytes = 0;
      try {
        const response = await Promise.race([
          options.fetchApi(crustProfessionalSearchUrl, {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              Accept: "application/json",
              "x-api-version": crustProfessionalSearchApiVersion,
            },
            body: JSON.stringify({
              ...request.value,
              fields: request.value.fields.map(crustSearchFieldPath),
            }),
            signal: controller.signal,
          }),
          timeout.promise,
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
                sourcingRunPolicyV1.retrieval.responseBytesMaximum,
                (bytes) => {
                  responseBytes = bytes;
                },
              ),
              timeout.promise,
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
        const parsed = parseCrustProfessionalSearchResponse(
          body,
          request.value.limit,
        );
        if (!parsed.ok)
          return {
            outcome: "failed",
            errorCode: parsed.errorCode,
            dispatched: true,
            metadata: receiptMetadata,
          };
        const value = Object.freeze({
          ...parsed.value,
          responseBytes,
          responseChecksum: await sha256(parsed.value),
        });
        return {
          outcome: "accepted",
          value,
          metadata: receiptMetadata,
          dispatched: true,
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
        timeout.cancel();
        controller.abort();
      }
    },
  });
}
