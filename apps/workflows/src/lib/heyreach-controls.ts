import "server-only";

import type { HeyReachDeliveryPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createHeyReachDelivery } from "@provena/integrations/heyreach/delivery";

/** Remote negative controls stop leads and pause campaigns only. Their own gate
 * is deliberately independent of preparation and every positive sending gate,
 * so a control can run while all sending is disabled. */
export function createHeyReachControls(
  config: Pick<
    WorkflowsConfig,
    "heyReachApiKey" | "heyReachWorkspaceId" | "heyReachControlsEnabled"
  >,
  fetchApi: typeof fetch,
): Readonly<{
  provider: Pick<
    HeyReachDeliveryPort,
    "stopLead" | "pauseCampaign" | "readCampaign" | "readCampaignLeadPage"
  > | null;
  workspaceId: string | null;
}> {
  if (
    !config.heyReachControlsEnabled ||
    config.heyReachApiKey === undefined ||
    config.heyReachWorkspaceId === undefined
  ) {
    return { provider: null, workspaceId: null };
  }
  const delivery = createHeyReachDelivery({
    apiKey: config.heyReachApiKey,
    workspaceId: config.heyReachWorkspaceId,
    fetchApi,
  });
  // Exposing only these four methods keeps addLead, startCampaign and the
  // other positive or unscoped reads unreachable from the control worker.
  return {
    provider: Object.freeze({
      stopLead: delivery.stopLead.bind(delivery),
      pauseCampaign: delivery.pauseCampaign.bind(delivery),
      readCampaign: delivery.readCampaign.bind(delivery),
      readCampaignLeadPage: delivery.readCampaignLeadPage.bind(delivery),
    }),
    workspaceId: config.heyReachWorkspaceId,
  };
}
