import "server-only";

import {
  unavailableContactEnrichment,
  type ContactEnrichmentCallContext,
  type ContactEnrichmentRequest,
  type ContactEnrichmentErrorCode,
  type ContactEnrichmentMetadata,
  type ContactEnrichmentOutcome,
  type ContactEnrichmentPort,
} from "@provena/application";
import {
  crustContactResponseByteLimit,
  prepareCrustContactEnrichmentRequest,
  interpretCrustContactEnrichmentResponse,
  readEnforcedContactEnrichmentMetadata,
} from "./contract.ts";

export type CrustContactEnrichmentTelemetry = Readonly<{
  outcome: ContactEnrichmentOutcome["outcome"];
  errorCode: ContactEnrichmentErrorCode | null;
  dispatched: boolean;
  httpStatus: number | null;
  durationMs: number;
  personalCount: number;
  discardedBusinessCount: number;
  unrecognizedStatusCount: number;
  metadata: ContactEnrichmentMetadata;
}>;

export type CrustContactEnrichmentOptions = Readonly<{
  /** Injected by a future composition root; this module never reads environment. */
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
  telemetry?: (event: CrustContactEnrichmentTelemetry) => void;
}>;

import { readJson, MalformedBodyError, DeadlineError } from "./http.ts";
import {
  summarizeCrustProbeResponse,
  type CrustProbeShape,
  type CrustContactProbeResult,
} from "./probe-contract.ts";

/**
 * Exactly one bounded paid dispatch; no SDK, automatic retry, or production wiring.
 * Contract source: https://docs.crustdata.com/person-docs/contact/enrich (2026-09-06).
 * Timeout/reset after dispatch is ambiguous even if fetch rejects before headers.
 */
function createCrustContactTransport(
  options: CrustContactEnrichmentOptions,
  observe?: (
    input: Readonly<{ body: unknown; profileUrl: string; headers: Headers }>,
  ) => void,
): ContactEnrichmentPort {
  if (!options.apiKey?.trim()) return unavailableContactEnrichment;
  const apiKey = options.apiKey;
  const now = options.now ?? Date.now;
  return {
    provider: "crust",
    enrich: async (request, context) => {
      const startedAt = now();
      let metadata: ContactEnrichmentMetadata = {
        creditsUsed: null,
        requestId: null,
        retryAfterMs: null,
        rateRemaining: null,
      };
      let httpStatus: number | null = null;
      let dispatched = false;
      const finish = (
        outcome: ContactEnrichmentOutcome,
      ): ContactEnrichmentOutcome => {
        const value = outcome.outcome === "accepted" ? outcome.value : null;
        try {
          options.telemetry?.({
            outcome: outcome.outcome,
            errorCode:
              outcome.outcome === "accepted" ? null : outcome.errorCode,
            dispatched: outcome.dispatched,
            httpStatus,
            durationMs: Math.max(0, now() - startedAt),
            personalCount: value?.personalObservations.length ?? 0,
            discardedBusinessCount: value?.discardedBusinessCount ?? 0,
            unrecognizedStatusCount: value?.unrecognizedStatusCount ?? 0,
            metadata: outcome.metadata,
          });
        } catch {
          // Observability failure cannot turn a completed paid request into a retry.
        }
        return outcome;
      };
      const failed = (
        errorCode: ContactEnrichmentErrorCode,
      ): ContactEnrichmentOutcome =>
        finish({ outcome: "failed", errorCode, metadata, dispatched });
      const parsedRequest = prepareCrustContactEnrichmentRequest(request);
      if (!parsedRequest) return failed("provider_invalid_request");
      const deadline =
        context.deadline instanceof Date ? context.deadline.getTime() : NaN;
      if (!Number.isFinite(deadline)) return failed("provider_invalid_request");
      const timeoutMs = Math.min(30_000, deadline - now());
      if (timeoutMs <= 0) return failed("provider_timeout");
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
        }, timeoutMs);
      });
      try {
        dispatched = true;
        const response = await Promise.race([
          options
            .fetchApi("https://api.crustdata.com/person/contact/enrich", {
              method: "POST",
              redirect: "error",
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "x-api-version": "2025-11-01",
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body: JSON.stringify({
                professional_network_profile_urls: [parsedRequest.profileUrl],
                fields: ["contact.personal_emails"],
              }),
              signal: controller.signal,
            })
            .then((response) => {
              if (controller.signal.aborted) {
                void response.body?.cancel().catch(() => undefined);
                throw new DeadlineError();
              }
              return response;
            }),
          timeout,
        ]);
        httpStatus = response.status;
        metadata = readEnforcedContactEnrichmentMetadata(
          response.headers,
          response.status,
          jitterMs,
        );
        let body: unknown;
        if (response.status === 403) {
          // This HTTP refusal remains authoritative if its optional error body is unusable.
          try {
            body = await Promise.race([
              readJson(
                response,
                controller.signal,
                crustContactResponseByteLimit,
              ),
              timeout,
            ]);
          } catch {
            body = undefined;
          }
        } else if (response.ok) {
          body = await Promise.race([
            readJson(
              response,
              controller.signal,
              crustContactResponseByteLimit,
            ),
            timeout,
          ]);
        } else {
          void response.body?.cancel().catch(() => undefined);
        }
        try {
          observe?.({
            body,
            profileUrl: parsedRequest.profileUrl,
            headers: response.headers,
          });
        } catch {
          // Proof collection must not change a settled paid outcome or authorize a retry.
        }
        return finish(
          interpretCrustContactEnrichmentResponse(
            {
              status: response.status,
              headers: response.headers,
              body,
              profileUrl: parsedRequest.profileUrl,
            },
            jitterMs,
          ),
        );
      } catch (error) {
        if (error instanceof MalformedBodyError)
          return failed("provider_response_malformed");
        return finish({
          outcome: "ambiguous",
          errorCode:
            controller.signal.aborted || error instanceof DeadlineError
              ? "provider_timeout"
              : "provider_unavailable",
          dispatched: true,
          metadata,
        });
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    },
  };
}

export {
  createCrustAccountDiscovery,
  type CrustAccountDiscoveryOptions,
} from "./account.ts";

export function createCrustContactEnrichment(
  options: CrustContactEnrichmentOptions,
): ContactEnrichmentPort {
  return createCrustContactTransport(options);
}

/** Manual proof surface: never returns original contact values or a raw response. */
export function createCrustContactProbe(
  options: Omit<CrustContactEnrichmentOptions, "telemetry">,
) {
  return Object.freeze({
    observe: async (
      request: ContactEnrichmentRequest,
      context: ContactEnrichmentCallContext,
    ): Promise<CrustContactProbeResult> => {
      const observation: {
        shape: CrustProbeShape | null;
        httpStatus: number | null;
      } = { shape: null, httpStatus: null };
      const adapter = createCrustContactTransport(
        {
          ...options,
          telemetry: (event) => {
            observation.httpStatus = event.httpStatus;
          },
        },
        (input) => {
          observation.shape = summarizeCrustProbeResponse(input);
        },
      );
      const outcome = await adapter.enrich(request, context);
      const { shape, httpStatus } = observation;
      return Object.freeze({
        outcome: outcome.outcome,
        errorCode: outcome.outcome === "accepted" ? null : outcome.errorCode,
        dispatched: outcome.dispatched,
        httpStatus,
        creditsUsed: outcome.metadata.creditsUsed,
        requestIdPresent:
          shape === null
            ? outcome.metadata.requestId === null
              ? null
              : true
            : shape.headerNames.includes("x-request-id"),
        retryAfterMs: outcome.metadata.retryAfterMs,
        rateRemaining: outcome.metadata.rateRemaining,
        shape,
      });
    },
  });
}
export type {
  CrustContactProbeResult,
  CrustProbeFixture,
  CrustProbeShape,
} from "./probe-contract.ts";
