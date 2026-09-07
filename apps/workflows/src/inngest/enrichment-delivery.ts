import {
  enrichmentDeliveryId,
  parseAcknowledgeEnrichmentDeliveryResult,
  parseEnrichmentDeliveryReservation,
  parseLoadEnrichmentIntentResult,
  parseReserveEnrichmentDeliveryResult,
  type EnrichmentDeliveryCommand,
  type EnrichmentDeliveryReservation,
  type EnrichmentIntentReadPort,
  type EnrichmentRecoveryPort,
} from "@provena/application";
import {
  campaignMemberEnrichmentRequestedEventName,
  campaignMemberEnrichmentRequestedSchema,
  type CampaignMemberEnrichmentRequested,
  type PublicationEnrichmentRequestedEnvelope,
} from "@provena/contracts";

export type EnrichmentTransportEvent = Readonly<{
  id: string;
  name:
    | typeof campaignMemberEnrichmentRequestedEventName
    | "provena/publication.enrich.requested.v1";
  data:
    CampaignMemberEnrichmentRequested | PublicationEnrichmentRequestedEnvelope;
}>;

/** Only IDs and controlled outcomes cross these durable step boundaries. */
export interface EnrichmentDeliverySteps {
  run(id: string, operation: () => Promise<unknown>): Promise<unknown>;
  sendEvent(id: string, event: EnrichmentTransportEvent): Promise<unknown>;
}

export type EnrichmentDeliveryDatabase = EnrichmentRecoveryPort &
  Pick<EnrichmentIntentReadPort, "loadEnrichmentIntent">;
export type EnrichmentDeliveryOutcome =
  "acknowledged" | "accepted_ack_unknown" | "stale" | "unavailable";

function sameTarget(
  left: EnrichmentDeliveryReservation["target"],
  right: EnrichmentDeliveryReservation["target"],
) {
  if (
    left.kind !== right.kind ||
    left.generation !== right.generation ||
    left.requestOutboxId !== right.requestOutboxId
  )
    return false;
  return left.kind === "parent" && right.kind === "parent"
    ? left.batchId === right.batchId
    : left.kind === "child" &&
        right.kind === "child" &&
        left.workItemId === right.workItemId &&
        left.membershipId === right.membershipId;
}

/**
 * Reserve the persisted ordinal, send once through the SDK step, then acknowledge.
 * Transport failure never increments an ordinal, creates intent or touches a
 * paid attempt. A later SQL sweep decides whether another delivery is due.
 */
export async function deliverEnrichmentWork(
  database: EnrichmentDeliveryDatabase,
  steps: EnrichmentDeliverySteps,
  command: EnrichmentDeliveryCommand,
): Promise<EnrichmentDeliveryOutcome> {
  const requested = parseEnrichmentDeliveryReservation({
    target: command.target,
    deliveryOrdinal: command.expectedDeliveryOrdinal,
    correlationId: command.correlationId,
  });
  if (requested === null) return "unavailable";
  const identity = enrichmentDeliveryId(requested);
  if (identity === null) return "unavailable";
  let transportAccepted = false;
  try {
    const reserved = parseReserveEnrichmentDeliveryResult(
      await steps.run(`reserve-${identity}`, async () => {
        try {
          return parseReserveEnrichmentDeliveryResult(
            await database.reserveEnrichmentDelivery(command),
          );
        } catch {
          return { outcome: "unavailable" };
        }
      }),
    );
    if (reserved === null || reserved.outcome === "unavailable")
      return "unavailable";
    if (reserved.outcome !== "reserved") return "stale";
    const reservation = reserved.reservation;
    if (
      !sameTarget(reservation.target, requested.target) ||
      reservation.deliveryOrdinal !== requested.deliveryOrdinal
    )
      return "unavailable";
    // Reservation owns correlation: a transport retry cannot replace it with
    // the current invocation's correlation, even when the first response was lost.
    const { target } = reservation;
    let event: EnrichmentTransportEvent;
    if (target.kind === "child") {
      event = {
        id: identity,
        name: campaignMemberEnrichmentRequestedEventName,
        data: campaignMemberEnrichmentRequestedSchema.parse({
          schemaVersion: 1,
          workItemId: target.workItemId,
          membershipId: target.membershipId,
          generation: target.generation,
          requestOutboxId: target.requestOutboxId,
          deliveryOrdinal: reservation.deliveryOrdinal,
          correlationId: reservation.correlationId,
        }),
      };
    } else {
      const loaded = parseLoadEnrichmentIntentResult(
        await steps.run(`intent-${identity}`, async () => {
          try {
            return parseLoadEnrichmentIntentResult(
              await database.loadEnrichmentIntent({
                batchId: target.batchId,
                requestOutboxId: target.requestOutboxId,
              }),
            );
          } catch {
            return { outcome: "unavailable" };
          }
        }),
      );
      if (loaded === null || loaded.outcome === "unavailable")
        return "unavailable";
      if (loaded.outcome !== "available") return "stale";
      if (
        loaded.intent.batchId !== target.batchId ||
        loaded.intent.generation !== target.generation ||
        loaded.intent.requestOutboxId !== target.requestOutboxId
      )
        return "unavailable";
      event = {
        id: identity,
        name: "provena/publication.enrich.requested.v1",
        // Preserve the exact canonical envelope. Recovery changes only transport
        // identity; it cannot create a new source outbox UUID or rewrite causation.
        data: loaded.intent.envelope,
      };
    }
    await steps.sendEvent(`send-${identity}`, event);
    transportAccepted = true;
    const acknowledged = parseAcknowledgeEnrichmentDeliveryResult(
      await steps.run(`acknowledge-${identity}`, async () => {
        try {
          return parseAcknowledgeEnrichmentDeliveryResult(
            await database.acknowledgeEnrichmentDelivery({
              target,
              expectedDeliveryOrdinal: reservation.deliveryOrdinal,
              correlationId: reservation.correlationId,
            }),
          );
        } catch {
          return null;
        }
      }),
    );
    if (acknowledged === null) return "accepted_ack_unknown";
    return acknowledged.outcome === "stale" ? "stale" : "acknowledged";
  } catch {
    // SDK/transport failure is controlled here so reconciliation cannot retry
    // unrelated Instantly effects. Durable no-claim deadlines remain authoritative.
    return transportAccepted ? "accepted_ack_unknown" : "unavailable";
  }
}

/**
 * Initial fanout reserves and acknowledges a bounded page in DB-only steps.
 * Each child still has its own ordinal-bearing send step/event id. This keeps
 * the 500-member limit to at most 518 steps, not 1,500 individual DB/send steps.
 */
export async function deliverInitialEnrichmentPage(
  database: EnrichmentDeliveryDatabase,
  steps: EnrichmentDeliverySteps,
  targets: readonly Extract<
    EnrichmentDeliveryReservation["target"],
    { kind: "child" }
  >[],
  page: number,
  correlationId: string,
): Promise<readonly EnrichmentDeliveryOutcome[]> {
  const refused = targets.map(() => "unavailable" as const);
  if (
    targets.length > 100 ||
    !Number.isSafeInteger(page) ||
    page < 0 ||
    page > 4
  )
    return refused;
  const commands = targets.map((target) => ({
    target,
    expectedDeliveryOrdinal: 0,
    correlationId,
  }));
  if (
    commands.some(
      (command) =>
        !parseEnrichmentDeliveryReservation({
          target: command.target,
          deliveryOrdinal: 0,
          correlationId,
        }),
    )
  )
    return refused;
  try {
    const raw = await steps.run(`reserve-enrichment-page-${page}`, async () => {
      const reservations = [];
      for (const command of commands) {
        try {
          reservations.push(
            parseReserveEnrichmentDeliveryResult(
              await database.reserveEnrichmentDelivery(command),
            ),
          );
        } catch {
          reservations.push(null);
        }
      }
      return reservations;
    });
    if (!Array.isArray(raw) || raw.length !== targets.length) return refused;
    const outcomes: EnrichmentDeliveryOutcome[] = [];
    const accepted: EnrichmentDeliveryReservation[] = [];
    const acceptedIndexes: number[] = [];
    for (let index = 0; index < targets.length; index++) {
      const target = targets[index];
      const result = parseReserveEnrichmentDeliveryResult(raw[index]);
      if (!target || !result || result.outcome === "unavailable") {
        outcomes.push("unavailable");
        continue;
      }
      if (result.outcome !== "reserved") {
        outcomes.push("stale");
        continue;
      }
      const reservation = result.reservation;
      const id = enrichmentDeliveryId(reservation);
      if (
        !id ||
        !sameTarget(target, reservation.target) ||
        reservation.deliveryOrdinal !== 0
      ) {
        outcomes.push("unavailable");
        continue;
      }
      try {
        await steps.sendEvent(`send-${id}`, {
          id,
          name: campaignMemberEnrichmentRequestedEventName,
          data: campaignMemberEnrichmentRequestedSchema.parse({
            schemaVersion: 1,
            workItemId: target.workItemId,
            membershipId: target.membershipId,
            generation: target.generation,
            requestOutboxId: target.requestOutboxId,
            deliveryOrdinal: reservation.deliveryOrdinal,
            correlationId: reservation.correlationId,
          }),
        });
        accepted.push(reservation);
        acceptedIndexes.push(index);
        outcomes.push("accepted_ack_unknown");
      } catch {
        outcomes.push("unavailable");
      }
    }
    if (accepted.length === 0) return outcomes;
    const acknowledged = await steps
      .run(`acknowledge-enrichment-page-${page}`, async () => {
        const results = [];
        for (const reservation of accepted) {
          try {
            results.push(
              parseAcknowledgeEnrichmentDeliveryResult(
                await database.acknowledgeEnrichmentDelivery({
                  target: reservation.target,
                  expectedDeliveryOrdinal: reservation.deliveryOrdinal,
                  correlationId: reservation.correlationId,
                }),
              ),
            );
          } catch {
            results.push(null);
          }
        }
        return results;
      })
      .catch(() => null);
    if (!Array.isArray(acknowledged) || acknowledged.length !== accepted.length)
      return outcomes;
    for (let index = 0; index < acknowledged.length; index++) {
      const result = parseAcknowledgeEnrichmentDeliveryResult(
        acknowledged[index],
      );
      const destination = acceptedIndexes[index];
      if (destination !== undefined && result)
        outcomes[destination] =
          result.outcome === "stale" ? "stale" : "acknowledged";
    }
    return outcomes;
  } catch {
    return refused;
  }
}
