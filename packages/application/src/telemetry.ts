import type { ProviderEffectFingerprint } from "@provena/domain";

import type {
  ClaimedOutboxEvent,
  OutboxDispatchOutcome,
} from "./outbox-dispatch.ts";
import type { ExecuteProviderEffectResult } from "./provider-effects.ts";
import {
  describeSyncWrite,
  type InboxWarmupWrite,
  type ObservationResult,
} from "./sending-sync-store.ts";
import type { RunSourcingChatTurnResult } from "./sourcing-chat-turn.ts";
import type { SendingSyncCounts } from "./sync-sending-infrastructure.ts";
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
    outcome: result.outcome,
    provider: fingerprint.provider,
    reason_code: result.outcome === "ambiguous" ? result.reasonCode : null,
    replayed:
      result.outcome === "accepted" || result.outcome === "confirmed"
        ? String(result.replayed)
        : null,
    state: result.state,
    subject_id: fingerprint.subjectId,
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

export function sendingSyncObservationTelemetry(
  write: InboxWarmupWrite,
  result: ObservationResult,
): TelemetryRecord {
  const description = describeSyncWrite(write);
  return Object.freeze({
    domain_status: result.domainStatus,
    health_status: description.healthStatus,
    inbox_status: result.inboxStatus,
    observed_at: description.observedAt,
    provider_reported_daily_cap: description.providerReportedDailyCap,
    sending_inbox_id: description.sendingInboxId,
    setup_pending: String(description.setupPending),
    slow_ramp_enabled: String(description.slowRampEnabled),
    warmup_health_score: description.warmupHealthScore,
    warmup_inbox_count: description.warmupInboxCount,
    warmup_sent_count: description.warmupSentCount,
    warmup_started_at: description.warmupStartedAt,
    warmup_status: description.warmupStatus,
  });
}

export function sendingSyncRunTelemetry(
  correlationId: string,
  counts: SendingSyncCounts,
): TelemetryRecord {
  return Object.freeze({
    ambiguous_count: counts.ambiguous,
    configured_count: counts.configured,
    correlation_id: correlationId,
    failed_count: counts.failed,
    identity_patched_count: counts.identityPatched,
    listed_count: counts.listed,
    observed_count: counts.observed,
    probed_count: counts.probed,
    skipped_count: counts.skipped,
  });
}

/**
 * One terminal sourcing chat turn failure: the correlation id, the job/turn
 * this attempt claimed, its closed error code and (when the adapter or
 * `runSourcingChatTurn` named one) its closed failure reason, the tool call
 * count and how long the attempt took. Never the Member's message, a Brain
 * line, the model's reply, or a fragment of the rejected spec -- those never
 * leave `app.ai_runs.error_detail`/`output_json`.
 */
export function sourcingChatTurnFailureTelemetry(
  correlationId: string,
  result: RunSourcingChatTurnResult,
  elapsedMs: number,
): TelemetryRecord {
  return Object.freeze({
    correlation_id: correlationId,
    elapsed_ms: Math.max(0, Math.round(elapsedMs)),
    error_code: result.errorCode,
    job_id: result.jobId,
    reason: result.failureReason,
    repair_rounds: result.repairRoundUsed ? 1 : 0,
    tool_call_count: result.toolCallCount,
    turn_id: result.turnId,
  });
}

/**
 * A turn whose adapter spent its one repair round and still finished: the
 * correlation id, the job/turn, the closed outcome and the tool call count.
 * Content-free like the failure record -- it never carries the rejected
 * issues or either answer.
 */
export function sourcingChatTurnRepairTelemetry(
  correlationId: string,
  result: RunSourcingChatTurnResult,
  elapsedMs: number,
): TelemetryRecord {
  return Object.freeze({
    correlation_id: correlationId,
    elapsed_ms: Math.max(0, Math.round(elapsedMs)),
    job_id: result.jobId,
    outcome: result.outcome,
    tool_call_count: result.toolCallCount,
    turn_id: result.turnId,
  });
}
