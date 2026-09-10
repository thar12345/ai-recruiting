import {
  parseAcknowledgeSourcingEvaluationDeliveryResult,
  parseReserveSourcingEvaluationDeliveryResult,
  parseSourcingEvaluationDeliveryTarget,
  sourcingEvaluationDeliveryId,
  type SourcingEvaluationDeliveryStore,
  type SourcingEvaluationDeliveryTarget,
} from "@provena/application";
import {
  sourcingResultEvaluateRequestedEventName,
  sourcingResultEvaluateRequestedSchema,
  type SourcingResultEvaluateRequested,
} from "@provena/contracts";

export type SourcingEvaluationTransportEvent = Readonly<{
  data: SourcingResultEvaluateRequested;
  id: string;
  name: typeof sourcingResultEvaluateRequestedEventName;
}>;

/** IDs and controlled state only cross the durable workflow boundary. */
export interface SourcingEvaluationDeliverySteps {
  run(id: string, operation: () => Promise<unknown>): Promise<unknown>;
  sendEvent(
    id: string,
    event: SourcingEvaluationTransportEvent,
  ): Promise<unknown>;
}

export type SourcingEvaluationDeliveryOutcome =
  | "acknowledged"
  | "accepted"
  | "accepted_ack_unknown"
  | "stale"
  | "terminal"
  | "unavailable";

function sameTarget(
  left: SourcingEvaluationDeliveryTarget,
  right: SourcingEvaluationDeliveryTarget,
): boolean {
  return (
    left.sourcingRunId === right.sourcingRunId &&
    left.workItemId === right.workItemId &&
    left.roleId === right.roleId &&
    left.generation === right.generation &&
    left.deliveryOrdinal === right.deliveryOrdinal &&
    left.correlationId === right.correlationId
  );
}

function transportEvent(
  target: SourcingEvaluationDeliveryTarget,
): SourcingEvaluationTransportEvent | null {
  const id = sourcingEvaluationDeliveryId(target);
  const parsed = sourcingResultEvaluateRequestedSchema.safeParse({
    schemaVersion: 1,
    sourcingRunId: target.sourcingRunId,
    workItemId: target.workItemId,
    roleId: target.roleId,
    generation: target.generation,
    deliveryOrdinal: target.deliveryOrdinal,
    correlationId: target.correlationId,
  });
  return id === null || !parsed.success
    ? null
    : {
        data: parsed.data,
        id,
        name: sourcingResultEvaluateRequestedEventName,
      };
}

/** Reserve exact ordinal, send with stable identity, then acknowledge transport. */
export async function deliverSourcingEvaluation(
  store: SourcingEvaluationDeliveryStore,
  steps: SourcingEvaluationDeliverySteps,
  requested: SourcingEvaluationDeliveryTarget,
): Promise<SourcingEvaluationDeliveryOutcome> {
  const target = parseSourcingEvaluationDeliveryTarget(requested);
  const id = target === null ? null : sourcingEvaluationDeliveryId(target);
  if (target === null || id === null) return "unavailable";
  let transportAccepted = false;
  try {
    const reserved = parseReserveSourcingEvaluationDeliveryResult(
      await steps.run(`reserve-${id}`, async () => {
        try {
          return await store.reserveSourcingEvaluationDelivery(target);
        } catch {
          return { outcome: "unavailable" };
        }
      }),
    );
    if (reserved === null || reserved.outcome === "unavailable")
      return "unavailable";
    if (reserved.outcome !== "reserved") return reserved.outcome;
    if (!sameTarget(reserved.reservation, target)) return "unavailable";
    const event = transportEvent(reserved.reservation);
    if (event === null) return "unavailable";
    await steps.sendEvent(`send-${id}`, event);
    transportAccepted = true;
    const acknowledged = parseAcknowledgeSourcingEvaluationDeliveryResult(
      await steps.run(`acknowledge-${id}`, async () => {
        try {
          return await store.acknowledgeSourcingEvaluationDelivery(
            reserved.reservation,
          );
        } catch {
          return null;
        }
      }),
    );
    if (acknowledged === null) return "accepted_ack_unknown";
    return acknowledged.outcome === "stale" ? "stale" : "acknowledged";
  } catch {
    return transportAccepted ? "accepted_ack_unknown" : "unavailable";
  }
}

/**
 * A parent page is bounded to fifty durable work identities. Database work is
 * grouped into reservation/acknowledgement steps while every child retains an
 * ordinal-bearing SDK send step.
 */
export async function deliverInitialSourcingEvaluationPage(
  store: SourcingEvaluationDeliveryStore,
  steps: SourcingEvaluationDeliverySteps,
  requested: readonly SourcingEvaluationDeliveryTarget[],
  page: number,
): Promise<readonly SourcingEvaluationDeliveryOutcome[]> {
  const refused = requested.map(() => "unavailable" as const);
  if (
    requested.length > 50 ||
    !Number.isSafeInteger(page) ||
    page < 0 ||
    page > 9
  )
    return refused;
  const targets = requested.map(parseSourcingEvaluationDeliveryTarget);
  if (targets.some((target) => target === null)) return refused;
  const exactTargets = targets as SourcingEvaluationDeliveryTarget[];
  const identities = exactTargets.map(sourcingEvaluationDeliveryId);
  if (
    identities.some((identity) => identity === null) ||
    new Set(identities).size !== identities.length
  )
    return refused;

  let raw: unknown;
  try {
    raw = await steps.run(
      `reserve-sourcing-evaluation-page-${page}`,
      async () =>
        Promise.all(
          exactTargets.map(async (target) => {
            try {
              return await store.reserveSourcingEvaluationDelivery(target);
            } catch {
              return { outcome: "unavailable" as const };
            }
          }),
        ),
    );
  } catch {
    return refused;
  }
  if (!Array.isArray(raw) || raw.length !== exactTargets.length) return refused;

  const outcomes: SourcingEvaluationDeliveryOutcome[] = [];
  const accepted: SourcingEvaluationDeliveryTarget[] = [];
  const acceptedIndexes: number[] = [];
  for (let index = 0; index < exactTargets.length; index += 1) {
    const requestedTarget = exactTargets[index];
    const reserved = parseReserveSourcingEvaluationDeliveryResult(raw[index]);
    if (requestedTarget === undefined || reserved === null) {
      outcomes.push("unavailable");
      continue;
    }
    if (reserved.outcome !== "reserved") {
      outcomes.push(reserved.outcome);
      continue;
    }
    if (!sameTarget(reserved.reservation, requestedTarget)) {
      outcomes.push("unavailable");
      continue;
    }
    const event = transportEvent(reserved.reservation);
    const identity = identities[index];
    if (event === null || identity === null || identity === undefined) {
      outcomes.push("unavailable");
      continue;
    }
    try {
      await steps.sendEvent(`send-${identity}`, event);
      accepted.push(reserved.reservation);
      acceptedIndexes.push(index);
      outcomes.push("accepted_ack_unknown");
    } catch {
      outcomes.push("unavailable");
    }
  }
  if (accepted.length === 0) return outcomes;

  const acknowledgements = await steps
    .run(`acknowledge-sourcing-evaluation-page-${page}`, async () =>
      Promise.all(
        accepted.map(async (target) => {
          try {
            return await store.acknowledgeSourcingEvaluationDelivery(target);
          } catch {
            return null;
          }
        }),
      ),
    )
    .catch(() => null);
  if (!Array.isArray(acknowledgements)) return outcomes;
  for (let index = 0; index < acknowledgements.length; index += 1) {
    const parsed = parseAcknowledgeSourcingEvaluationDeliveryResult(
      acknowledgements[index],
    );
    const outcomeIndex = acceptedIndexes[index];
    if (parsed === null || outcomeIndex === undefined) continue;
    outcomes[outcomeIndex] =
      parsed.outcome === "stale" ? "stale" : "acknowledged";
  }
  return outcomes;
}
