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
        // The shared Search transport already reports only an enforced
        // cooldown: a spent, unreported or refused (429) rate window.
        retryAfterMs: result.metadata.retryAfterMs,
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
