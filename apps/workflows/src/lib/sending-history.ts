import "server-only";

import {
  createSendingMailHistoryPageProcessor,
  type SendingHistoryPageProcessor,
  type SendingMailHistoryStore,
  type SendingWebhookDeliveryProvider,
  type SendingWebhookSubscriptionProvider,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createInstantlySendingCampaign,
  type InstantlyFetch,
} from "@provena/integrations/outreach/instantly";

import { workflowsLogger } from "../observability";

export type SendingHistoryReadRuntime = Readonly<{
  deliveryProvider: SendingWebhookDeliveryProvider;
  mailProcessors: Readonly<{
    inbound: SendingHistoryPageProcessor;
    outbound: SendingHistoryPageProcessor;
  }>;
  subscriptionProvider: SendingWebhookSubscriptionProvider;
}>;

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
