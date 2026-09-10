import "server-only";

import {
  createSendingMailHistoryPageProcessor,
  reduceInboundObservation,
  type InboundObservationReducerPorts,
  type SendingHistoryPageProcessor,
  type SendingInboundHistoryReducer,
  type SendingMailHistoryStore,
  type SendingWebhookDeliveryProvider,
  type SendingWebhookSubscriptionProvider,
  type SendingWebhookMutationProvider,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { deriveInstantlyDeliveryKey } from "@provena/domain";
import {
  createInstantlySendingCampaign,
  type InstantlyFetch,
} from "@provena/integrations/outreach/instantly";
import { normalizeReplyContent } from "@provena/integrations/outreach/reply-content";

import { workflowsLogger } from "../observability";

export type SendingHistoryReadRuntime = Readonly<{
  deliveryProvider: SendingWebhookDeliveryProvider;
  mailProcessors: Readonly<{
    inbound: SendingHistoryPageProcessor;
    outbound: SendingHistoryPageProcessor;
  }>;
  subscriptionProvider: SendingWebhookSubscriptionProvider;
}>;

export type SendingWebhookRecoveryRuntime = Readonly<{
  bearerSecret: string;
  provider: SendingWebhookMutationProvider;
  workflowsOrigin: string;
}>;

export function createSendingWebhookRecoveryRuntime(
  config: Pick<
    WorkflowsConfig,
    "instantlyApiKey" | "instantlyWebhookSecret" | "workflowsOrigin"
  >,
  fetchApi: InstantlyFetch,
): SendingWebhookRecoveryRuntime | null {
  if (
    config.instantlyApiKey === undefined ||
    config.instantlyWebhookSecret === undefined ||
    config.workflowsOrigin === undefined
  )
    return null;
  const adapter = createInstantlySendingCampaign({
    apiKey: config.instantlyApiKey,
    fetchApi,
    telemetry: {
      record: (event) => workflowsLogger.info(event, "sending_campaign_call"),
    },
  });
  return Object.freeze({
    bearerSecret: config.instantlyWebhookSecret,
    provider: Object.freeze({
      createWebhook: adapter.createWebhook,
      listWebhooks: adapter.listWebhooks,
      readWebhook: adapter.readWebhook,
      resumeWebhook: adapter.resumeWebhook,
    }),
    workflowsOrigin: config.workflowsOrigin,
  });
}

function stepOrdinal(value: string | null): number | null {
  if (value === null || !/^\d{1,5}$/u.test(value)) return null;
  const parsed = Number(value);
  return parsed <= 10_000 ? parsed : null;
}

/** Map a polled Instantly email into the same reducer used by webhook intake. */
export function createSendingInboundHistoryReducer(
  ports: InboundObservationReducerPorts,
): SendingInboundHistoryReducer {
  return Object.freeze({
    async reduce(
      request: Parameters<SendingInboundHistoryReducer["reduce"]>[0],
    ) {
      const { claim, observation, observedAt } = request;
      const occurredAt = new Date(observation.occurredAt);
      const resourceCreatedAt = new Date(observation.createdAt);
      const ordinal = stepOrdinal(observation.providerStep);
      const reply = normalizeReplyContent(
        observation.bodyText,
        observation.bodyHtml,
      );
      return reduceInboundObservation(ports, {
        correlationId: claim.cursorId,
        deliveryId: null,
        envelope: {
          eventType: "reply_received",
          leadEmail: observation.leadEmail,
          mailboxAddress: observation.mailboxEmail,
          occurredAt,
          providerCampaignId: observation.campaignId,
          providerEmailId: observation.id,
          providerThreadId: observation.externalConversationId,
          provenaEnrollmentId: null,
          replyHtml: observation.bodyHtml,
          replySenderEmail: observation.fromEmail,
          replySubject: observation.subject,
          replyText: observation.bodyText,
          stepOrdinal: ordinal,
          workspaceId: null,
        },
        evidenceSha256: await deriveInstantlyDeliveryKey({
          eventType: "reply_received",
          leadEmail: observation.leadEmail,
          occurredAt,
          providerCampaignId: observation.campaignId,
          providerEmailId: observation.id,
          stepOrdinal: ordinal,
        }),
        now: observedAt,
        providerConnectionId: claim.providerConnectionId,
        providerLeadId: observation.leadId,
        providerResourceId: observation.id,
        providerResourceType: "email",
        providerWorkspaceId: null,
        resourceCreatedAt,
        reply: {
          bodyText: reply.bodyText,
          contentUnavailable: reply.contentUnavailable,
          externalMessageId: observation.id,
          externalThreadId: observation.externalConversationId,
          subject: observation.subject,
        },
        source: "reconcile",
      });
    },
  });
}

/**
 * Compose only provider reads already reviewed for SND-15. The canonical route
 * deliberately does not consume this partial runtime yet: cursor persistence,
 * attribution recovery and durable subscription effects must all be present
 * before the all-or-nothing reconciler can claim work.
 */
export function createSendingHistoryReadRuntime(
  config: Pick<WorkflowsConfig, "instantlyApiKey">,
  dependencies: Readonly<{
    fetchApi: InstantlyFetch;
    inboundReducer: SendingInboundHistoryReducer;
    mailStore: SendingMailHistoryStore;
  }> | null,
): SendingHistoryReadRuntime | null {
  if (config.instantlyApiKey === undefined || dependencies === null)
    return null;
  const adapter = createInstantlySendingCampaign({
    apiKey: config.instantlyApiKey,
    fetchApi: dependencies.fetchApi,
    telemetry: {
      record: (event) => workflowsLogger.info(event, "sending_campaign_call"),
    },
  });
  const historyProvider = Object.freeze({
    fetchInboundPage: adapter.fetchInboundPage,
    fetchOutboundPage: adapter.fetchOutboundPage,
  });
  return Object.freeze({
    deliveryProvider: Object.freeze({
      listWebhookDeliveries: adapter.listWebhookDeliveries,
    }),
    mailProcessors: Object.freeze({
      inbound: createSendingMailHistoryPageProcessor(
        historyProvider,
        dependencies.mailStore,
        "inbound",
        dependencies.inboundReducer,
      ),
      outbound: createSendingMailHistoryPageProcessor(
        historyProvider,
        dependencies.mailStore,
        "outbound",
      ),
    }),
    subscriptionProvider: Object.freeze({
      listWebhooks: adapter.listWebhooks,
      readWebhook: adapter.readWebhook,
    }),
  });
}
