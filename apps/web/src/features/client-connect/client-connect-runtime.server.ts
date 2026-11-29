import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { mcpIssuer } from "@provena/contracts";

export type ClientConnectWebRuntime = Readonly<{
  connectorUrl: string;
  /** The sign-in's issuer, sent back to the assistant as `iss` (RFC 9207). */
  issuer: string;
}>;

/**
 * The page advertises the connector at `MCP_PUBLIC_ORIGIN/mcp`, and the consent
 * step names the same origin as the issuer. Unset or unreadable config returns
 * null, so neither the page nor the invite command hands out a link that cannot
 * show where to connect, and consent never redirects without an `iss`.
 */
export function loadClientConnectWebRuntime(): ClientConnectWebRuntime | null {
  try {
    const { mcpPublicOrigin } = loadWebServerConfig();
    if (mcpPublicOrigin === undefined) return null;
    return {
      connectorUrl: new URL("/mcp", mcpPublicOrigin).href,
      issuer: mcpIssuer(mcpPublicOrigin),
    };
  } catch {
    return null;
  }
}
