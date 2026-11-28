import "server-only";

import type { HeyReachCampaignPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createHeyReachCampaigns } from "@provena/integrations/heyreach/campaigns";

/** This adapter can create inactive resources, so login enablement is insufficient. */
export function createHeyReachStagePreparation(
  config: Pick<
    WorkflowsConfig,
    "heyReachApiKey" | "heyReachWorkspaceId" | "heyReachPreparationEnabled"
  >,
  fetchApi: typeof fetch,
): Readonly<{
  provider: HeyReachCampaignPort | null;
  workspaceId: string | null;
}> {
  if (
    !config.heyReachPreparationEnabled ||
    config.heyReachApiKey === undefined ||
    config.heyReachWorkspaceId === undefined
  ) {
    return { provider: null, workspaceId: null };
  }
  return {
    provider: createHeyReachCampaigns({
      apiKey: config.heyReachApiKey,
      workspaceId: config.heyReachWorkspaceId,
      fetchApi,
    }),
    workspaceId: config.heyReachWorkspaceId,
  };
}
