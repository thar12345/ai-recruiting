import type {
  SendingCampaignPort,
  SendingInfrastructurePort,
  SendingLaunchReadbackTelemetry,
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
import { createHash } from "node:crypto";
import {
  bindScopedSendingProvider,
  type ScopedProviderScopeStore,
} from "./scoped-sending-provider";

export type SendingInfrastructureOptions = Readonly<{
  fetchApi: InstantlyFetch;
  telemetry: InstantlyTelemetry;
}>;

type InactiveSendingCampaignPort = Pick<
  SendingCampaignPort,
  "createCampaign" | "updateCampaignSequence" | "readCampaign" | "listCampaigns"
>;

type EnrollmentControlProvider = Pick<
  SendingCampaignPort,
  "listLeads" | "resumeLead" | "stopLead"
>;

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

export const sendingCampaignReadbackTelemetry: SendingLaunchReadbackTelemetry =
  Object.freeze({
    recordMismatch: (mismatchFields) => {
      workflowsLogger.warn(
        { mismatchFields },
        "sending_campaign_readback_mismatch",
      );
    },
  });

/**
 * The composition root for the sending-infrastructure port. It is built per
 * request from the config loaded for that request, on the same terms as the
 * Inngest handlers, and it is the only place the provider key is read. Both
 * the global execution gate and key are required; otherwise there is no
 * adapter and each caller reports that it could not verify.
 */
export function createSendingInfrastructure(
  config: Pick<
    WorkflowsConfig,
    "instantlyApiKey" | "instantlyProviderExecutionEnabled"
  >,
  options: SendingInfrastructureOptions,
): SendingInfrastructurePort | null {
  if (
    !config.instantlyProviderExecutionEnabled ||
    config.instantlyApiKey === undefined
  ) {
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
    | "instantlyApiKey"
    | "instantlyProviderExecutionEnabled"
    | "snd06InactiveCampaignEnabled"
  >,
  options: Pick<SendingInfrastructureOptions, "fetchApi">,
): InactiveSendingCampaignPort | null {
  if (
    !config.snd06InactiveCampaignEnabled ||
    !config.instantlyProviderExecutionEnabled ||
    config.instantlyApiKey === undefined
  )
    return null;
  const adapter = createInstantlySendingCampaign({
    apiKey: config.instantlyApiKey,
    fetchApi: options.fetchApi,
    telemetry: {
      record: (event) => workflowsLogger.info(event, "sending_campaign_call"),
    },
  });
  return Object.freeze({
    createCampaign: adapter.createCampaign,
    updateCampaignSequence: adapter.updateCampaignSequence,
    readCampaign: adapter.readCampaign,
    listCampaigns: adapter.listCampaigns,
  });
}

export function createSendingEnrollmentControl(
  config: Pick<
    WorkflowsConfig,
    "instantlyApiKey" | "instantlyProviderExecutionEnabled"
  >,
  options: Pick<SendingInfrastructureOptions, "fetchApi">,
): EnrollmentControlProvider | null {
  if (
    !config.instantlyProviderExecutionEnabled ||
    config.instantlyApiKey === undefined
  )
    return null;
  const adapter = createInstantlySendingCampaign({
    apiKey: config.instantlyApiKey,
    fetchApi: options.fetchApi,
    telemetry: {
      record: (event) => workflowsLogger.info(event, "sending_campaign_call"),
    },
  });
  return Object.freeze({
    listLeads: adapter.listLeads,
    resumeLead: adapter.resumeLead,
    stopLead: adapter.stopLead,
  });
}

/** Full campaign port for the sole lead-release worker. The independent exact
 * gate prevents launch, probes, and stop recovery from activating new sends. */
export function createSendingReleaseCampaign(
  config: Pick<
    WorkflowsConfig,
    | "instantlyApiKey"
    | "instantlyProviderExecutionEnabled"
    | "sendingReleaseEnabled"
  >,
  options: Pick<SendingInfrastructureOptions, "fetchApi">,
): SendingCampaignPort | null {
  if (
    !config.instantlyProviderExecutionEnabled ||
    !config.sendingReleaseEnabled ||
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

/** Scoped negative controls stay available after the positive gate closes.
 * The wrapper refuses every positive operation when release is off, and the
 * ordered control admission separately reloads the immutable protected grant. */
export function createScopedSendingCampaign(
  config: Pick<
    WorkflowsConfig,
    | "instantlyApiKey"
    | "instantlyProviderExecutionEnabled"
    | "sendingReleaseEnabled"
    | "sendingScopedAcceptance"
  >,
  options: Pick<SendingInfrastructureOptions, "fetchApi">,
  store: ScopedProviderScopeStore,
): SendingCampaignPort | null {
  if (
    config.sendingScopedAcceptance === undefined ||
    !config.instantlyProviderExecutionEnabled ||
    config.instantlyApiKey === undefined
  )
    return null;
  return bindScopedSendingProvider(
    createInstantlySendingCampaign({
      apiKey: config.instantlyApiKey,
      fetchApi: options.fetchApi,
      telemetry: {
        record: (event) => workflowsLogger.info(event, "sending_campaign_call"),
      },
    }),
    {
      grantId: config.sendingScopedAcceptance.grantId,
      providerCredentialSha256: `sha256:${createHash("sha256").update(config.instantlyApiKey).digest("hex")}`,
      positiveEnabled: config.sendingReleaseEnabled,
      store,
    },
  );
}
