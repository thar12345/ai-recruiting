import "server-only";

import { createHash } from "node:crypto";

import type { HeyReachReplyPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createHeyReachReplySender } from "@provena/integrations/heyreach/inbox";

/** Manual LinkedIn replies from Triage. The gate is independent of controls,
 * preparation and inbox polling, and composes only `sendMessage`, so no other
 * HeyReach mutation is reachable from the reply worker. Even with the gate on,
 * the dispatch mark refuses without a current `manual_reply` delivery grant
 * naming the member, bound to this key's sha256, and spare message budget. */
export function createHeyReachManualReply(
  config: Pick<
    WorkflowsConfig,
    "heyReachApiKey" | "heyReachWorkspaceId" | "heyReachManualReplyEnabled"
  >,
  fetchApi: typeof fetch,
): Readonly<{
  provider: HeyReachReplyPort | null;
  workspaceId: string | null;
  /** Lowercase hex sha256 of the key; the key itself never leaves here. */
  credentialSha256: string | null;
}> {
  if (
    !config.heyReachManualReplyEnabled ||
    config.heyReachApiKey === undefined ||
    config.heyReachWorkspaceId === undefined
  )
    return { provider: null, workspaceId: null, credentialSha256: null };
  const sender = createHeyReachReplySender({
    apiKey: config.heyReachApiKey,
    workspaceId: config.heyReachWorkspaceId,
    fetchApi,
  });
  return {
    provider: Object.freeze({ sendMessage: sender.sendMessage.bind(sender) }),
    workspaceId: config.heyReachWorkspaceId,
    credentialSha256: createHash("sha256")
      .update(config.heyReachApiKey, "utf8")
      .digest("hex"),
  };
}
