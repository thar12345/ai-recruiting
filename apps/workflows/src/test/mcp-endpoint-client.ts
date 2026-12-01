import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

import { createMcpEndpointHandler } from "../app/mcp/handler";
import {
  mcpEndpointUrl,
  type McpEndpointRig,
  type McpEndpointStore,
} from "./mcp-endpoint-rig";

export const mcpClientEras = [
  {
    label: "2025-era (initialize, 2025-11-25)",
    options: { versionNegotiation: { mode: "legacy" as const } },
    era: "legacy",
  },
  {
    label: "2026-07-28 (server/discover, pinned)",
    options: { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    era: "modern",
  },
] as const;

/**
 * A client whose every request goes to the next of two handlers, each built
 * on its own, so no request can rely on what a previous one left behind.
 */
export async function connectMcpClient(
  rig: McpEndpointRig<McpEndpointStore>,
  token: string,
  options: (typeof mcpClientEras)[number]["options"],
) {
  const instances = [
    createMcpEndpointHandler(rig.dependencies),
    createMcpEndpointHandler(rig.dependencies),
  ];
  const served = [0, 0];
  let next = 0;
  const sessionIds: (string | null)[] = [];
  const client = new Client(
    { name: "synthetic-client", version: "0.0.0" },
    options,
  );
  const transport = new StreamableHTTPClientTransport(new URL(mcpEndpointUrl), {
    authProvider: { token: async () => token },
    fetch: async (input, init) => {
      const index = next++ % instances.length;
      served[index] = (served[index] ?? 0) + 1;
      const response = await instances[index]!(new Request(input, init));
      sessionIds.push(response.headers.get("mcp-session-id"));
      return response;
    },
  });
  await client.connect(transport);
  return { client, served, sessionIds };
}
