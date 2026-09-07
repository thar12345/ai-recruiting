import {
  parseAcknowledgeEnrichmentDeliveryResult,
  parseEnrichmentDeliveryCommand,
  parseListEnrichmentWorkQuery,
  parseListEnrichmentWorkResult,
  parseLoadEnrichmentIntentQuery,
  parseLoadEnrichmentIntentResult,
  parseRecoverEnrichmentWorkCommand,
  parseRecoverEnrichmentWorkResult,
  parseReserveEnrichmentDeliveryResult,
  type EnrichmentDeliveryTarget,
  type EnrichmentIntentReadPort,
  type EnrichmentRecoveryPort,
} from "@provena/application";
import {
  enrichmentInput,
  enrichmentResult,
  type EnrichmentQueryExecutor,
} from "./enrichment-repository-values.ts";

function sameTarget(
  left: EnrichmentDeliveryTarget,
  right: EnrichmentDeliveryTarget,
): boolean {
  if (
    left.generation !== right.generation ||
    left.requestOutboxId !== right.requestOutboxId
  )
    return false;
  if (left.kind === "parent" && right.kind === "parent")
    return left.batchId === right.batchId;
  return (
    left.kind === "child" &&
    right.kind === "child" &&
    left.workItemId === right.workItemId &&
    left.membershipId === right.membershipId
  );
}

export function createEnrichmentRecoveryRepository(
  execute: EnrichmentQueryExecutor,
): EnrichmentRecoveryPort & EnrichmentIntentReadPort {
  return Object.freeze({
    async loadEnrichmentIntent(input) {
      const query = enrichmentInput(parseLoadEnrichmentIntentQuery, input);
      return enrichmentResult(
        () => execute`select private.load_enrichment_intent(
          ${query.batchId}::uuid, ${query.requestOutboxId}::uuid) as result`,
        parseLoadEnrichmentIntentResult,
        (result) =>
          result.outcome !== "available" ||
          (result.intent.batchId === query.batchId &&
            result.intent.requestOutboxId === query.requestOutboxId),
      );
    },
    async listEnrichmentWork(input) {
      const query = enrichmentInput(parseListEnrichmentWorkQuery, input);
      return enrichmentResult(
        () => execute`select private.list_enrichment_work(
          ${query.batchId}::uuid, ${query.requestOutboxId}::uuid, ${query.generation}::bigint,
          ${query.afterWorkItemId}::uuid, ${query.limit}::integer) as result`,
        parseListEnrichmentWorkResult,
        (result) =>
          result.outcome !== "available" ||
          (result.batchId === query.batchId &&
            result.requestOutboxId === query.requestOutboxId &&
            result.generation === query.generation &&
            result.items.length <= query.limit &&
            result.items.every(
              (item) =>
                query.afterWorkItemId === null ||
                item.workItemId > query.afterWorkItemId,
            ) &&
            (result.nextWorkItemId === null ||
              result.items.length === query.limit)),
      );
    },
    async recoverEnrichmentWork(input) {
      const command = enrichmentInput(parseRecoverEnrichmentWorkCommand, input);
      return enrichmentResult(
        () => execute`select private.recover_enrichment_work(
          ${command.batchLimit}::integer, ${command.workItemLimit}::integer,
          ${command.correlationId}::uuid) as result`,
        parseRecoverEnrichmentWorkResult,
        (result) =>
          result.batchesExamined <= command.batchLimit &&
          result.workItemsExamined <= command.workItemLimit,
      );
    },
    async reserveEnrichmentDelivery(input) {
      const command = enrichmentInput(parseEnrichmentDeliveryCommand, input);
      return enrichmentResult(
        () => execute`select private.reserve_enrichment_delivery(
          ${JSON.stringify(command.target)}::jsonb, ${command.expectedDeliveryOrdinal}::bigint,
          ${command.correlationId}::uuid) as result`,
        parseReserveEnrichmentDeliveryResult,
        (result) =>
          result.outcome !== "reserved" ||
          (sameTarget(result.reservation.target, command.target) &&
            result.reservation.deliveryOrdinal ===
              command.expectedDeliveryOrdinal),
      );
    },
    async acknowledgeEnrichmentDelivery(input) {
      const command = enrichmentInput(parseEnrichmentDeliveryCommand, input);
      return enrichmentResult(
        () => execute`select private.acknowledge_enrichment_delivery(
          ${JSON.stringify(command.target)}::jsonb, ${command.expectedDeliveryOrdinal}::bigint,
          ${command.correlationId}::uuid) as result`,
        parseAcknowledgeEnrichmentDeliveryResult,
      );
    },
  } satisfies EnrichmentRecoveryPort & EnrichmentIntentReadPort);
}
