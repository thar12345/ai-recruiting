import { vi } from "vitest";

import {
  crustKnownResponseFields,
  type CrustCapabilityDiscoveryPort,
  type CrustCapabilityDiscoveryOutcome,
  type EnrichmentDeliveryTarget,
  type EnrichmentPublicationIntent,
} from "@provena/application";

import type { EnrichPublicationDatabase } from "../inngest/enrich-publication";
import type {
  EnrichmentDeliverySteps,
  EnrichmentTransportEvent,
} from "../inngest/enrichment-delivery";

export const enrichmentTestId = (n: number) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

export function enrichmentFixture(count = 1, generation = 0) {
  const batchId = enrichmentTestId(1);
  const requestOutboxId = enrichmentTestId(2);
  const correlationId = enrichmentTestId(3);
  const envelope = {
    schemaVersion: 1 as const,
    recordId: batchId,
    outboxEventId: requestOutboxId,
    companyId: enrichmentTestId(4),
    roleId: enrichmentTestId(5),
    candidacyId: null,
    causationId: generation === 0 ? null : enrichmentTestId(6),
    correlationId,
  };
  const intent: EnrichmentPublicationIntent = {
    batchId,
    requestOutboxId,
    generation,
    eventType: "provena/publication.enrich.requested.v1",
    aggregateType: "campaign_publication_batch",
    aggregateId: batchId,
    idempotencyKey: `publication.enrich.requested.v1:${batchId}${generation === 0 ? "" : ":retry:synthetic-retry"}`,
    retryIdempotencyKey: generation === 0 ? null : "synthetic-retry",
    envelope,
  };
  const items: Extract<EnrichmentDeliveryTarget, { kind: "child" }>[] =
    Array.from({ length: count }, (_, index) => ({
      kind: "child",
      workItemId: enrichmentTestId(1000 + index),
      membershipId: enrichmentTestId(2000 + index),
      generation,
      requestOutboxId,
    }));
  const database = {
    reserveCrustCapabilityProbe: vi
      .fn<EnrichPublicationDatabase["reserveCrustCapabilityProbe"]>()
      .mockImplementation(async (command) => ({
        outcome: "admitted",
        lease: {
          connectionId: enrichmentTestId(55),
          probeToken: command.probeToken,
          startedAt: command.requestedAt,
          expiresAt: new Date(
            Date.parse(command.requestedAt) + 30_000,
          ).toISOString(),
          tokenLimitRpm: null,
        },
      })),
    settleCrustCapabilityProbe: vi
      .fn<EnrichPublicationDatabase["settleCrustCapabilityProbe"]>()
      .mockResolvedValue({ outcome: "recorded" }),
    latchEnrichmentDiscoveryBilling: vi
      .fn<EnrichPublicationDatabase["latchEnrichmentDiscoveryBilling"]>()
      .mockResolvedValue({ outcome: "latched" }),
    loadEnrichmentIntent: vi
      .fn<EnrichPublicationDatabase["loadEnrichmentIntent"]>()
      .mockResolvedValue({ outcome: "available", intent }),
    registerEnrichmentWork: vi
      .fn<EnrichPublicationDatabase["registerEnrichmentWork"]>()
      .mockResolvedValue({
        outcome: "registered",
        batchId,
        requestOutboxId,
        generation,
        workItemCount: count,
      }),
    listEnrichmentWork: vi
      .fn<EnrichPublicationDatabase["listEnrichmentWork"]>()
      .mockImplementation(async (query) => {
        const after = query.afterWorkItemId;
        const remaining = items.filter(
          (item) => after === null || item.workItemId > after,
        );
        const page = remaining.slice(0, query.limit);
        return {
          outcome: "available",
          batchId,
          requestOutboxId,
          generation,
          items: page,
          nextWorkItemId:
            remaining.length > page.length
              ? (page.at(-1)?.workItemId ?? null)
              : null,
        };
      }),
    haltEnrichmentBatch: vi
      .fn<EnrichPublicationDatabase["haltEnrichmentBatch"]>()
      .mockResolvedValue({ outcome: "halted" }),
    reserveEnrichmentDelivery: vi
      .fn<EnrichPublicationDatabase["reserveEnrichmentDelivery"]>()
      .mockImplementation(async (command) => ({
        outcome: "reserved",
        reservation: {
          target: command.target,
          deliveryOrdinal: command.expectedDeliveryOrdinal,
          correlationId: command.correlationId,
        },
      })),
    acknowledgeEnrichmentDelivery: vi
      .fn<EnrichPublicationDatabase["acknowledgeEnrichmentDelivery"]>()
      .mockResolvedValue({ outcome: "acknowledged" }),
    recoverEnrichmentWork: vi
      .fn<EnrichPublicationDatabase["recoverEnrichmentWork"]>()
      .mockResolvedValue({
        batchesExamined: 0,
        workItemsExamined: 0,
        parentDeliveries: [],
        childDeliveries: [],
      }),
  } satisfies EnrichPublicationDatabase;
  const discovery = {
    provider: "crust" as const,
    discover: vi
      .fn<CrustCapabilityDiscoveryPort["discover"]>()
      .mockResolvedValue(crustDiscoveryAvailable()),
  } satisfies CrustCapabilityDiscoveryPort;
  return {
    database,
    discovery,
    intent,
    envelope,
    items,
    correlationId,
    batchId,
    requestOutboxId,
  };
}

function capability(
  capabilityName: "search" | "profile_enrich" | "contact_enrichment",
  path: "/person/search" | "/person/enrich" | "/person/contact/enrich",
  effectiveRateLimitRpm: number,
) {
  return Object.freeze({
    capability: capabilityName,
    path,
    access: "granted" as const,
    effectiveRateLimitRpm,
    fields: Object.freeze(
      crustKnownResponseFields.map((field) =>
        Object.freeze({ field, availability: "enabled" as const }),
      ),
    ),
  });
}

export function crustDiscoveryAvailable(
  creditsRemaining: number | null = null,
): Extract<CrustCapabilityDiscoveryOutcome, { outcome: "available" }> {
  return Object.freeze({
    outcome: "available",
    value: Object.freeze({
      inventory: Object.freeze({
        apiVersion: "2025-11-01",
        tokenLimitRpm: null,
        endpoints: Object.freeze({
          search: capability("search", "/person/search", 30),
          profileEnrich: capability("profile_enrich", "/person/enrich", 15),
          contactEnrichment: capability(
            "contact_enrichment",
            "/person/contact/enrich",
            15,
          ),
        }),
      }),
      creditsRemaining,
    }),
    receipts: Object.freeze([
      Object.freeze({
        endpoint: "permissions",
        httpStatus: 200,
        metadata: Object.freeze({
          creditsUsed: null,
          requestId: null,
          retryAfterMs: null,
          rateRemaining: null,
        }),
      }),
      Object.freeze({
        endpoint: "credits",
        httpStatus: 200,
        metadata: Object.freeze({
          creditsUsed: null,
          requestId: null,
          retryAfterMs: null,
          rateRemaining: null,
        }),
      }),
    ]),
  });
}

/** Simulates retained step results only; SQL remains the durable business oracle. */
export function enrichmentSteps(memoize = false) {
  const persisted = new Map<string, unknown>();
  const events: EnrichmentTransportEvent[] = [];
  const steps = {
    run: vi.fn(async (id: string, operation: () => Promise<unknown>) => {
      if (memoize && persisted.has(id)) return persisted.get(id);
      const result = await operation();
      persisted.set(id, result);
      return result;
    }),
    sendEvent: vi.fn(async (id: string, event: EnrichmentTransportEvent) => {
      if (memoize && persisted.has(id)) return persisted.get(id);
      events.push(event);
      const result = { ids: [event.id] };
      persisted.set(id, result);
      return result;
    }),
  } satisfies EnrichmentDeliverySteps;
  return { steps, events, persisted };
}
