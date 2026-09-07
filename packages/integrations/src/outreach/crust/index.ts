import "server-only";

import {
  unavailableContactEnrichment,
  type ContactEnrichmentErrorCode,
  type ContactEnrichmentMetadata,
  type ContactEnrichmentOutcome,
  type ContactEnrichmentPort,
} from "@provena/application";
import { z } from "zod";
import { readContactEnrichmentMetadata } from "./metadata.ts";
import {
  contactEnrichmentRequestSchema,
  emptyContactEnrichmentValue,
  parseContactEnrichmentResponse,
} from "./response.ts";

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

const MAX_BODY_BYTES = 262_144;
const insufficientCreditsSchema = z.object({
  error: z.object({ type: z.literal("insufficient_credits") }),
});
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
      if (bytes > MAX_BODY_BYTES) {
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

function httpFailure(status: number): ContactEnrichmentErrorCode {
  switch (status) {
    case 400:
      return "provider_invalid_request";
    case 401:
      return "provider_authentication_failed";
    case 402:
      return "provider_credits_exhausted";
    case 403:
      return "provider_not_entitled";
    case 429:
      return "provider_rate_limited";
    default:
      return status >= 500
        ? "provider_unavailable"
        : "provider_response_malformed";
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
      const parsedRequest = contactEnrichmentRequestSchema.safeParse(request);
      if (!parsedRequest.success) return failed("provider_invalid_request");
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
                professional_network_profile_urls: [
                  parsedRequest.data.profileUrl,
                ],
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
        if (response.status === 404) {
          void response.body?.cancel().catch(() => undefined);
          return finish({
            outcome: "accepted",
            value: emptyContactEnrichmentValue,
            metadata,
            dispatched: true,
          });
        }
        if (!response.ok) {
          let errorCode = httpFailure(response.status);
          if (response.status === 403) {
            // Documented type overrides older guides conflating entitlement and credit failures.
            try {
              const body = await Promise.race([
                readJson(response, controller.signal),
                timeout,
              ]);
              if (insufficientCreditsSchema.safeParse(body).success)
                errorCode = "provider_credits_exhausted";
            } catch {
              // The HTTP refusal remains authoritative even when its optional body is unusable.
            }
          } else {
            void response.body?.cancel().catch(() => undefined);
          }
          return failed(errorCode);
        }
        const body = await Promise.race([
          readJson(response, controller.signal),
          timeout,
        ]);
        const value = parseContactEnrichmentResponse(
          body,
          parsedRequest.data.profileUrl,
        );
        if (!value) return failed("provider_response_malformed");
        return finish({
          outcome: "accepted",
          value,
          metadata,
          dispatched: true,
        });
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
