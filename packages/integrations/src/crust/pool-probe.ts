import "server-only";

import {
  unavailableStrategyPoolProbe,
  type StrategyPoolProbePort,
} from "@provena/application";
import {
  strategyPoolProbeWireRequestSchema,
  type StrategyPoolProbeObservation,
  type StrategyPoolProbeWireRequest,
} from "@provena/contracts";

import {
  createCrustBoundedSearch,
  type CrustProfessionalSearchOptions,
} from "./professional-search.ts";

const requestIdPattern = /^[A-Za-z0-9._:-]{1,200}$/u;

/** Separate closed shape: one identity field, one row, no exclusions or cursor. */
export function parseCrustPoolProbeRequest(input: unknown) {
  const parsed = strategyPoolProbeWireRequestSchema.safeParse(input);
  return parsed.success
    ? { ok: true as const, value: parsed.data }
    : { ok: false as const, errorCode: "provider_invalid_request" as const };
}

/**
 * The account reports `x-ratelimit-reset` on every Search, not only when it
 * wants a pause: a PRO-184 canary answered three back-to-back probes with 29,
 * 28 and 27 of 30 requests left and a 60-second reset. Settlement holds the
 * shared Search permit for any reported cooldown, so the reset is one only
 * once the window is spent, unknown or refused.
 */
function enforcedCooldownMs(
  metadata: Readonly<{
    rateRemaining: number | null;
    retryAfterMs: number | null;
  }>,
  rateLimited: boolean,
): number | null {
  return rateLimited ||
    metadata.rateRemaining === null ||
    metadata.rateRemaining === 0
    ? metadata.retryAfterMs
    : null;
}

/**
 * Fixed-origin pool-size probe. The returned profile row is discarded before
 * it leaves this adapter; only `total_count` and usage evidence cross.
 */
export function createCrustStrategyPoolProbe(
  options: CrustProfessionalSearchOptions,
): StrategyPoolProbePort {
  if (!options.apiKey?.trim()) return unavailableStrategyPoolProbe;
  const transport = createCrustBoundedSearch(
    options,
    parseCrustPoolProbeRequest,
  );
  const now = options.now ?? Date.now;
  return Object.freeze({
    async probe(
      request: StrategyPoolProbeWireRequest,
    ): Promise<StrategyPoolProbeObservation> {
      const result = await transport.search(request, {
        correlationId: "strategy-pool-probe",
        deadline: new Date(now() + 30_000),
      });
      if (!result.dispatched)
        return Object.freeze({
          providerDispatched: false,
          providerOutcome: "failed",
          totalCount: null,
          creditsUsedMilli: null,
          usageOutcome: "not_dispatched",
          providerRequestId: null,
          providerErrorCode: result.errorCode,
          retryAfterMs: null,
        });
      const usage = Object.freeze({
        providerDispatched: true,
        creditsUsedMilli: result.metadata.creditsUsedMilli,
        usageOutcome:
          result.metadata.creditsUsedMilli === null
            ? ("unknown" as const)
            : ("known" as const),
        providerRequestId:
          result.metadata.privateRequestId !== null &&
          requestIdPattern.test(result.metadata.privateRequestId)
            ? result.metadata.privateRequestId
            : null,
        retryAfterMs: enforcedCooldownMs(
          result.metadata,
          result.outcome !== "accepted" &&
            result.errorCode === "provider_rate_limited",
        ),
      });
      if (result.outcome === "accepted")
        return result.value.totalCount === null
          ? Object.freeze({
              ...usage,
              providerOutcome: "failed",
              totalCount: null,
              providerErrorCode: "provider_response_malformed",
            })
          : Object.freeze({
              ...usage,
              providerOutcome: "accepted",
              totalCount: result.value.totalCount,
              providerErrorCode: null,
            });
      return Object.freeze({
        ...usage,
        providerOutcome: result.outcome,
        totalCount: null,
        providerErrorCode: result.errorCode,
      });
    },
  });
}
