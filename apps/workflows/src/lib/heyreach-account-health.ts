import "server-only";

import type { HeyReachLoginPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createHeyReachLogin } from "@provena/integrations/heyreach/connection";

/** Read-only account health stays available when positive login is disabled. */
export function createHeyReachAccountHealth(
  config: Pick<WorkflowsConfig, "heyReachApiKey" | "heyReachWorkspaceId">,
  fetchApi: typeof fetch,
): Readonly<{
  provider: Pick<HeyReachLoginPort, "observe"> | null;
  workspaceId: string | undefined;
}> {
  if (
    config.heyReachApiKey === undefined ||
    config.heyReachWorkspaceId === undefined
  ) {
    return { provider: null, workspaceId: undefined };
  }
  const login = createHeyReachLogin({
    apiKey: config.heyReachApiKey,
    fetchApi,
  });
  return {
    provider: { observe: login.observe },
    workspaceId: config.heyReachWorkspaceId,
  };
}
