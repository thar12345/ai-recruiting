import { z } from "zod";

export const sourcingResultEvaluateRequestedEventName =
  "provena/sourcing-result.evaluate.requested.v1" as const;

/**
 * Inngest-only delivery of already persisted evaluation work. This event is
 * deliberately absent from the outbox registry: parsing it does not create
 * business intent or authorize a provider call. PostgreSQL must prove the
 * exact Run, Role, work generation and delivery ordinal before admission.
 */
export const sourcingResultEvaluateRequestedSchema = z
  .object({
    schemaVersion: z.literal(1),
    sourcingRunId: z.uuid(),
    workItemId: z.uuid(),
    roleId: z.uuid(),
    generation: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    deliveryOrdinal: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    correlationId: z.uuid(),
  })
  .strict();

export type SourcingResultEvaluateRequested = z.infer<
  typeof sourcingResultEvaluateRequestedSchema
>;
