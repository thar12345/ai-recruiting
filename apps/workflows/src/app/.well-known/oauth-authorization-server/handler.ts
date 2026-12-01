import { mcpAuthorizationServerMetadata } from "@provena/contracts";

import { jsonResponse } from "../../../lib/mcp-oauth-http";
import {
  handleMcpOAuthRequest,
  type McpOAuthRouteDependencies,
} from "../../../lib/mcp-oauth-runtime";

/** RFC 8414 metadata for the authorization server. It touches no database. */
export function createAuthorizationServerHandler(
  dependencies: McpOAuthRouteDependencies,
): () => Promise<Response> {
  return () =>
    handleMcpOAuthRequest(dependencies, "authorization_server", (runtime) => ({
      response: jsonResponse(
        mcpAuthorizationServerMetadata(runtime.context.publicOrigin),
        200,
      ),
      outcome: "ok",
      clientKind: null,
    }));
}
