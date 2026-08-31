import type { ProviderEffectFingerprint } from "@provena/domain";

import type {
  ClaimedOutboxEvent,
  OutboxDispatchOutcome,
} from "./outbox-dispatch.ts";
import type { ExecuteProviderEffectResult } from "./provider-effects.ts";
import type {
  ClaimedWebhookDelivery,
  ProcessWebhookDeliveryResult,
} from "./webhook-inbox.ts";

/**
 * The log and trace projections for durable dispatch.
 *
 * They exist as functions rather than as call sites building objects inline
 * because that is the only way the "no personal data in logs" rule becomes
 * testable: there is one place per surface that decides which fields are
 * emitted, and a canary asserts over its output using fixtures seeded with
 * values that would match if they leaked.
 *
 * The permitted field set is the one the integration dossier lists: internal
 * durable IDs, provider and operation, the provider's own resource ID, an error
 * class, attempt counts, and the reconciliation result. Names, addresses,
 * profile URLs, message bodies, raw payloads, and credentials are not on it.
 */
export type TelemetryRecord = Readonly<Record<string, number | string | null>>;

export function outboxDispatchTelemetry(
  event: ClaimedOutboxEvent,
  outcome: OutboxDispatchOutcome,
): TelemetryRecord {
  return Object.freeze({
    attempt: event.attemptCount,
    error_code: outcome.reasonCode,
    event_type: event.eventType,
    outbox_event_id: event.id,
    outcome: outcome.outcome,
    payload_schema_version: event.payloadSchemaVersion,
  });
}

export function providerEffectTelemetry(
  fingerprint: ProviderEffectFingerprint,
  result: ExecuteProviderEffectResult,
): TelemetryRecord {
  return Object.freeze({
    effect_name: fingerprint.effectName,
    error_code: result.outcome === "failed" ? result.errorCode : null,
    error_kind: result.outcome === "failed" ? result.kind : null,
    external_resource_id:
      result.outcome === "accepted" || result.outcome === "confirmed"
        ? result.externalId
        : null,
    outbox_event_id: fingerprint.outboxEventId,
    outcome: result.outcome,
    provider: fingerprint.provider,
    reason_code: result.outcome === "ambiguous" ? result.reasonCode : null,
    replayed:
      result.outcome === "accepted" || result.outcome === "confirmed"
        ? String(result.replayed)
        : null,
    state: result.state,
  });
}

export function webhookDeliveryTelemetry(
  delivery: ClaimedWebhookDelivery,
  result: ProcessWebhookDeliveryResult,
): TelemetryRecord {
  return Object.freeze({
    attempt: delivery.attemptCount,
    event_type: delivery.eventType,
    outcome: result.outcome,
    provider: delivery.provider,
    provider_connection_id: delivery.providerConnectionId,
    reason_code: result.reasonCode,
    webhook_inbox_id: delivery.id,
  });
}
