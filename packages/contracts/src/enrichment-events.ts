import { z } from "zod";

export const campaignMemberEnrichmentRequestedEventName =
  "provena/campaign-member.enrich.requested.v1" as const;

/**
 * Inngest-only delivery of already committed work. This is not business intent
 * and is deliberately absent from the outbox registry. The source outbox UUID,
 * generation and delivery ordinal must be checked against PostgreSQL; parsing
 * this envelope never grants a provider call.
 */
export const campaignMemberEnrichmentRequestedSchema = z
  .object({
    schemaVersion: z.literal(1),
    workItemId: z.uuid(),
    membershipId: z.uuid(),
    generation: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    requestOutboxId: z.uuid(),
    deliveryOrdinal: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    correlationId: z.uuid(),
  })
  .strict();

export type CampaignMemberEnrichmentRequested = z.infer<
  typeof campaignMemberEnrichmentRequestedSchema
>;
