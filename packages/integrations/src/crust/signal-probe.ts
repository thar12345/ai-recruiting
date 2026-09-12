import "server-only";

import {
  unavailableSourcingSignalProbe,
  type SourcingSignalProbeErrorCode,
  type SourcingSignalProbePort,
} from "@provena/application";
import {
  buildSourcingSignalProbeWireRequest,
  sourcingSignalProbeProviderPersonIdSchema,
  sourcingSignalProbeWireRequestSchema,
} from "@provena/contracts";

import {
  createCrustBoundedSearch,
  type CrustProfessionalSearchOptions,
} from "./professional-search.ts";

/** Separate closed shape: identity field only, accepted IDs plus one flag. */
export function parseCrustSignalProbeRequest(input: unknown) {
  const parsed = sourcingSignalProbeWireRequestSchema.safeParse(input);
  return parsed.success
    ? { ok: true as const, value: parsed.data }
    : { ok: false as const, errorCode: "provider_invalid_request" as const };
}

/**
 * Keep only the provider identity of each returned row. A row without an
 * integer identity, a repeated identity or one outside the request fails the
 * whole response closed; any other returned key is discarded unread.
 */
export function projectCrustSignalProbeProfiles(
  profiles: readonly unknown[],
  requested: readonly number[],
):
  | Readonly<{ ok: true; value: readonly number[] }>
  | Readonly<{ ok: false; errorCode: SourcingSignalProbeErrorCode }> {
  if (profiles.length > requested.length)
    return { ok: false, errorCode: "provider_response_over_cardinality" };
  const requestedSet = new Set(requested);
  const matched = new Set<number>();
  for (const profile of profiles) {
    if (
      typeof profile !== "object" ||
      profile === null ||
      Array.isArray(profile) ||
      !Object.hasOwn(profile, "crustdata_person_id")
    )
      return { ok: false, errorCode: "provider_response_malformed" };
    const id = (profile as { crustdata_person_id: unknown })
      .crustdata_person_id;
    if (
      !sourcingSignalProbeProviderPersonIdSchema.safeParse(id).success ||
      !requestedSet.has(id as number) ||
      matched.has(id as number)
    )
      return { ok: false, errorCode: "provider_response_malformed" };
    matched.add(id as number);
  }
  return {
    ok: true,
    value: Object.freeze([...matched].sort((left, right) => left - right)),
  };
}

/**
 * Fixed-origin retrieval probe. Durable admission and the paid-call fence
 * belong to the worker; this adapter never retries or pages.
 */
export function createCrustSignalProbe(
  options: CrustProfessionalSearchOptions,
): SourcingSignalProbePort {
  if (!options.apiKey?.trim()) return unavailableSourcingSignalProbe;
  const transport = createCrustBoundedSearch(
    options,
    parseCrustSignalProbeRequest,
  );
  const port: SourcingSignalProbePort = {
    provider: "crust",
    async probe(request, context) {
      let wire;
      try {
        wire = buildSourcingSignalProbeWireRequest(
          request.flag,
          request.providerPersonIds,
        );
      } catch {
        return Object.freeze({
          outcome: "failed" as const,
          errorCode: "provider_invalid_request" as const,
          dispatched: false,
          metadata: Object.freeze({
            creditsUsedMilli: null,
            privateRequestId: null,
            rateRemaining: null,
            retryAfterMs: null,
          }),
        });
      }
      const result = await transport.search(wire, context);
      if (result.outcome !== "accepted") return result;
      const projected = projectCrustSignalProbeProfiles(
        result.value.profiles,
        wire.filters.conditions[0].value,
      );
      if (!projected.ok)
        return Object.freeze({
          outcome: "failed" as const,
          errorCode: projected.errorCode,
          dispatched: true,
          metadata: result.metadata,
        });
      return Object.freeze({
        outcome: "accepted" as const,
        dispatched: true as const,
        metadata: result.metadata,
        value: Object.freeze({
          matchedProviderPersonIds: projected.value,
          responseBytes: result.value.responseBytes,
          responseChecksum: result.value.responseChecksum,
        }),
      });
    },
  };
  return Object.freeze(port);
}
