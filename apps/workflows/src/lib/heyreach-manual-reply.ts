import "server-only";

import type { HeyReachReplyPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createHeyReachReplySender } from "@provena/integrations/heyreach/inbox";

/** Manual LinkedIn replies from Triage. The gate is independent of controls,
 * preparation and inbox polling, and composes only `sendMessage`, so no other
 * HeyReach mutation is reachable from the reply worker. Even with the gate on,
 * the database authority stub refuses dispatch until PRO-616 replaces it. */
export function createHeyReachManualReply(
  config: Pick<
    WorkflowsConfig,
    "heyReachApiKey" | "heyReachWorkspaceId" | "heyReachManualReplyEnabled"
  >,
  fetchApi: typeof fetch,
): Readonly<{
  provider: HeyReachReplyPort | null;
  workspaceId: string | null;
}> {
  if (
    !config.heyReachManualReplyEnabled ||
    config.heyReachApiKey === undefined ||
    config.heyReachWorkspaceId === undefined
  )
    return { provider: null, workspaceId: null };
  const sender = createHeyReachReplySender({
    apiKey: config.heyReachApiKey,
    workspaceId: config.heyReachWorkspaceId,
    fetchApi,
  });
  return {
    provider: Object.freeze({ sendMessage: sender.sendMessage.bind(sender) }),
    workspaceId: config.heyReachWorkspaceId,
  };
}
