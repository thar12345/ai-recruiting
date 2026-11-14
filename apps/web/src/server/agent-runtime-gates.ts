import "server-only";

import type { RuntimeGate } from "@provena/agent-tools";
import type { WebServerConfig } from "@provena/config/web-server";

/**
 * The runtime gates that are open for an agent turn, read once per request. A
 * tool behind a gate is offered, and its confirm action runs, only while the
 * gate is listed here. The web cannot see the workers' provider keys, so the
 * paid search gate follows the non-secret `EXA_SEARCH_AVAILABLE` flag. A
 * configuration that cannot be read counts as every gate closed, never as a
 * failure of the turn.
 */
export function openAgentRuntimeGates(
  config: () => WebServerConfig,
): RuntimeGate[] {
  try {
    const { exaSearchAvailable } = config();
    return exaSearchAvailable ? ["exa_search"] : [];
  } catch {
    return [];
  }
}
