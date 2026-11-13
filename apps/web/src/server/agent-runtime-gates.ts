import "server-only";

import type { RuntimeGate } from "@provena/agent-tools";
import type { WebServerConfig } from "@provena/config/web-server";

/**
 * The runtime gates that are open for an agent turn, read once per request. No
 * gate-backed tool is offered yet, so the list is empty; a tool that needs a
 * gate adds its decision here, from the configuration it already reads. A
 * configuration that cannot be read counts as every gate closed, never as a
 * failure of the turn.
 */
export function openAgentRuntimeGates(
  config: () => WebServerConfig,
): RuntimeGate[] {
  try {
    config();
  } catch {
    return [];
  }
  return [];
}
