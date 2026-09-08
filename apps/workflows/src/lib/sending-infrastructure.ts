import type {
  SendingCampaignPort,
  SendingInfrastructurePort,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createInstantlySendingInfrastructure,
  createInstantlySendingCampaign,
  type InstantlyFetch,
  type InstantlyTelemetry,
  type InstantlyTelemetryEvent,
} from "@provena/integrations/outreach/instantly";

import { workflowsLogger } from "../observability";

export type SendingInfrastructureOptions = Readonly<{
  fetchApi: InstantlyFetch;
  telemetry: InstantlyTelemetry;
}>;

/**
 * The telemetry sink every adapter in this app shares. An event is control
 * tokens, a correlation ID, and buckets by construction, so it is logged as
 * is; nothing from a request body, header, or response reaches it.
 */
export const instantlyTelemetry: InstantlyTelemetry = {
  record: (event: InstantlyTelemetryEvent) => {
    workflowsLogger.info(event, "sending_infrastructure_call");
  },
};

/**
 * The composition root for the sending-infrastructure port. It is built per
 * request from the config loaded for that request, on the same terms as the
 * Inngest handlers, and it is the only place the provider key is read. Without
 * a key there is no adapter, and each caller reports that it could not verify.
 */
export function createSendingInfrastructure(
  config: Pick<WorkflowsConfig, "instantlyApiKey">,
  options: SendingInfrastructureOptions,
): SendingInfrastructurePort | null {
  if (config.instantlyApiKey === undefined) {
    return null;
  }
  return createInstantlySendingInfrastructure({
    apiKey: config.instantlyApiKey,
    fetchApi: options.fetchApi,
    telemetry: options.telemetry,
  });
}

export function createSendingCampaign(
  config: Pick<
    WorkflowsConfig,
    "instantlyApiKey" | "snd06InactiveCampaignEnabled"
  >,
  options: Pick<SendingInfrastructureOptions, "fetchApi">,
): SendingCampaignPort | null {
  if (
    !config.snd06InactiveCampaignEnabled ||
    config.instantlyApiKey === undefined
  )
    return null;
  return createInstantlySendingCampaign({
    apiKey: config.instantlyApiKey,
    fetchApi: options.fetchApi,
    telemetry: {
      record: (event) => workflowsLogger.info(event, "sending_campaign_call"),
    },
  });
}
