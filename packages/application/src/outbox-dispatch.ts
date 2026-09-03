import {
  validateOutboxEvent,
  type OutboxEventEnvelope,
} from "@provena/contracts";
import {
  planOutboxFailure,
  type OutboxFailurePlan,
  type OutboxWorkloadLane,
} from "@provena/domain";

import type { OperatorAlertPort } from "./operator-alerts.ts";

/**
 * The dispatcher half of ADR 0005. A business command appends its intent to
 * `app.outbox_events` inside the transaction that makes the change; this reads
 * those rows out of band and publishes them.
 *
 * Two properties are worth stating because they are the ones a plausible-looking
 * rewrite loses. Publication is marked per row and only after the send is
 * accepted, never for a batch, because a batch mark turns one publisher failure
 * into a silent loss of every other row's intent. And a row's fate on failure is
 * decided by `planOutboxFailure` rather than here, so the schedule, the attempt
 * budget, and the eligibility window stay one reviewed table.
 */

export type ClaimedOutboxEvent = Readonly<{
  attemptCount: number;
  claimToken: string;
  eventType: string;
  firstEligibleAt: Date;
  id: string;
  leaseExpiresAt: Date;
  payload: unknown;
  payloadSchemaVersion: number;
}>;

export type OutboxFinalizationOutcome = "claim_lost" | "finalized";

export interface OutboxDispatchPort {
  /**
   * Claim eligible rows under a lease. The adapter uses
   * `FOR UPDATE SKIP LOCKED` so two dispatchers never claim one row, which is
   * what makes concurrent dispatch of the same intent impossible.
   *
   * `eventTypes` is the non-empty list of registered names the caller will
   * validate and publish; rows outside it are never claimed. The database
   * adapter cannot read the contracts registry itself, so the caller passes it.
   */
  readonly claim: (
    request: Readonly<{
      batchSize: number;
      claimToken: string;
      eventTypes: readonly string[];
      leaseSeconds: number;
      now: Date;
      workerId: string;
    }>,
  ) => Promise<readonly ClaimedOutboxEvent[]>;
  readonly markPublished: (
    request: Readonly<{
      claimToken: string;
      externalEventId: string;
      id: string;
      now: Date;
    }>,
  ) => Promise<OutboxFinalizationOutcome>;
  readonly recordFailure: (
    request: Readonly<{
      claimToken: string;
      errorCode: string;
      id: string;
      now: Date;
      plan: OutboxFailurePlan;
    }>,
  ) => Promise<OutboxFinalizationOutcome>;
}

export type PublishOutcome =
  | Readonly<{ externalEventId: string; outcome: "accepted" }>
  | Readonly<{ errorCode: string; outcome: "rejected"; permanent: boolean }>;

export interface OutboxEventPublisherPort {
  /**
   * Publish one event. `externalEventId` is the outbox row's own UUID, so a
   * duplicate send after a lost acknowledgment is deduplicated by the platform
   * for 24 hours — helpful, but never authoritative, which is why the consumer
   * still keeps its own idempotency record.
   */
  readonly publish: (
    request: Readonly<{
      envelope: OutboxEventEnvelope;
      eventName: string;
      externalEventId: string;
      lane: OutboxWorkloadLane;
    }>,
  ) => Promise<PublishOutcome>;
}

export type OutboxDispatchOutcome = Readonly<{
  eventId: string;
  /** The row's stored `event_type`: a registry name, or the unknown one it was dead-lettered for. */
  eventType: string;
  outcome: "claim_lost" | "dead_lettered" | "published" | "retry_scheduled";
  reasonCode: string | null;
}>;

export type DispatchOutboxBatchCommand = Readonly<{
  batchSize: number;
  claimToken: string;
  /** Registered event names this dispatcher may claim; see the claim port. */
  eventTypes: readonly string[];
  leaseSeconds: number;
  now: Date;
  workerId: string;
}>;

export type DispatchOutboxBatchResult = Readonly<{
  outcomes: readonly OutboxDispatchOutcome[];
}>;

type DispatchPorts = Readonly<{
  alerts: OperatorAlertPort;
  dispatch: OutboxDispatchPort;
  publisher: OutboxEventPublisherPort;
}>;

function outcome(
  event: ClaimedOutboxEvent,
  value: OutboxDispatchOutcome["outcome"],
  reasonCode: string | null = null,
): OutboxDispatchOutcome {
  return Object.freeze({
    eventId: event.id,
    eventType: event.eventType,
    outcome: value,
    reasonCode,
  });
}

async function finalizeFailure(
  ports: DispatchPorts,
  event: ClaimedOutboxEvent,
  errorCode: string,
  permanent: boolean,
  now: Date,
): Promise<OutboxDispatchOutcome> {
  const plan = planOutboxFailure({
    attemptCount: event.attemptCount,
    eventId: event.id,
    failure: Object.freeze({ errorCode, permanent }),
    firstEligibleAt: event.firstEligibleAt,
    now,
  });

  const finalization = await ports.dispatch.recordFailure({
    claimToken: event.claimToken,
    errorCode,
    id: event.id,
    now,
    plan,
  });

  if (finalization === "claim_lost") {
    return outcome(event, "claim_lost", errorCode);
  }

  if (plan.decision === "dead_letter") {
    await ports.alerts.raise({
      dedupeKey: `outbox_event:${event.id}`,
      reasonCode: plan.reason,
      subjectId: event.id,
      subjectType: "outbox_event",
      type: "provider_failure",
    });
    return outcome(event, "dead_lettered", plan.reason);
  }

  return outcome(event, "retry_scheduled", errorCode);
}

async function dispatchOne(
  ports: DispatchPorts,
  event: ClaimedOutboxEvent,
  now: Date,
): Promise<OutboxDispatchOutcome> {
  const validated = validateOutboxEvent(
    event.eventType,
    event.payloadSchemaVersion,
    event.payload,
  );

  if (!validated.ok) {
    return finalizeFailure(ports, event, validated.error.code, true, now);
  }

  let published: PublishOutcome;
  try {
    published = await ports.publisher.publish({
      envelope: validated.value.envelope,
      eventName: validated.value.eventName,
      externalEventId: event.id,
      lane: validated.value.lane,
    });
  } catch {
    // The publisher's own failure mode is unknown here, and its message may
    // carry provider detail, so it becomes an opaque retryable class.
    return finalizeFailure(ports, event, "publisher_unavailable", false, now);
  }

  if (published.outcome === "rejected") {
    return finalizeFailure(
      ports,
      event,
      published.errorCode,
      published.permanent,
      now,
    );
  }

  const finalization = await ports.dispatch.markPublished({
    claimToken: event.claimToken,
    externalEventId: published.externalEventId,
    id: event.id,
    now,
  });

  // The send was accepted but the acknowledgment was not recorded. The row stays
  // eligible and is sent again under the same event ID; that duplicate is the
  // cheap half of the trade ADR 0005 makes, and the consumer absorbs it.
  return finalization === "claim_lost"
    ? outcome(event, "claim_lost", "publication_acknowledgment_lost")
    : outcome(event, "published");
}

/**
 * Claim and publish one batch. Rows are handled one at a time and one row's
 * failure never abandons the rest of the batch's claims.
 */
export async function dispatchOutboxBatch(
  ports: DispatchPorts,
  command: DispatchOutboxBatchCommand,
): Promise<DispatchOutboxBatchResult> {
  const claimed = await ports.dispatch.claim({
    batchSize: command.batchSize,
    claimToken: command.claimToken,
    eventTypes: command.eventTypes,
    leaseSeconds: command.leaseSeconds,
    now: command.now,
    workerId: command.workerId,
  });

  const outcomes: OutboxDispatchOutcome[] = [];
  for (const event of claimed) {
    outcomes.push(await dispatchOne(ports, event, command.now));
  }

  return Object.freeze({ outcomes: Object.freeze(outcomes) });
}
