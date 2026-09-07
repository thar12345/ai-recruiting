import { eventType, type Inngest } from "inngest";

import {
  parseHaltEnrichmentBatchResult,
  parseListEnrichmentWorkResult,
  parseLoadEnrichmentIntentResult,
  parseRegisterEnrichmentWorkResult,
  unavailableContactEnrichmentDiscovery,
  type ContactEnrichmentDiscoveryPort,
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

export const publicationEnrichmentRequestedEvent = eventType(
  "provena/publication.enrich.requested.v1",
  { schema: publicationEnrichmentRequestedEnvelopeSchema, version: "1" },
);

export type EnrichPublicationDatabase = EnrichmentDeliveryDatabase &
  EnrichmentIntentReadPort &
  Pick<EnrichmentWorkPort, "registerEnrichmentWork" | "haltEnrichmentBatch">;

type ProbeDisposition =
  | Readonly<{ outcome: "ready" | "deferred" }>
  | Readonly<{
      outcome: "halt";
      errorCode: HaltEnrichmentBatchCommand["errorCode"];
    }>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nullableNonnegative(value: unknown) {
  return (
    value === null ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0)
  );
}

/** Reduce provider observations inside the step; none are durable step output. */
function probeDisposition(value: unknown): ProbeDisposition {
  if (!record(value)) return { outcome: "halt", errorCode: "dispatch_failed" };
  if (!Array.isArray(value.receipts) || value.receipts.length > 2)
    return { outcome: "halt", errorCode: "dispatch_failed" };
  for (const receipt of value.receipts) {
    if (
      !record(receipt) ||
      !record(receipt.metadata) ||
      !nullableNonnegative(receipt.metadata.creditsUsed)
    )
      return { outcome: "halt", errorCode: "dispatch_failed" };
    if (
      typeof receipt.metadata.creditsUsed === "number" &&
      receipt.metadata.creditsUsed > 0
    )
      return { outcome: "halt", errorCode: "provider_discovery_billed" };
  }
  if (value.outcome === "available" && record(value.value)) {
    const account = value.value;
    if (
      account.personalEmailGranted !== true ||
      account.personalEmailStatusGranted !== true ||
      !nullableNonnegative(account.creditsRemaining) ||
      !nullableNonnegative(account.effectiveRateLimitRpm) ||
      !nullableNonnegative(account.tokenLimitRpm)
    )
      return { outcome: "halt", errorCode: "dispatch_failed" };
    if (account.creditsRemaining === 0)
      return { outcome: "halt", errorCode: "provider_credits_exhausted" };
    if (account.effectiveRateLimitRpm === 0 || account.tokenLimitRpm === 0)
      return { outcome: "deferred" };
    return { outcome: "ready" };
  }
  if (value.outcome === "failed") {
    if (value.errorCode === "provider_discovery_billed")
      return { outcome: "halt", errorCode: "provider_discovery_billed" };
    if (value.creditsRemaining === 0)
      return { outcome: "halt", errorCode: "provider_credits_exhausted" };
    switch (value.errorCode) {
      case "provider_not_configured":
      case "provider_authentication_failed":
      case "provider_credits_exhausted":
      case "provider_not_entitled":
      case "provider_discovery_billed":
        return { outcome: "halt", errorCode: value.errorCode };
      case "provider_rate_limited":
      case "provider_unavailable":
      case "provider_timeout":
        return { outcome: "deferred" };
    }
  }
  return { outcome: "halt", errorCode: "dispatch_failed" };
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
 * CE06 must install its persisted billed-discovery gate before production
 * composition can inject network discovery. Available discovery cannot clear a
 * prior hold or manufacture M5 admission proof; M4 still checks both on claim.
 */
export async function enrichPublication(
  database: EnrichPublicationDatabase,
  steps: EnrichmentDeliverySteps,
  eventData: unknown,
  discovery: ContactEnrichmentDiscoveryPort = unavailableContactEnrichmentDiscovery,
  now: () => Date = () => new Date(),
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
  try {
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
    if (
      registered.outcome !== "registered" &&
      registered.outcome !== "replayed"
    )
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
    const preflight = await steps.run(
      "check-enrichment-discovery",
      async () => {
        let disposition: ProbeDisposition;
        try {
          disposition = probeDisposition(
            await discovery.discover({
              correlationId: canonical.correlationId,
              deadline: new Date(now().getTime() + 10_000),
            }),
          );
        } catch {
          return "deferred";
        }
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
      },
    );
    if (
      preflight === "held" ||
      preflight === "deferred" ||
      preflight === "stale"
    )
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
  } catch {
    return summary("unavailable");
  }
}

export function createEnrichPublication(
  inngest: Inngest,
  database: EnrichPublicationDatabase,
  discovery: ContactEnrichmentDiscoveryPort = unavailableContactEnrichmentDiscovery,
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
