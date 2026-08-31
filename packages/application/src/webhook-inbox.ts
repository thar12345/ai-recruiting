import {
  decideWebhookProcessing,
  planWebhookFailure,
  type WebhookFailurePlan,
} from "@provena/domain";

import type { OperatorAlertPort } from "./operator-alerts.ts";

/**
 * Webhook ingress and processing, split at the point where the delivery becomes
 * durable.
 *
 * `acceptWebhookDelivery` is what an HTTP route runs. It verifies nothing itself
 * — signature checking needs the raw bytes and belongs to the route — but it
 * refuses anything the route has not already authenticated, and its port commits
 * the inbox row and the outbox row in one database command. Processing happens
 * afterwards, from the stored row, so a provider's acknowledgment deadline never
 * depends on how long a mutation takes.
 */

export type AcceptWebhookDeliveryCommand = Readonly<{
  correlationId: string;
  /**
   * A digest of immutable envelope fields plus the raw-body checksum, used when
   * the provider supplies no delivery ID. Instantly documents no HMAC and no
   * delivery identifier, so this is the expected path for it.
   */
  dedupeKey: string | null;
  eventType: string;
  /** The provider's own delivery ID when it supplies one. */
  externalEventId: string | null;
  /** The raw provider payload. Stored; never logged and never put in an event. */
  payload: unknown;
  payloadSha256: string;
  provider: string;
  providerConnectionId: string;
  receivedAt: Date;
  retentionExpiresAt: Date;
  /**
   * When the route verified the signature or configured authorization. Null
   * means unauthenticated, and an unauthenticated delivery may never authorize a
   * mutation.
   */
  signatureVerifiedAt: Date | null;
}>;

export type WebhookAcceptPortResult =
  | Readonly<{
      outboxEventId: string;
      outcome: "accepted";
      webhookInboxId: string;
    }>
  | Readonly<{
      /** The delivery was already accepted. The original outcome is returned. */
      outcome: "duplicate";
      webhookInboxId: string;
    }>;

export type ClaimedWebhookDelivery = Readonly<{
  attemptCount: number;
  claimToken: string;
  eventType: string;
  id: string;
  payload: unknown;
  provider: string;
  providerConnectionId: string;
}>;

export type WebhookFinalizationOutcome = "claim_lost" | "finalized";

export interface WebhookInboxPort {
  /**
   * Commit the inbox row and its outbox wake in one database command. Both, or
   * neither: an accepted delivery that never enqueues its processing is a silent
   * loss, and an outbox row without its payload is unprocessable.
   */
  readonly accept: (
    command: AcceptWebhookDeliveryCommand,
  ) => Promise<WebhookAcceptPortResult>;
  readonly claim: (
    request: Readonly<{
      batchSize: number;
      claimToken: string;
      leaseSeconds: number;
      now: Date;
      workerId: string;
    }>,
  ) => Promise<readonly ClaimedWebhookDelivery[]>;
  readonly markProcessed: (
    request: Readonly<{ claimToken: string; id: string; now: Date }>,
  ) => Promise<WebhookFinalizationOutcome>;
  readonly recordFailure: (
    request: Readonly<{
      claimToken: string;
      errorCode: string;
      id: string;
      now: Date;
      plan: WebhookFailurePlan;
    }>,
  ) => Promise<WebhookFinalizationOutcome>;
}

export type AcceptWebhookDeliveryResult =
  | Readonly<{
      outboxEventId: string;
      outcome: "accepted";
      webhookInboxId: string;
    }>
  | Readonly<{ outcome: "duplicate"; webhookInboxId: string }>
  | Readonly<{
      outcome: "rejected";
      reasonCode:
        | "webhook_delivery_identity_ambiguous"
        | "webhook_delivery_unauthenticated";
    }>;

/**
 * Land one delivery durably. Returning `duplicate` rather than re-running the
 * effect is what makes an at-least-once provider safe: Instantly and HeyReach
 * both redeliver, and neither offers a way to tell a redelivery apart from a new
 * event other than its identity.
 */
export async function acceptWebhookDelivery(
  ports: Readonly<{ inbox: WebhookInboxPort }>,
  command: AcceptWebhookDeliveryCommand,
): Promise<AcceptWebhookDeliveryResult> {
  if (command.signatureVerifiedAt === null) {
    return Object.freeze({
      outcome: "rejected",
      reasonCode: "webhook_delivery_unauthenticated",
    });
  }

  const identifiers = [command.externalEventId, command.dedupeKey].filter(
    (value) => value !== null,
  );
  if (identifiers.length !== 1) {
    return Object.freeze({
      outcome: "rejected",
      reasonCode: "webhook_delivery_identity_ambiguous",
    });
  }

  const accepted = await ports.inbox.accept(command);
  return accepted.outcome === "accepted"
    ? Object.freeze({
        outboxEventId: accepted.outboxEventId,
        outcome: "accepted",
        webhookInboxId: accepted.webhookInboxId,
      })
    : Object.freeze({
        outcome: "duplicate",
        webhookInboxId: accepted.webhookInboxId,
      });
}

export type WebhookInspection =
  | Readonly<{
      /** The newest observation already applied for the same resource. */
      appliedWatermarkAt: Date | null;
      kind: "known";
      /** The provider's own timestamp for this observation. */
      observedAt: Date;
    }>
  | Readonly<{ errorCode: string; kind: "invalid_payload" }>
  | Readonly<{ kind: "unknown_event_type" }>;

export type WebhookApplyOutcome =
  | Readonly<{ outcome: "applied" }>
  | Readonly<{ errorCode: string; outcome: "rejected"; permanent: boolean }>;

export interface WebhookEventRouterPort {
  /**
   * Parse and classify a stored delivery without mutating anything, so that the
   * ordering and unknown-type decisions are made before any state changes.
   */
  readonly inspect: (
    delivery: ClaimedWebhookDelivery,
  ) => Promise<WebhookInspection>;
  readonly apply: (
    delivery: ClaimedWebhookDelivery,
  ) => Promise<WebhookApplyOutcome>;
}

export type ProcessWebhookDeliveryResult = Readonly<{
  outcome:
    | "accepted_without_state_change"
    | "applied"
    | "claim_lost"
    | "dead_lettered"
    | "retry_scheduled"
    | "skipped_superseded";
  reasonCode: string | null;
  webhookInboxId: string;
}>;

type ProcessPorts = Readonly<{
  alerts: OperatorAlertPort;
  inbox: WebhookInboxPort;
  router: WebhookEventRouterPort;
}>;

function processed(
  delivery: ClaimedWebhookDelivery,
  outcome: ProcessWebhookDeliveryResult["outcome"],
  reasonCode: string | null = null,
): ProcessWebhookDeliveryResult {
  return Object.freeze({ outcome, reasonCode, webhookInboxId: delivery.id });
}

async function finalizeSuccess(
  ports: ProcessPorts,
  delivery: ClaimedWebhookDelivery,
  outcome: ProcessWebhookDeliveryResult["outcome"],
  now: Date,
  reasonCode: string | null = null,
): Promise<ProcessWebhookDeliveryResult> {
  const finalization = await ports.inbox.markProcessed({
    claimToken: delivery.claimToken,
    id: delivery.id,
    now,
  });
  return finalization === "claim_lost"
    ? processed(delivery, "claim_lost", "webhook_claim_lost")
    : processed(delivery, outcome, reasonCode);
}

async function finalizeFailure(
  ports: ProcessPorts,
  delivery: ClaimedWebhookDelivery,
  errorCode: string,
  permanent: boolean,
  now: Date,
): Promise<ProcessWebhookDeliveryResult> {
  const plan = planWebhookFailure(
    delivery.attemptCount,
    Object.freeze({ errorCode, permanent }),
    now,
  );

  const finalization = await ports.inbox.recordFailure({
    claimToken: delivery.claimToken,
    errorCode,
    id: delivery.id,
    now,
    plan,
  });

  if (finalization === "claim_lost") {
    return processed(delivery, "claim_lost", "webhook_claim_lost");
  }

  if (plan.decision === "dead_letter") {
    await ports.alerts.raise({
      dedupeKey: `webhook_inbox:${delivery.id}`,
      reasonCode: plan.reason,
      subjectId: delivery.id,
      subjectType: "webhook_inbox",
      type: "provider_failure",
    });
    return processed(delivery, "dead_lettered", plan.reason);
  }

  return processed(delivery, "retry_scheduled", errorCode);
}

/**
 * Process one claimed delivery.
 *
 * An event type this version does not handle completes without touching state
 * and raises one operator task per provider and type. A provider adding an event
 * must not look like an outage, and guessing at its meaning would be worse than
 * ignoring it.
 */
export async function processWebhookDelivery(
  ports: ProcessPorts,
  delivery: ClaimedWebhookDelivery,
  now: Date,
): Promise<ProcessWebhookDeliveryResult> {
  const inspection = await ports.router.inspect(delivery);

  if (inspection.kind === "invalid_payload") {
    return finalizeFailure(ports, delivery, inspection.errorCode, true, now);
  }

  const decision = decideWebhookProcessing(inspection.kind === "known", {
    appliedWatermarkAt:
      inspection.kind === "known" ? inspection.appliedWatermarkAt : null,
    observedAt: inspection.kind === "known" ? inspection.observedAt : now,
  });

  if (decision.decision === "accept_without_state_change") {
    await ports.alerts.raise({
      dedupeKey: `webhook_unknown_event_type:${delivery.providerConnectionId}:${delivery.eventType}`,
      reasonCode: decision.reasonCode,
      subjectId: delivery.id,
      subjectType: "webhook_inbox",
      type: "provider_failure",
    });
    return finalizeSuccess(
      ports,
      delivery,
      "accepted_without_state_change",
      now,
      decision.reasonCode,
    );
  }

  if (decision.decision === "skip_superseded") {
    return finalizeSuccess(ports, delivery, "skipped_superseded", now);
  }

  let applied: WebhookApplyOutcome;
  try {
    applied = await ports.router.apply(delivery);
  } catch {
    // A thrown handler may carry provider detail in its message, so it becomes
    // an opaque retryable class rather than a logged error object.
    return finalizeFailure(
      ports,
      delivery,
      "webhook_handler_failed",
      false,
      now,
    );
  }

  return applied.outcome === "applied"
    ? finalizeSuccess(ports, delivery, "applied", now)
    : finalizeFailure(
        ports,
        delivery,
        applied.errorCode,
        applied.permanent,
        now,
      );
}
