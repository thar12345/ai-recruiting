import { companyBrainGenerationRequestedEnvelopeSchema } from "@provena/contracts";
import { planOutboxFailure } from "@provena/domain";

import type { OperatorAlertPort } from "./operator-alerts.ts";
import type {
  OutboxEventPublisherPort,
  OutboxFinalizationOutcome,
} from "./outbox-dispatch.ts";

export const companyBrainOutboxEventType =
  "provena/company-brain.generate.requested.v1" as const;

export type ClaimedCompanyBrainOutboxEvent = Readonly<{
  attemptCount: number;
  claimToken: string;
  eventType: typeof companyBrainOutboxEventType;
  firstEligibleAt: Date;
  id: string;
  leaseExpiresAt: Date;
  payload: unknown;
  payloadSchemaVersion: number;
}>;

export type RecoveredCompanyBrainGeneration = Readonly<{
  jobId: string;
  outboxEventId: string | null;
  outcome: "dead_lettered" | "requeued_expired" | "requeued_preclaim";
}>;

/** The singleton A3 port has no caller-selected event list or generic fallback. */
export interface CompanyBrainOutboxDispatchPort {
  readonly claimCompanyBrainOutboxEvents: (
    request: Readonly<{
      batchSize: number;
      claimToken: string;
      leaseSeconds: 300;
      now: Date;
      workerId: string;
    }>,
  ) => Promise<readonly ClaimedCompanyBrainOutboxEvent[]>;
  readonly failCompanyBrainOutboxEvent: (
    request: Readonly<{
      claimToken: string;
      errorCode: string;
      id: string;
      now: Date;
      plan: ReturnType<typeof planOutboxFailure>;
    }>,
  ) => Promise<OutboxFinalizationOutcome>;
  readonly markCompanyBrainOutboxPublished: (
    request: Readonly<{
      claimToken: string;
      externalEventId: string;
      id: string;
      now: Date;
    }>,
  ) => Promise<OutboxFinalizationOutcome>;
  readonly recoverCompanyBrainGenerations: (
    batchSize: number,
  ) => Promise<readonly RecoveredCompanyBrainGeneration[]>;
}

export type CompanyBrainOutboxDispatchOutcome = Readonly<{
  eventId: string;
  outcome: "claim_lost" | "dead_lettered" | "published" | "retry_scheduled";
  reasonCode: string | null;
}>;

type Ports = Readonly<{
  alerts: OperatorAlertPort;
  dispatch: CompanyBrainOutboxDispatchPort;
  publisher: OutboxEventPublisherPort;
}>;

function outcome(
  eventId: string,
  value: CompanyBrainOutboxDispatchOutcome["outcome"],
  reasonCode: string | null = null,
): CompanyBrainOutboxDispatchOutcome {
  return Object.freeze({ eventId, outcome: value, reasonCode });
}

async function finalizeFailure(
  ports: Ports,
  event: ClaimedCompanyBrainOutboxEvent,
  errorCode: string,
  permanent: boolean,
  now: Date,
): Promise<CompanyBrainOutboxDispatchOutcome> {
  const plan = planOutboxFailure({
    attemptCount: event.attemptCount,
    eventId: event.id,
    failure: Object.freeze({ errorCode, permanent }),
    firstEligibleAt: event.firstEligibleAt,
    now,
  });
  const finalized = await ports.dispatch.failCompanyBrainOutboxEvent({
    claimToken: event.claimToken,
    errorCode,
    id: event.id,
    now,
    plan,
  });
  if (finalized === "claim_lost") {
    return outcome(event.id, "claim_lost", errorCode);
  }
  if (plan.decision === "dead_letter") {
    await ports.alerts.raise({
      dedupeKey: `outbox_event:${event.id}`,
      reasonCode: plan.reason,
      subjectId: event.id,
      subjectType: "outbox_event",
      type: "provider_failure",
    });
    return outcome(event.id, "dead_lettered", plan.reason);
  }
  return outcome(event.id, "retry_scheduled", errorCode);
}

async function dispatchOne(
  ports: Ports,
  event: ClaimedCompanyBrainOutboxEvent,
  now: Date,
): Promise<CompanyBrainOutboxDispatchOutcome> {
  const parsed = companyBrainGenerationRequestedEnvelopeSchema.safeParse(
    event.payload,
  );
  if (!parsed.success || event.payloadSchemaVersion !== 1) {
    return finalizeFailure(ports, event, "event_payload_invalid", true, now);
  }
  try {
    const published = await ports.publisher.publish({
      envelope: parsed.data,
      eventName: companyBrainOutboxEventType,
      externalEventId: event.id,
      lane: "bulk",
    });
    if (published.outcome === "rejected") {
      return finalizeFailure(
        ports,
        event,
        published.errorCode,
        published.permanent,
        now,
      );
    }
    const finalized = await ports.dispatch.markCompanyBrainOutboxPublished({
      claimToken: event.claimToken,
      externalEventId: published.externalEventId,
      id: event.id,
      now,
    });
    return finalized === "claim_lost"
      ? outcome(event.id, "claim_lost", "publication_acknowledgment_lost")
      : outcome(event.id, "published");
  } catch {
    return finalizeFailure(ports, event, "publisher_unavailable", false, now);
  }
}

export async function dispatchCompanyBrainOutboxBatch(
  ports: Ports,
  command: Readonly<{
    batchSize: number;
    claimToken: string;
    leaseSeconds: 300;
    now: Date;
    workerId: string;
  }>,
): Promise<
  Readonly<{ outcomes: readonly CompanyBrainOutboxDispatchOutcome[] }>
> {
  const claimed = await ports.dispatch.claimCompanyBrainOutboxEvents(command);
  const outcomes: CompanyBrainOutboxDispatchOutcome[] = [];
  for (const event of claimed) {
    outcomes.push(await dispatchOne(ports, event, command.now));
  }
  return Object.freeze({ outcomes: Object.freeze(outcomes) });
}
