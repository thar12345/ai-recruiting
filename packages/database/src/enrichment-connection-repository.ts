import {
  parseEnrichmentConnectionSummary,
  parseLatchEnrichmentDiscoveryBilling,
  parseLatchEnrichmentDiscoveryBillingResult,
  parseReserveEnrichmentDiscoveryProbe,
  parseReserveEnrichmentDiscoveryProbeResult,
  parseSettleEnrichmentDiscoveryProbe,
  parseSettleEnrichmentDiscoveryProbeResult,
  type EnrichmentConnectionReadPort,
  type EnrichmentDiscoveryProbePort,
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

/** Worker-only methods; no query retry can repeat an uncertain admission. */
export function createEnrichmentDiscoveryProbeRepository(
  execute: EnrichmentQueryExecutor,
  now: () => Date = () => new Date(),
): EnrichmentDiscoveryProbePort {
  return Object.freeze({
    async reserveEnrichmentDiscoveryProbe(input) {
      const command = enrichmentInput(
        parseReserveEnrichmentDiscoveryProbe,
        input,
      );
      return enrichmentResult(
        () => execute`select private.reserve_enrichment_discovery_probe(
          ${command.probeToken}::uuid, ${command.correlationId}::uuid, ${command.requestedAt}::text) as result`,
        (value) =>
          parseReserveEnrichmentDiscoveryProbeResult(value, command, now()),
      );
    },
    async settleEnrichmentDiscoveryProbe(input) {
      const command = enrichmentInput(
        parseSettleEnrichmentDiscoveryProbe,
        input,
      );
      return enrichmentResult(
        () => execute`select private.record_provider_connection_probe(
          ${"crust"}::text, ${command.connectionId}::uuid, ${command.probeToken}::uuid,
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
  } satisfies EnrichmentDiscoveryProbePort);
}

/** One active-pair protected read; malformed optional facets remain independent. */
export function createEnrichmentConnectionRepository(
  execute: EnrichmentQueryExecutor,
): EnrichmentConnectionReadPort {
  return Object.freeze({
    async loadEnrichmentConnectionSummary(input) {
      const actor = enrichmentInput(parseActor, input);
      const result = await enrichmentResult(
        () => execute`select private.load_enrichment_connection_summary(
          ${actor.actorMemberId}::uuid, ${actor.actorAuthUserId}::uuid) as result`,
        (value) => ({
          summary:
            value === null ? null : parseEnrichmentConnectionSummary(value),
        }),
      );
      return result.summary;
    },
  } satisfies EnrichmentConnectionReadPort);
}
