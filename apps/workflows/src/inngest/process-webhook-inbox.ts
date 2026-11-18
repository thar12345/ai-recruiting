import { randomUUID } from "node:crypto";

import {
  applyHardBounceObservation,
  createSendConfirmationHandler,
  createSequenceCompletionHandler,
  createStopEchoHandler,
  createSendingObservationRouter,
  reduceInboundObservation,
  type ContactInvalidationStore,
  type OperatorAlertPort,
  type ProcessWebhookDeliveryResult,
  type SendingFactHandler,
  type SendingFactStore,
  type TelemetryRecord,
  webhookDeliveryTelemetry,
} from "@provena/application";
import {
  parseInstantlyWebhookPayload,
  webhookProcessRequestedEnvelopeSchema,
} from "@provena/contracts";
import {
  deriveInstantlyDeliveryKey,
  planWebhookFailure,
} from "@provena/domain";
import { normalizeReplyContent } from "@provena/integrations/outreach/reply-content";
import type {
  ClaimedSendingWebhook,
  SendingWebhookStore,
  SendingReplyStore,
} from "@provena/database";
import { cron, NonRetriableError, type Inngest } from "inngest";

import { workflowsLogger } from "../observability";

const processRequestedEventName = "provena/webhook.process.requested.v1";
const processRequestedTrigger = Object.freeze({
  event: processRequestedEventName,
});
const claimBatchSize = 10;
const claimLeaseSeconds = 300;
const workerId = "process-webhook-inbox-v1";

export const processWebhookInboxRetries = 8;
export const processWebhookInboxConcurrency = 4;

/**
 * A completion normally waits minutes for its final send to be attributed.
 * After a day the evidence is not coming on its own, and the lead stays "In
 * sequence" with nothing else to show for it, so an operator is told. A paused
 * or stopped enrollment is held on purpose and raises nothing. Requiring an
 * hour of five-minute reclaims keeps a backlog drained after a processing
 * outage from alerting on its first claim. Finalizing the delivery closes the
 * task in `private.finalize_webhook_delivery`.
 */
const stalledCompletionAfterMs = 24 * 60 * 60_000;
const stalledCompletionMinimumClaims = 12;
const stalledCompletionReasonCode = "sending_completion_evidence_stalled";
const stalledCompletionReasons: ReadonlySet<string> = new Set([
  "sending_completion_final_step_evidence_unsupported",
  "sending_completion_refused_final_step_evidence_unsupported",
]);

export type ProcessWebhookInboxSummary = Readonly<{
  applied: number;
  claimLost: number;
  deadLettered: number;
  informational: number;
  pendingConsumer: number;
  retried: number;
  unknown: number;
  unmatched: number;
}>;

export interface ProcessWebhookInboxDependencies {
  readonly claimToken: () => string;
  readonly now: () => Date;
}

export interface ProcessWebhookInboxTelemetry {
  readonly record: (fields: TelemetryRecord) => void;
}

export type ProcessWebhookInboxDatabase = SendingWebhookStore &
  Omit<SendingReplyStore, "markObservationApplied"> &
  ContactInvalidationStore &
  OperatorAlertPort &
  SendingFactStore;

const productionDependencies: ProcessWebhookInboxDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

const productionTelemetry: ProcessWebhookInboxTelemetry = Object.freeze({
  record: (fields: TelemetryRecord) =>
    workflowsLogger.info(fields, "sending_webhook_delivery"),
});

type DeliveryResult = Readonly<{
  reasonCode: string | null;
  summary: keyof ProcessWebhookInboxSummary;
}>;

function emptySummary(): ProcessWebhookInboxSummary {
  return {
    applied: 0,
    claimLost: 0,
    deadLettered: 0,
    informational: 0,
    pendingConsumer: 0,
    retried: 0,
    unknown: 0,
    unmatched: 0,
  };
}

type MutableSummary = {
  -readonly [
    Key in keyof ProcessWebhookInboxSummary
  ]: ProcessWebhookInboxSummary[Key];
};

async function failDelivery(
  database: ProcessWebhookInboxDatabase,
  delivery: ClaimedSendingWebhook,
  now: Date,
  errorCode: string,
  permanent: boolean,
): Promise<"claim_lost" | "dead_lettered" | "retried"> {
  // The SQL claim increments before returning. The domain planner accepts the
  // number of already-failed attempts, so subtract the in-flight one.
  const plan = planWebhookFailure(
    Math.max(0, delivery.attemptCount - 1),
    { errorCode, permanent },
    now,
  );
  if (plan.decision === "dead_letter") {
    // Open the idempotent task before clearing the claim. If task persistence
    // fails, recovery can reclaim the delivery; the inverse ordering could
    // leave a dead-lettered row with no remaining path to alert an operator.
    await database.raise({
      dedupeKey: `webhook_inbox:${delivery.id}`,
      reasonCode: permanent ? errorCode : plan.reason,
      subjectId: delivery.id,
      subjectType: "webhook_inbox",
      type: "provider_failure",
    });
  }
  const recorded = await database.recordSendingWebhookFailure({
    claimToken: delivery.claimToken,
    deadLetter: plan.decision === "dead_letter",
    errorCode,
    id: delivery.id,
    nextAttemptAt: plan.decision === "retry" ? plan.nextAttemptAt : null,
    now,
  });
  if (recorded === "claim_lost") return "claim_lost";
  if (plan.decision === "retry") return "retried";
  return "dead_lettered";
}

async function processOne(
  database: ProcessWebhookInboxDatabase,
  delivery: ClaimedSendingWebhook,
  now: Date,
  handlers: ReadonlyMap<string, SendingFactHandler>,
): Promise<DeliveryResult> {
  const parsed = parseInstantlyWebhookPayload(delivery.payload);
  if (!parsed.ok || parsed.value.eventType !== delivery.eventType) {
    const outcome = await failDelivery(
      database,
      delivery,
      now,
      "invalid_webhook_payload",
      true,
    );
    return {
      reasonCode: "invalid_webhook_payload",
      summary: outcome === "claim_lost" ? "claimLost" : "deadLettered",
    };
  }

  const evidenceSha256 = await deriveInstantlyDeliveryKey(parsed.value);
  const providerResource =
    parsed.value.providerEmailId !== null
      ? { id: parsed.value.providerEmailId, type: "email" as const }
      : parsed.value.providerCampaignId !== null
        ? { id: parsed.value.providerCampaignId, type: "campaign" as const }
        : { id: null, type: null };

  if (parsed.value.eventType === "reply_received") {
    const reply = normalizeReplyContent(
      parsed.value.replyText,
      parsed.value.replyHtml,
    );
    const reduced = await reduceInboundObservation(
      {
        alerts: database,
        identity: { findEnrollment: database.findSendingEnrollment },
        replies: {
          bindConversationThread: database.bindConversationThread,
          ensureConversation: database.ensureConversation,
          markObservationApplied: database.markObservationApplied,
          recordReply: database.recordReply,
        },
        store: {
          recordInboundObservation: ({
            deliveryId,
            resourceCreatedAt: _resourceCreatedAt,
            source: _source,
            ...request
          }) => {
            void _resourceCreatedAt;
            void _source;
            if (deliveryId === null)
              throw new Error("webhook_delivery_id_missing");
            return database.recordSendingObservation({
              ...request,
              webhookInboxId: deliveryId,
            });
          },
          recordReplyContent: database.recordReplyContent,
          recordUnattributedInbound: database.recordUnattributedInbound,
        },
      },
      {
        correlationId: delivery.correlationId,
        deliveryId: delivery.id,
        envelope: parsed.value,
        evidenceSha256,
        now,
        providerConnectionId: delivery.providerConnectionId,
        providerLeadId: null,
        providerResourceId: providerResource.id,
        providerResourceType: providerResource.type,
        providerWorkspaceId: delivery.providerWorkspaceId,
        resourceCreatedAt: delivery.receivedAt,
        reply: {
          bodyText: reply.bodyText,
          contentUnavailable: reply.contentUnavailable,
          externalMessageId: parsed.value.providerEmailId,
          externalThreadId: parsed.value.providerThreadId,
          subject: parsed.value.replySubject,
        },
        source: "webhook",
      },
    );
    if (reduced.outcome === "rejected") {
      const failed = await failDelivery(
        database,
        delivery,
        now,
        reduced.errorCode,
        reduced.permanent,
      );
      return {
        reasonCode: reduced.errorCode,
        summary:
          failed === "claim_lost"
            ? "claimLost"
            : failed === "dead_lettered"
              ? "deadLettered"
              : "retried",
      };
    }
    if (reduced.outcome === "incomplete") {
      return { reasonCode: reduced.errorCode, summary: "pendingConsumer" };
    }
    const inboxOutcome =
      reduced.outcome === "ignored"
        ? "informational"
        : reduced.outcome === "durably_unresolved"
          ? "unmatched"
          : "applied";
    const finalized = await database.finalizeSendingWebhook({
      claimToken: delivery.claimToken,
      id: delivery.id,
      now,
      outcome: inboxOutcome,
    });
    if (finalized === "claim_lost") {
      return { reasonCode: "webhook_claim_lost", summary: "claimLost" };
    }
    if (reduced.outcome === "ignored")
      return { reasonCode: null, summary: "informational" };
    return reduced.outcome === "durably_unresolved"
      ? {
          reasonCode: reduced.reasonCode ?? "sending_identity_unmatched",
          summary: "unmatched",
        }
      : { reasonCode: null, summary: "applied" };
  }

  const router = createSendingObservationRouter({
    findEnrollment: database.findSendingEnrollment,
  });
  const route = await router.route(parsed.value, {
    providerConnectionId: delivery.providerConnectionId,
    providerWorkspaceId: delivery.providerWorkspaceId,
  });
  const observation = await database.recordSendingObservation({
    conflictReason:
      route.associationState === "conflict" ? route.reasonCode : null,
    correlationId: delivery.correlationId,
    evidenceSha256,
    kind: route.kind,
    observedLeadEmail: parsed.value.leadEmail,
    observedMailboxAddress: parsed.value.mailboxAddress,
    observedProviderCampaignId: parsed.value.providerCampaignId,
    observedProvenaEnrollmentId: parsed.value.provenaEnrollmentId,
    occurredAt: parsed.value.occurredAt,
    providerConnectionId: delivery.providerConnectionId,
    providerResourceId: providerResource.id,
    providerResourceType: providerResource.type,
    replyContent: null,
    sequenceEnrollmentId: route.sequenceEnrollmentId,
    stepOrdinal: parsed.value.stepOrdinal,
    webhookInboxId: delivery.id,
  });

  if (observation.outcome === "ignored") {
    const finalized = await database.finalizeSendingWebhook({
      claimToken: delivery.claimToken,
      id: delivery.id,
      now,
      outcome: "informational",
    });
    return finalized === "claim_lost"
      ? { reasonCode: "webhook_claim_lost", summary: "claimLost" }
      : { reasonCode: null, summary: "informational" };
  }

  let pendingReason: string | null = null;

  const usesDedicatedReducer =
    route.kind === "reply" ||
    route.kind === "unattributed_inbound" ||
    route.kind === "hard_bounce";
  const handler = usesDedicatedReducer ? undefined : handlers.get(route.kind);
  if (
    route.kind !== "hard_bounce" &&
    handler !== undefined &&
    route.match !== null &&
    observation.applicationState !== "not_applicable"
  ) {
    const reduced = await handler.applyMatched({
      correlationId: delivery.correlationId,
      envelope: parsed.value,
      match: route.match,
      observationId: observation.observationId,
      observationState: observation.applicationState,
      processedAt: now,
    });
    if (reduced.outcome === "rejected") {
      const failed = await failDelivery(
        database,
        delivery,
        now,
        reduced.errorCode,
        reduced.permanent,
      );
      return {
        reasonCode: reduced.errorCode,
        summary:
          failed === "claim_lost"
            ? "claimLost"
            : failed === "dead_lettered"
              ? "deadLettered"
              : "retried",
      };
    }
    if (reduced.outcome === "pending_consumer") {
      pendingReason = reduced.reasonCode;
    }
  } else if (
    route.match !== null &&
    handler === undefined &&
    !usesDedicatedReducer
  ) {
    pendingReason = "sending_fact_consumer_unavailable";
  }

  if (route.operatorReasonCode !== null) {
    await database.raise({
      dedupeKey: `${route.operatorReasonCode}:${delivery.id}`,
      reasonCode: route.operatorReasonCode,
      subjectId: delivery.id,
      subjectType: "webhook_inbox",
      type: "provider_failure",
    });
  }

  if (
    route.kind === "hard_bounce" &&
    route.associationState === "attributed" &&
    route.sequenceEnrollmentId !== null &&
    route.match !== null
  ) {
    const reduction = await applyHardBounceObservation(
      {
        evidence: database,
        invalidation: database,
        observations: database,
        operator: database,
      },
      {
        correlationId: delivery.correlationId,
        envelope: parsed.value,
        match: route.match,
        observationId: observation.observationId,
        observationState: observation.applicationState,
        processedAt: now,
      },
    );
    if (reduction.outcome === "rejected") {
      const outcome = await failDelivery(
        database,
        delivery,
        now,
        reduction.errorCode,
        reduction.permanent,
      );
      return {
        reasonCode: reduction.errorCode,
        summary:
          outcome === "claim_lost"
            ? "claimLost"
            : outcome === "dead_lettered"
              ? "deadLettered"
              : "retried",
      };
    }
    if (reduction.outcome === "pending_consumer") {
      const outcome = await failDelivery(
        database,
        delivery,
        now,
        reduction.reasonCode,
        false,
      );
      return {
        reasonCode: reduction.reasonCode,
        summary:
          outcome === "claim_lost"
            ? "claimLost"
            : outcome === "dead_lettered"
              ? "deadLettered"
              : "retried",
      };
    }
  }

  // A durable observation whose reducer is not ready must remain claimable.
  // Finalizing its transport here would strand an early completion forever:
  // once outbound attribution later supplies the missing step evidence, no
  // recovery scan would deliver the fact to this handler again. The five-minute
  // lease bounds the retry cadence without turning an expected evidence gap
  // into a failure or consuming the bounded failure budget.
  if (pendingReason !== null) {
    if (
      stalledCompletionReasons.has(pendingReason) &&
      delivery.attemptCount >= stalledCompletionMinimumClaims &&
      now.valueOf() - delivery.receivedAt.valueOf() >= stalledCompletionAfterMs
    ) {
      await database.raise({
        dedupeKey: `${stalledCompletionReasonCode}:${delivery.id}`,
        reasonCode: stalledCompletionReasonCode,
        subjectId: delivery.id,
        subjectType: "webhook_inbox",
        type: "sending_attention",
      });
    }
    return { reasonCode: pendingReason, summary: "pendingConsumer" };
  }

  const inboxOutcome =
    route.inboxOutcome === "informational"
      ? "informational"
      : route.inboxOutcome === "unknown_event"
        ? "unknown_event"
        : route.inboxOutcome === "unmatched"
          ? "unmatched"
          : "applied";
  const finalized = await database.finalizeSendingWebhook({
    claimToken: delivery.claimToken,
    id: delivery.id,
    now,
    outcome: inboxOutcome,
  });
  if (finalized === "claim_lost")
    return { reasonCode: "webhook_claim_lost", summary: "claimLost" };
  if (inboxOutcome === "informational")
    return { reasonCode: "informational", summary: "informational" };
  if (inboxOutcome === "unknown_event")
    return { reasonCode: "unknown_event", summary: "unknown" };
  if (inboxOutcome === "unmatched")
    return {
      reasonCode: route.reasonCode ?? "sending_identity_unmatched",
      summary: "unmatched",
    };
  return { reasonCode: null, summary: "applied" };
}

function telemetryResult(
  delivery: ClaimedSendingWebhook,
  result: DeliveryResult,
): ProcessWebhookDeliveryResult {
  const outcome: ProcessWebhookDeliveryResult["outcome"] =
    result.summary === "applied"
      ? "applied"
      : result.summary === "claimLost"
        ? "claim_lost"
        : result.summary === "deadLettered"
          ? "dead_lettered"
          : result.summary === "retried"
            ? "retry_scheduled"
            : "accepted_without_state_change";
  return Object.freeze({
    outcome,
    reasonCode: result.reasonCode,
    webhookInboxId: delivery.id,
  });
}

async function processBatch(
  database: ProcessWebhookInboxDatabase,
  dependencies: ProcessWebhookInboxDependencies,
  telemetry: ProcessWebhookInboxTelemetry,
  handlers: ReadonlyMap<string, SendingFactHandler>,
): Promise<ProcessWebhookInboxSummary> {
  const now = dependencies.now();
  const deliveries = await database.claimSendingWebhooks({
    batchSize: claimBatchSize,
    claimToken: dependencies.claimToken(),
    leaseSeconds: claimLeaseSeconds,
    now,
    workerId,
  });
  const summary: MutableSummary = emptySummary();
  for (const delivery of deliveries) {
    let result: DeliveryResult;
    try {
      result = await processOne(database, delivery, now, handlers);
    } catch {
      const failed = await failDelivery(
        database,
        delivery,
        now,
        "webhook_processor_failed",
        false,
      );
      result = {
        reasonCode: "webhook_processor_failed",
        summary:
          failed === "claim_lost"
            ? "claimLost"
            : failed === "dead_lettered"
              ? "deadLettered"
              : "retried",
      };
    }
    telemetry.record(
      webhookDeliveryTelemetry(delivery, telemetryResult(delivery, result)),
    );
    summary[result.summary] += 1;
  }
  return Object.freeze(summary);
}

export function createProcessWebhookInbox(
  inngest: Inngest,
  database: ProcessWebhookInboxDatabase,
  dependencies: ProcessWebhookInboxDependencies = productionDependencies,
  telemetry: ProcessWebhookInboxTelemetry = productionTelemetry,
  registeredHandlers?: readonly SendingFactHandler[],
) {
  const handlers = new Map(
    (
      registeredHandlers ?? [
        createSendConfirmationHandler({ store: database }),
        createSequenceCompletionHandler({ store: database }),
        createStopEchoHandler(database),
      ]
    ).map((handler) => [handler.factKind, handler] as const),
  );
  return inngest.createFunction(
    {
      concurrency: processWebhookInboxConcurrency,
      id: workerId,
      name: "Process webhook inbox",
      retries: processWebhookInboxRetries,
      triggers: [processRequestedTrigger, cron("*/1 * * * *")],
    },
    async ({ event, step }) => {
      if (event.name === processRequestedEventName) {
        const parsed = webhookProcessRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success) {
          throw new NonRetriableError("webhook_process_event_invalid");
        }
      }
      return step.run("process-webhook-inbox-batch", () =>
        processBatch(database, dependencies, telemetry, handlers),
      );
    },
  );
}
