import {
  parseEnrichmentDeliveryTarget,
  parseEnrichmentPublicationIntent,
  type EnrichmentDeliveryTarget,
  type EnrichmentPublicationIntent,
} from "./enrichment-recovery.ts";
import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentUuid,
} from "./enrichment-values.ts";

export type LoadEnrichmentIntentQuery = Readonly<{
  batchId: string;
  requestOutboxId: string;
}>;

export function parseLoadEnrichmentIntentQuery(
  input: unknown,
): LoadEnrichmentIntentQuery | null {
  return enrichmentRecord(input, ["batchId", "requestOutboxId"]) &&
    enrichmentUuid(input.batchId) &&
    enrichmentUuid(input.requestOutboxId)
    ? { batchId: input.batchId, requestOutboxId: input.requestOutboxId }
    : null;
}

export type LoadEnrichmentIntentResult =
  | Readonly<{ outcome: "available"; intent: EnrichmentPublicationIntent }>
  | Readonly<{ outcome: "not_found" | "stale_generation" | "unavailable" }>;

export function parseLoadEnrichmentIntentResult(
  input: unknown,
): LoadEnrichmentIntentResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "not_found",
      "stale_generation",
      "unavailable",
    ])
  )
    return { outcome: input.outcome };
  if (
    !enrichmentRecord(input, ["outcome", "intent"]) ||
    input.outcome !== "available"
  )
    return null;
  const intent = parseEnrichmentPublicationIntent(input.intent);
  return intent ? { outcome: "available", intent } : null;
}

export type ListEnrichmentWorkQuery = Readonly<{
  batchId: string;
  requestOutboxId: string;
  generation: number;
  afterWorkItemId: string | null;
  limit: number;
}>;

export function parseListEnrichmentWorkQuery(
  input: unknown,
): ListEnrichmentWorkQuery | null {
  return enrichmentRecord(input, [
    "batchId",
    "requestOutboxId",
    "generation",
    "afterWorkItemId",
    "limit",
  ]) &&
    enrichmentUuid(input.batchId) &&
    enrichmentUuid(input.requestOutboxId) &&
    enrichmentNatural(input.generation) &&
    enrichmentNatural(input.limit) &&
    input.limit >= 1 &&
    input.limit <= 100 &&
    (input.afterWorkItemId === null || enrichmentUuid(input.afterWorkItemId))
    ? {
        batchId: input.batchId,
        requestOutboxId: input.requestOutboxId,
        generation: input.generation,
        afterWorkItemId: input.afterWorkItemId,
        limit: input.limit,
      }
    : null;
}

export type ListEnrichmentWorkResult =
  | Readonly<{
      outcome: "available";
      batchId: string;
      requestOutboxId: string;
      generation: number;
      items: readonly Extract<EnrichmentDeliveryTarget, { kind: "child" }>[];
      nextWorkItemId: string | null;
    }>
  | Readonly<{ outcome: "not_found" | "stale_generation" | "unavailable" }>;

export function parseListEnrichmentWorkResult(
  input: unknown,
): ListEnrichmentWorkResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "not_found",
      "stale_generation",
      "unavailable",
    ])
  )
    return { outcome: input.outcome };
  if (
    !enrichmentRecord(input, [
      "outcome",
      "batchId",
      "requestOutboxId",
      "generation",
      "items",
      "nextWorkItemId",
    ]) ||
    input.outcome !== "available" ||
    !enrichmentUuid(input.batchId) ||
    !enrichmentUuid(input.requestOutboxId) ||
    !enrichmentNatural(input.generation) ||
    !Array.isArray(input.items) ||
    input.items.length > 100 ||
    !(input.nextWorkItemId === null || enrichmentUuid(input.nextWorkItemId))
  )
    return null;
  const items: Extract<EnrichmentDeliveryTarget, { kind: "child" }>[] = [];
  const members = new Set<string>();
  let previous: string | null = null;
  for (const value of input.items) {
    const item = parseEnrichmentDeliveryTarget(value);
    if (
      !item ||
      item.kind !== "child" ||
      item.generation !== input.generation ||
      item.requestOutboxId !== input.requestOutboxId ||
      members.has(item.membershipId) ||
      (previous !== null && item.workItemId <= previous)
    )
      return null;
    previous = item.workItemId;
    members.add(item.membershipId);
    items.push(item);
  }
  if (
    input.nextWorkItemId !== null &&
    (items.length === 0 || input.nextWorkItemId !== previous)
  )
    return null;
  return {
    outcome: "available",
    batchId: input.batchId,
    requestOutboxId: input.requestOutboxId,
    generation: input.generation,
    items,
    nextWorkItemId: input.nextWorkItemId,
  };
}

/** Worker-only reads. The generation is loaded from committed intent, never the event. */
export interface EnrichmentIntentReadPort {
  /** Prove the exact M2/current Retry outbox association; absence never creates intent or work. */
  loadEnrichmentIntent(
    query: LoadEnrichmentIntentQuery,
  ): Promise<LoadEnrichmentIntentResult>;
  /**
   * Keyset enumeration of the exact registered generation/subset, including resolved
   * work, with no profile/contact fields. UUID order bounds transport only; SQL
   * admission still enforces publication order. Reservation/claim recheck current
   * state, so this read grants no dispatch permission. Generation changes refuse
   * the next page rather than blending two subsets.
   */
  listEnrichmentWork(
    query: ListEnrichmentWorkQuery,
  ): Promise<ListEnrichmentWorkResult>;
}
