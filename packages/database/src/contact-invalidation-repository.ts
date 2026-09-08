import {
  parseContactInvalidationResult,
  parseInvalidateContactMethodForBounceCommand,
  type ContactInvalidationStore,
} from "@provena/application";

import {
  enrichmentInput,
  enrichmentResult,
  type EnrichmentQueryExecutor,
} from "./enrichment-repository-values.ts";

/** Worker-only protected command; an uncertain response never causes an adapter retry. */
export function createContactInvalidationRepository(
  execute: EnrichmentQueryExecutor,
): ContactInvalidationStore {
  return Object.freeze({
    async invalidateContactMethodForBounce(input) {
      const command = enrichmentInput(
        parseInvalidateContactMethodForBounceCommand,
        input,
      );
      return enrichmentResult(
        () => execute`select private.invalidate_contact_method_for_bounce(
          ${command.contactMethodId}::uuid, ${command.campaignMembershipId}::uuid,
          ${command.observedAt}::timestamptz, ${command.deliveryEventId}::uuid,
          ${command.correlationId}::uuid) as result`,
        parseContactInvalidationResult,
        (result) =>
          !("applicationId" in result) ||
          (result.contactMethodId === command.contactMethodId &&
            result.campaignMembershipId === command.campaignMembershipId &&
            result.deliveryEventId === command.deliveryEventId &&
            result.observedAt === command.observedAt),
      );
    },
  } satisfies ContactInvalidationStore);
}
