import "server-only";
import type { HeyReachInboxPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createHeyReachInbox } from "@provena/integrations/heyreach/inbox";

export function createHeyReachInboxPolling(
  config: Pick<
    WorkflowsConfig,
    "heyReachApiKey" | "heyReachWorkspaceId" | "heyReachInboxEnabled"
  >,
  fetchApi: typeof fetch,
): Readonly<{
  provider: HeyReachInboxPort | null;
  workspaceId: string | null;
}> {
  if (
    !config.heyReachInboxEnabled ||
    config.heyReachApiKey === undefined ||
    config.heyReachWorkspaceId === undefined
  )
    return { provider: null, workspaceId: null };
  return {
    provider: createHeyReachInbox({
      apiKey: config.heyReachApiKey,
      workspaceId: config.heyReachWorkspaceId,
      fetchApi,
    }),
    workspaceId: config.heyReachWorkspaceId,
  };
}
