import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";

export type ClientConnectWebRuntime = Readonly<{ connectorUrl: string }>;

/**
 * The page advertises the connector at `MCP_PUBLIC_ORIGIN/mcp`. Unset or
 * unreadable config returns null, so neither the page nor the invite command
 * hands out a link that cannot show where to connect.
 */
export function loadClientConnectWebRuntime(): ClientConnectWebRuntime | null {
  try {
    const { mcpPublicOrigin } = loadWebServerConfig();
    if (mcpPublicOrigin === undefined) return null;
    return { connectorUrl: new URL("/mcp", mcpPublicOrigin).href };
  } catch {
    return null;
  }
}
