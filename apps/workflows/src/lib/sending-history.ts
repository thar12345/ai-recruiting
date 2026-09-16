import "server-only";

import {
  createOutboundAttributionHistoryPageProcessor,
  createSendingMailHistoryPageProcessor,
  reduceInboundObservation,
  type InboundObservationReducerPorts,
  type SendingHistoryPageProcessor,
  type SendingInboundHistoryReducer,
  type SendingMailHistoryStore,
  type OutboundEvidenceAcknowledgementPort,
  type ProvisionalSendPort,
  type SendingFactStore,
  type SendingHistoryResourceKind,
  type SendingCampaignPort,
  type SendingWebhookDeliveryProvider,
  type SendingWebhookSubscriptionProvider,
  type SendingWebhookMutationProvider,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { deriveInstantlyDeliveryKey } from "@provena/domain";
import {
  createInstantlySendingCampaign,
  createInstantlyOutboundHistory,
  type InstantlyFetch,
} from "@provena/integrations/outreach/instantly";
import { normalizeReplyContent } from "@provena/integrations/outreach/reply-content";

import { workflowsLogger } from "../observability";

export type SendingHistoryReadRuntime = Readonly<{
  deliveryProvider: SendingWebhookDeliveryProvider;
  processors: Readonly<
    Record<SendingHistoryResourceKind, SendingHistoryPageProcessor>
  >;
  subscriptionProvider: SendingWebhookSubscriptionProvider;
}>;

export type SendingWebhookRecoveryRuntime = Readonly<{
  bearerSecret: string;
  provider: SendingWebhookMutationProvider;
  workflowsOrigin: string;
}>;

export type SendingProviderStateReadRuntime = Pick<
  SendingCampaignPort,
  "listLeads" | "readCampaign"
>;

export function createSendingProviderStateReadRuntime(
  config: Pick<
    WorkflowsConfig,
    "instantlyApiKey" | "instantlyProviderExecutionEnabled"
  >,
  fetchApi: InstantlyFetch,
): SendingProviderStateReadRuntime | null {
  if (
    !config.instantlyProviderExecutionEnabled ||
    config.instantlyApiKey === undefined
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
    listLeads: adapter.listLeads,
    readCampaign: adapter.readCampaign,
  });
}

function usableWebhookOrigin(value: string): boolean {
  try {
    const origin = new URL(value);
    return (
      origin.protocol === "https:" &&
      // Match the config's bare-origin contract: no credentials, path,
      // trailing slash, query or fragment.
      value === origin.origin &&
      !origin.hostname.endsWith(".")
    );
  } catch {
    return false;
  }
}

export function createSendingWebhookRecoveryRuntime(
  config: Pick<
    WorkflowsConfig,
    | "instantlyApiKey"
    | "instantlyProviderExecutionEnabled"
    | "instantlyWebhookSecret"
    | "workflowsOrigin"
  >,
  fetchApi: InstantlyFetch,
): SendingWebhookRecoveryRuntime | null {
  // Local HTTP is valid app configuration, but cannot receive a provider
  // webhook. Leave only webhook management unavailable so polling still runs.
  if (
    !config.instantlyProviderExecutionEnabled ||
    config.instantlyApiKey === undefined ||
    config.instantlyWebhookSecret === undefined ||
    config.workflowsOrigin === undefined ||
    !usableWebhookOrigin(config.workflowsOrigin)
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
 * Compose every provider mail read with its durable cursor/reducer boundary.
 * No provider call occurs during composition.
 */
export function createSendingHistoryReadRuntime(
  config: Pick<
    WorkflowsConfig,
    "instantlyApiKey" | "instantlyProviderExecutionEnabled"
  >,
  dependencies: Readonly<{
    evidence: OutboundEvidenceAcknowledgementPort;
    fetchApi: InstantlyFetch;
    facts: SendingFactStore;
    inboundPorts: InboundObservationReducerPorts;
    mailStore: SendingMailHistoryStore;
    provisional: ProvisionalSendPort;
  }> | null,
): SendingHistoryReadRuntime | null {
  if (
    !config.instantlyProviderExecutionEnabled ||
    config.instantlyApiKey === undefined ||
    dependencies === null
  )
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
  const inboundReducer = createSendingInboundHistoryReducer(
    dependencies.inboundPorts,
  );
  return Object.freeze({
    deliveryProvider: Object.freeze({
      listWebhookDeliveries: adapter.listWebhookDeliveries,
    }),
    processors: Object.freeze({
      attribution: createOutboundAttributionHistoryPageProcessor({
        evidence: dependencies.evidence,
        historyForClaim: (claim, request) =>
          createInstantlyOutboundHistory(adapter, {
            campaignId: claim.providerCampaignId,
            context: {
              correlationId: claim.cursorId,
              deadline: request.deadlineAt,
              idempotencyKey: claim.cursorId,
              providerConnectionId: claim.providerConnectionId,
              reconciliationTag: claim.cursorId,
            },
            mailboxEmail: claim.mailboxEmail,
          }),
        provisional: dependencies.provisional,
        store: dependencies.facts,
      }),
      inbound: createSendingMailHistoryPageProcessor(
        historyProvider,
        dependencies.mailStore,
        "inbound",
        inboundReducer,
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
