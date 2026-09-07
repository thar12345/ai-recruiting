import "server-only";

import {
  unavailableContactEnrichment,
  type ContactEnrichmentErrorCode,
  type ContactEnrichmentMetadata,
  type ContactEnrichmentOutcome,
  type ContactEnrichmentPort,
} from "@provena/application";
import {
  crustContactResponseByteLimit,
  prepareCrustContactEnrichmentRequest,
  interpretCrustContactEnrichmentResponse,
  readContactEnrichmentMetadata,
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

class MalformedBodyError extends Error {}
class DeadlineError extends Error {}

async function readJson(
  response: Response,
  signal: AbortSignal,
): Promise<unknown> {
  if (!response.body) throw new MalformedBodyError();
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new DeadlineError();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > crustContactResponseByteLimit) {
        void reader.cancel().catch(() => undefined);
        throw new MalformedBodyError();
      }
      try {
        body += decoder.decode(value, { stream: true });
      } catch {
        throw new MalformedBodyError();
      }
    }
    try {
      return JSON.parse(body + decoder.decode());
    } catch {
      throw new MalformedBodyError();
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

/**
 * Exactly one bounded paid dispatch; no SDK, automatic retry, or production wiring.
 * Contract source: https://docs.crustdata.com/person-docs/contact/enrich (2026-09-06).
 * Timeout/reset after dispatch is ambiguous even if fetch rejects before headers.
 */
export function createCrustContactEnrichment(
  options: CrustContactEnrichmentOptions,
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
        metadata = readContactEnrichmentMetadata(response.headers, jitterMs);
        let body: unknown;
        if (response.status === 403) {
          // This HTTP refusal remains authoritative if its optional error body is unusable.
          try {
            body = await Promise.race([
              readJson(response, controller.signal),
              timeout,
            ]);
          } catch {
            body = undefined;
          }
        } else if (response.ok) {
          body = await Promise.race([
            readJson(response, controller.signal),
            timeout,
          ]);
        } else {
          void response.body?.cancel().catch(() => undefined);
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
