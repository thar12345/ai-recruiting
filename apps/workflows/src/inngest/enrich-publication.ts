import { randomUUID } from "node:crypto";
import { eventType, type Inngest } from "inngest";

import {
  parseHaltEnrichmentBatchResult,
  parseListEnrichmentWorkResult,
  parseLoadEnrichmentIntentResult,
  parseRegisterEnrichmentWorkResult,
  unavailableCrustCapabilityDiscovery,
  type CrustCapabilityDiscoveryPort,
  type CrustCapabilityDiscoveryProbePort,
  type EnrichmentIntentReadPort,
  type EnrichmentWorkPort,
  type HaltEnrichmentBatchCommand,
} from "@provena/application";
import { publicationEnrichmentRequestedEnvelopeSchema } from "@provena/contracts";

import {
  deliverInitialEnrichmentPage,
  type EnrichmentDeliveryDatabase,
  type EnrichmentDeliverySteps,
} from "./enrichment-delivery";

import {
  probeEnrichmentConnection,
  type EnrichmentConnectionProbeResult,
} from "./enrichment-connection-probe";

export const publicationEnrichmentRequestedEvent = eventType(
  "provena/publication.enrich.requested.v1",
  { schema: publicationEnrichmentRequestedEnvelopeSchema, version: "1" },
);

export type EnrichPublicationDatabase = EnrichmentDeliveryDatabase &
  EnrichmentIntentReadPort &
  CrustCapabilityDiscoveryProbePort &
  Pick<EnrichmentWorkPort, "registerEnrichmentWork" | "haltEnrichmentBatch">;

type ProbeDisposition =
  | Readonly<{ outcome: "ready" | "deferred" }>
  | Readonly<{
      outcome: "halt";
      errorCode: HaltEnrichmentBatchCommand["errorCode"];
    }>;

/** Safe M5 observation only: no direct parent discovery can bypass the shared gate. */
function probeDisposition(
  value: EnrichmentConnectionProbeResult,
): ProbeDisposition {
  if (value.outcome === "billing_stopped")
    return { outcome: "halt", errorCode: "provider_discovery_billed" };
  if (value.outcome === "revoked")
    return { outcome: "halt", errorCode: "provider_authentication_failed" };
  if (value.outcome === "current")
    return value.proof.effectiveRateLimitRpm === 0 ||
      value.proof.tokenLimitRpm === 0
      ? { outcome: "deferred" }
      : { outcome: "ready" };
  if (value.outcome !== "recorded" && value.outcome !== "refused")
    return { outcome: "deferred" };
  if (value.outcome === "recorded") {
    const contact = value.observation.contactObservation;
    if (contact.creditsRemaining === 0)
      return { outcome: "halt", errorCode: "provider_credits_exhausted" };
    if (contact.status === "connected")
      return contact.admissionProof?.effectiveRateLimitRpm === 0 ||
        contact.admissionProof?.tokenLimitRpm === 0
        ? { outcome: "deferred" }
        : { outcome: "ready" };
  }
  const errorCode =
    value.outcome === "refused"
      ? value.errorCode
      : value.observation.contactObservation.errorCode;
  switch (errorCode) {
    case "provider_not_configured":
    case "provider_authentication_failed":
    case "provider_credits_exhausted":
    case "provider_not_entitled":
    case "provider_discovery_billed":
      return { outcome: "halt", errorCode };
    case "provider_rate_limited":
    case "provider_unavailable":
    case "provider_timeout":
      return { outcome: "deferred" };
    default:
      return { outcome: "halt", errorCode: "dispatch_failed" };
  }
}

export type EnrichPublicationSummary = Readonly<{
  outcome: "completed" | "held" | "deferred" | "stale" | "unavailable";
  workItemCount: number;
  acknowledged: number;
  acceptedAckUnknown: number;
  stale: number;
  unavailable: number;
}>;

/**
 * Bounded durable fanout only. No paid executor is available to this function.
 * Shared M5 admission precedes any network discovery. Available discovery cannot
 * clear a prior batch hold; M4 checks fresh proof and lifecycle again on claim.
 */
export async function enrichPublication(
  database: EnrichPublicationDatabase,
  steps: EnrichmentDeliverySteps,
  eventData: unknown,
  discovery: CrustCapabilityDiscoveryPort = unavailableCrustCapabilityDiscovery,
  now: () => Date = () => new Date(),
  createProbeToken: () => string = randomUUID,
): Promise<EnrichPublicationSummary> {
  const counts = {
    acknowledged: 0,
    acceptedAckUnknown: 0,
    stale: 0,
    unavailable: 0,
  };
  let workItemCount = 0;
  const summary = (
    outcome: EnrichPublicationSummary["outcome"],
  ): EnrichPublicationSummary => ({ outcome, workItemCount, ...counts });
  const envelope =
    publicationEnrichmentRequestedEnvelopeSchema.safeParse(eventData);
  if (!envelope.success) return summary("unavailable");
  // Boundary callbacks below convert database refusals to safe values. SDK step
  // failures must escape: retained discovery evidence still needs its durable
  // settlement/latch retry and must not become a terminal summary.
  const loaded = parseLoadEnrichmentIntentResult(
    await steps.run("load-publication-intent", async () => {
      try {
        return parseLoadEnrichmentIntentResult(
          await database.loadEnrichmentIntent({
            batchId: envelope.data.recordId,
            requestOutboxId: envelope.data.outboxEventId,
          }),
        );
      } catch {
        return null;
      }
    }),
  );
  if (!loaded || loaded.outcome === "unavailable")
    return summary("unavailable");
  if (loaded.outcome !== "available") return summary("stale");
  const { intent } = loaded;
  const canonical = intent.envelope;
  if (
    canonical.recordId !== envelope.data.recordId ||
    canonical.outboxEventId !== envelope.data.outboxEventId ||
    canonical.companyId !== envelope.data.companyId ||
    canonical.roleId !== envelope.data.roleId ||
    canonical.causationId !== envelope.data.causationId ||
    canonical.correlationId !== envelope.data.correlationId
  )
    return summary("unavailable");
  const registered = parseRegisterEnrichmentWorkResult(
    await steps.run("register-enrichment-work", async () => {
      try {
        return parseRegisterEnrichmentWorkResult(
          await database.registerEnrichmentWork({
            batchId: intent.batchId,
            requestOutboxId: intent.requestOutboxId,
            generation: intent.generation,
          }),
        );
      } catch {
        return null;
      }
    }),
  );
  if (!registered || registered.outcome === "unavailable")
    return summary("unavailable");
  if (registered.outcome !== "registered" && registered.outcome !== "replayed")
    return summary("stale");
  if (
    registered.batchId !== intent.batchId ||
    registered.requestOutboxId !== intent.requestOutboxId ||
    registered.generation !== intent.generation ||
    registered.workItemCount > 500
  )
    return summary("unavailable");
  workItemCount = registered.workItemCount;
  if (workItemCount === 0) return summary("completed");
  // Known contacts need no provider discovery. This hint cannot authorize a
  // paid lookup: each child still rechecks reuse and durable paid admission.
  const disposition: ProbeDisposition =
    registered.allContactsReusable === true
      ? { outcome: "ready" }
      : probeDisposition(
          await probeEnrichmentConnection(
            database,
            discovery,
            steps,
            canonical.correlationId,
            { now, createProbeToken },
          ),
        );
  const preflight = await steps.run("check-enrichment-discovery", async () => {
    if (disposition.outcome !== "halt") return disposition.outcome;
    try {
      const halted = parseHaltEnrichmentBatchResult(
        await database.haltEnrichmentBatch({
          batchId: intent.batchId,
          expectedGeneration: intent.generation,
          errorCode: disposition.errorCode,
          correlationId: canonical.correlationId,
        }),
      );
      if (!halted) return "unavailable";
      return halted.outcome === "halted" || halted.outcome === "replayed"
        ? "held"
        : "stale";
    } catch {
      return "unavailable";
    }
  });
  if (preflight === "held" || preflight === "deferred" || preflight === "stale")
    return summary(preflight);
  if (preflight !== "ready") return summary("unavailable");

  // Load at most five keyset pages before sending anything. Cross-page checks
  // refuse a blended generation, repeated cursor or duplicate membership.
  const children = [];
  const seenMembers = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    const afterWorkItemId = cursor;
    const listed = parseListEnrichmentWorkResult(
      await steps.run(`list-enrichment-work-${page}`, async () => {
        try {
          return parseListEnrichmentWorkResult(
            await database.listEnrichmentWork({
              batchId: intent.batchId,
              requestOutboxId: intent.requestOutboxId,
              generation: intent.generation,
              afterWorkItemId,
              limit: 100,
            }),
          );
        } catch {
          return null;
        }
      }),
    );
    if (!listed || listed.outcome === "unavailable")
      return summary("unavailable");
    if (listed.outcome !== "available") return summary("stale");
    if (
      listed.batchId !== intent.batchId ||
      listed.requestOutboxId !== intent.requestOutboxId ||
      listed.generation !== intent.generation
    )
      return summary("unavailable");
    for (const child of listed.items) {
      if (
        (cursor !== null && child.workItemId <= cursor) ||
        seenMembers.has(child.membershipId)
      )
        return summary("unavailable");
      seenMembers.add(child.membershipId);
      children.push(child);
    }
    if (children.length > workItemCount) return summary("unavailable");
    cursor = listed.nextWorkItemId;
    if (cursor === null) break;
  }
  if (cursor !== null || children.length !== workItemCount)
    return summary("unavailable");
  for (let offset = 0; offset < children.length; offset += 100) {
    const outcomes = await deliverInitialEnrichmentPage(
      database,
      steps,
      children.slice(offset, offset + 100),
      offset / 100,
      canonical.correlationId,
    );
    for (const outcome of outcomes) {
      if (outcome === "accepted_ack_unknown") counts.acceptedAckUnknown++;
      else counts[outcome]++;
    }
  }
  return summary("completed");
}

export function createEnrichPublication(
  inngest: Inngest,
  database: EnrichPublicationDatabase,
  discovery: CrustCapabilityDiscoveryPort = unavailableCrustCapabilityDiscovery,
) {
  return inngest.createFunction(
    {
      id: "enrich-publication-v1",
      name: "Deliver publication enrichment work",
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      retries: 2,
      triggers: [publicationEnrichmentRequestedEvent],
    },
    async ({ event, step }) =>
      enrichPublication(database, step, event.data, discovery),
  );
}
