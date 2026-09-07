import {
  publicationEnrichmentRequestedEnvelopeSchema,
  type PublicationEnrichmentRequestedEnvelope,
} from "@provena/contracts";
import {
  enrichmentNatural,
  enrichmentRecord,
  enrichmentUuid,
} from "./enrichment-values.ts";

export type EnrichmentPublicationIntent = Readonly<{
  batchId: string;
  generation: number;
  requestOutboxId: string;
  eventType: "provena/publication.enrich.requested.v1";
  aggregateType: "campaign_publication_batch";
  aggregateId: string;
  idempotencyKey: string;
  /** Null for initial M2 intent; the exact stored Member Retry key thereafter. */
  retryIdempotencyKey: string | null;
  envelope: PublicationEnrichmentRequestedEnvelope;
}>;

/**
 * Check a loaded intent's shape/associations only. A fabricated object passing
 * this parser is not committed publication evidence; the database must prove the
 * immutable outbox row, batch Company/Role and exact current generation under
 * locks. A request/envelope never supplies its own enrichment generation.
 */
export function parseEnrichmentPublicationIntent(
  input: unknown,
): EnrichmentPublicationIntent | null {
  if (
    !enrichmentRecord(input, [
      "batchId",
      "generation",
      "requestOutboxId",
      "eventType",
      "aggregateType",
      "aggregateId",
      "idempotencyKey",
      "retryIdempotencyKey",
      "envelope",
    ]) ||
    !enrichmentUuid(input.batchId) ||
    !enrichmentNatural(input.generation) ||
    !enrichmentUuid(input.requestOutboxId) ||
    input.eventType !== "provena/publication.enrich.requested.v1" ||
    input.aggregateType !== "campaign_publication_batch" ||
    input.aggregateId !== input.batchId ||
    typeof input.idempotencyKey !== "string" ||
    !(
      input.retryIdempotencyKey === null ||
      (typeof input.retryIdempotencyKey === "string" &&
        /^[A-Za-z0-9._:-]{1,200}$/.test(input.retryIdempotencyKey))
    )
  )
    return null;
  const envelope = publicationEnrichmentRequestedEnvelopeSchema.safeParse(
    input.envelope,
  );
  if (
    !envelope.success ||
    envelope.data.recordId !== input.batchId ||
    envelope.data.outboxEventId !== input.requestOutboxId ||
    !enrichmentUuid(envelope.data.companyId) ||
    !enrichmentUuid(envelope.data.roleId) ||
    !enrichmentUuid(envelope.data.correlationId) ||
    !(
      envelope.data.causationId === null ||
      enrichmentUuid(envelope.data.causationId)
    )
  )
    return null;
  const initial = `publication.enrich.requested.v1:${input.batchId}`;
  if (
    input.generation === 0
      ? input.retryIdempotencyKey !== null ||
        input.idempotencyKey !== initial ||
        envelope.data.causationId !== null
      : input.retryIdempotencyKey === null ||
        input.idempotencyKey !== `${initial}:retry:${input.retryIdempotencyKey}`
  )
    return null;
  return {
    batchId: input.batchId,
    generation: input.generation,
    requestOutboxId: input.requestOutboxId,
    eventType: input.eventType,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    idempotencyKey: input.idempotencyKey,
    retryIdempotencyKey: input.retryIdempotencyKey,
    envelope: envelope.data,
  };
}

export type EnrichmentDeliveryTarget =
  | Readonly<{
      kind: "parent";
      batchId: string;
      generation: number;
      requestOutboxId: string;
    }>
  | Readonly<{
      kind: "child";
      workItemId: string;
      membershipId: string;
      generation: number;
      requestOutboxId: string;
    }>;

export function parseEnrichmentDeliveryTarget(
  input: unknown,
): EnrichmentDeliveryTarget | null {
  if (
    enrichmentRecord(input, [
      "kind",
      "batchId",
      "generation",
      "requestOutboxId",
    ]) &&
    input.kind === "parent" &&
    enrichmentUuid(input.batchId) &&
    enrichmentNatural(input.generation) &&
    enrichmentUuid(input.requestOutboxId)
  )
    return {
      kind: "parent",
      batchId: input.batchId,
      generation: input.generation,
      requestOutboxId: input.requestOutboxId,
    };
  if (
    enrichmentRecord(input, [
      "kind",
      "workItemId",
      "membershipId",
      "generation",
      "requestOutboxId",
    ]) &&
    input.kind === "child" &&
    enrichmentUuid(input.workItemId) &&
    enrichmentUuid(input.membershipId) &&
    enrichmentNatural(input.generation) &&
    enrichmentUuid(input.requestOutboxId)
  )
    return {
      kind: "child",
      workItemId: input.workItemId,
      membershipId: input.membershipId,
      generation: input.generation,
      requestOutboxId: input.requestOutboxId,
    };
  return null;
}

export type EnrichmentDeliveryCommand = Readonly<{
  target: EnrichmentDeliveryTarget;
  expectedDeliveryOrdinal: number;
  correlationId: string;
}>;

export function parseEnrichmentDeliveryCommand(
  input: unknown,
): EnrichmentDeliveryCommand | null {
  if (
    !enrichmentRecord(input, [
      "target",
      "expectedDeliveryOrdinal",
      "correlationId",
    ]) ||
    !enrichmentNatural(input.expectedDeliveryOrdinal) ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  const target = parseEnrichmentDeliveryTarget(input.target);
  return target
    ? {
        target,
        expectedDeliveryOrdinal: input.expectedDeliveryOrdinal,
        correlationId: input.correlationId,
      }
    : null;
}

export type EnrichmentDeliveryReservation = Readonly<{
  target: EnrichmentDeliveryTarget;
  deliveryOrdinal: number;
  correlationId: string;
}>;

export type ReserveEnrichmentDeliveryResult =
  | Readonly<{
      outcome: "reserved";
      reservation: EnrichmentDeliveryReservation;
    }>
  | Readonly<{ outcome: "stale" | "unavailable" }>;

export type AcknowledgeEnrichmentDeliveryResult = Readonly<{
  outcome: "acknowledged" | "replayed" | "stale";
}>;

export function parseReserveEnrichmentDeliveryResult(
  input: unknown,
): ReserveEnrichmentDeliveryResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    (input.outcome === "stale" || input.outcome === "unavailable")
  )
    return { outcome: input.outcome };
  if (
    !enrichmentRecord(input, ["outcome", "reservation"]) ||
    input.outcome !== "reserved"
  )
    return null;
  const reservation = parseEnrichmentDeliveryReservation(input.reservation);
  return reservation ? { outcome: "reserved", reservation } : null;
}

export function parseAcknowledgeEnrichmentDeliveryResult(
  input: unknown,
): AcknowledgeEnrichmentDeliveryResult | null {
  return enrichmentRecord(input, ["outcome"]) &&
    (input.outcome === "acknowledged" ||
      input.outcome === "replayed" ||
      input.outcome === "stale")
    ? { outcome: input.outcome }
    : null;
}

export function parseEnrichmentDeliveryReservation(
  input: unknown,
): EnrichmentDeliveryReservation | null {
  if (
    !enrichmentRecord(input, ["target", "deliveryOrdinal", "correlationId"]) ||
    !enrichmentNatural(input.deliveryOrdinal) ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  const target = parseEnrichmentDeliveryTarget(input.target);
  return target
    ? {
        target,
        deliveryOrdinal: input.deliveryOrdinal,
        correlationId: input.correlationId,
      }
    : null;
}

/** Stable for transport replay; an intentional durable redrive gets another ordinal. */
export function enrichmentDeliveryId(
  input: EnrichmentDeliveryReservation,
): string | null {
  const reservation = parseEnrichmentDeliveryReservation(input);
  if (!reservation) return null;
  const { target, deliveryOrdinal } = reservation;
  const subject = target.kind === "parent" ? target.batchId : target.workItemId;
  return `enrichment:${target.kind}:${subject}:${target.generation}:${target.requestOutboxId}:${deliveryOrdinal}`;
}

export type RecoverEnrichmentWorkCommand = Readonly<{
  batchLimit: number;
  workItemLimit: number;
  correlationId: string;
}>;

export function parseRecoverEnrichmentWorkCommand(
  input: unknown,
): RecoverEnrichmentWorkCommand | null {
  return enrichmentRecord(input, [
    "batchLimit",
    "workItemLimit",
    "correlationId",
  ]) &&
    enrichmentNatural(input.batchLimit) &&
    input.batchLimit > 0 &&
    input.batchLimit <= 100 &&
    enrichmentNatural(input.workItemLimit) &&
    input.workItemLimit > 0 &&
    input.workItemLimit <= 100 &&
    enrichmentUuid(input.correlationId)
    ? {
        batchLimit: input.batchLimit,
        workItemLimit: input.workItemLimit,
        correlationId: input.correlationId,
      }
    : null;
}

export type RecoverEnrichmentWorkResult = Readonly<{
  batchesExamined: number;
  workItemsExamined: number;
  parentDeliveries: readonly EnrichmentDeliveryReservation[];
  childDeliveries: readonly EnrichmentDeliveryReservation[];
}>;

export function parseRecoverEnrichmentWorkResult(
  input: unknown,
): RecoverEnrichmentWorkResult | null {
  if (
    !enrichmentRecord(input, [
      "batchesExamined",
      "workItemsExamined",
      "parentDeliveries",
      "childDeliveries",
    ]) ||
    !enrichmentNatural(input.batchesExamined) ||
    input.batchesExamined > 100 ||
    !enrichmentNatural(input.workItemsExamined) ||
    input.workItemsExamined > 100 ||
    !Array.isArray(input.parentDeliveries) ||
    input.parentDeliveries.length > input.batchesExamined ||
    !Array.isArray(input.childDeliveries) ||
    input.childDeliveries.length > input.workItemsExamined
  )
    return null;
  const parents: EnrichmentDeliveryReservation[] = [];
  const children: EnrichmentDeliveryReservation[] = [];
  const subjects = new Set<string>();
  for (const [kind, values, result] of [
    ["parent", input.parentDeliveries, parents],
    ["child", input.childDeliveries, children],
  ] as const) {
    for (const item of values) {
      const reservation = parseEnrichmentDeliveryReservation(item);
      if (!reservation || reservation.target.kind !== kind) return null;
      const subject =
        reservation.target.kind === "parent"
          ? reservation.target.batchId
          : reservation.target.workItemId;
      const key = `${kind}:${subject}`;
      if (subjects.has(key)) return null;
      subjects.add(key);
      result.push(reservation);
    }
  }
  return {
    batchesExamined: input.batchesExamined,
    workItemsExamined: input.workItemsExamined,
    parentDeliveries: parents,
    childDeliveries: children,
  };
}

/** Durable operations consumed by CE-05; this module registers no workflow/event. */
export interface EnrichmentRecoveryPort {
  /**
   * Separate bounded oldest-first batch/work scans, including zero-work batches.
   * Canonical evidence only; never manufacture intent. Reserve due redrives with
   * monotonic ordinals under the generation lock, and persist dispatch_failed on
   * exhaustion. An acknowledgement without a processing claim still has a recovery
   * deadline. A processing attempt goes through lease/effect reconciliation,
   * never the lost-fanout path. Lifecycle-held work requires explicit Member Retry.
   */
  recoverEnrichmentWork(
    command: RecoverEnrichmentWorkCommand,
  ): Promise<RecoverEnrichmentWorkResult>;
  /** Initial/transport-replayed reservation of the current ordinal; never an arbitrary ordinal increment. */
  reserveEnrichmentDelivery(
    command: EnrichmentDeliveryCommand,
  ): Promise<ReserveEnrichmentDeliveryResult>;
  /** Exact generation/request/ordinal acknowledgement, not proof that any member claimed or called. */
  acknowledgeEnrichmentDelivery(
    command: EnrichmentDeliveryCommand,
  ): Promise<AcknowledgeEnrichmentDeliveryResult>;
}
