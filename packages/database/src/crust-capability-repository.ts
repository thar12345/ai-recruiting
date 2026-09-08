import {
  parseCrustCapabilitySummary,
  parseLatchEnrichmentDiscoveryBilling,
  parseLatchEnrichmentDiscoveryBillingResult,
  parseReserveEnrichmentDiscoveryProbe,
  parseReserveEnrichmentDiscoveryProbeResult,
  parseSettleCrustCapabilityProbe,
  parseSettleEnrichmentDiscoveryProbeResult,
  type CrustCapabilityDiscoveryProbePort,
  type CrustCapabilityReadPort,
  type OutreachActor,
} from "@provena/application";

import {
  enrichmentInput,
  enrichmentResult,
  type EnrichmentQueryExecutor,
} from "./enrichment-repository-values.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function parseActor(value: unknown): OutreachActor | null {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    !("actorMemberId" in value) ||
    !("actorAuthUserId" in value) ||
    typeof value.actorMemberId !== "string" ||
    !uuid.test(value.actorMemberId) ||
    typeof value.actorAuthUserId !== "string" ||
    !uuid.test(value.actorAuthUserId)
  )
    return null;
  return {
    actorMemberId: value.actorMemberId,
    actorAuthUserId: value.actorAuthUserId,
  };
}

export type CrustCapabilityRepository = CrustCapabilityDiscoveryProbePort &
  CrustCapabilityReadPort;

/** Shared Crust discovery settlement plus the active-Member capability read. */
export function createCrustCapabilityRepository(
  execute: EnrichmentQueryExecutor,
  now: () => Date = () => new Date(),
): CrustCapabilityRepository {
  return Object.freeze({
    async reserveCrustCapabilityProbe(input) {
      const command = enrichmentInput(
        parseReserveEnrichmentDiscoveryProbe,
        input,
      );
      return enrichmentResult(
        () => execute`select private.reserve_crust_capability_probe(
          ${command.probeToken}::uuid, ${command.correlationId}::uuid, ${command.requestedAt}::text) as result`,
        (value) =>
          parseReserveEnrichmentDiscoveryProbeResult(value, command, now()),
      );
    },
    async settleCrustCapabilityProbe(input) {
      const command = enrichmentInput(parseSettleCrustCapabilityProbe, input);
      return enrichmentResult(
        () => execute`select private.record_crust_capability_probe(
          ${command.connectionId}::uuid, ${command.probeToken}::uuid,
          ${command.correlationId}::uuid, ${JSON.stringify(command.observation)}::jsonb) as result`,
        parseSettleEnrichmentDiscoveryProbeResult,
      );
    },
    async latchEnrichmentDiscoveryBilling(input) {
      const command = enrichmentInput(
        parseLatchEnrichmentDiscoveryBilling,
        input,
      );
      return enrichmentResult(
        () => execute`select private.latch_enrichment_discovery_billing(
          ${command.connectionId}::uuid, ${command.correlationId}::uuid,
          ${command.discoveryStage}::text, ${command.creditsUsed}::numeric) as result`,
        parseLatchEnrichmentDiscoveryBillingResult,
      );
    },
    async loadCrustCapabilitySummary(input) {
      const actor = enrichmentInput(parseActor, input);
      const result = await enrichmentResult(
        () => execute`select private.load_crust_capability_summary(
          ${actor.actorMemberId}::uuid, ${actor.actorAuthUserId}::uuid) as result`,
        (value) => ({
          summary: value === null ? null : parseCrustCapabilitySummary(value),
        }),
      );
      return result.summary;
    },
  } satisfies CrustCapabilityRepository);
}
