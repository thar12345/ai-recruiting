import { mcpProtectedResourceMetadata } from "@provena/contracts";

import { jsonResponse } from "../../../lib/mcp-oauth-http";
import {
  handleMcpOAuthRequest,
  type McpOAuthRouteDependencies,
} from "../../../lib/mcp-oauth-runtime";

/** RFC 9728 metadata for the connector resource. It touches no database. */
export function createProtectedResourceHandler(
  dependencies: McpOAuthRouteDependencies,
): () => Promise<Response> {
  return () =>
    handleMcpOAuthRequest(dependencies, "protected_resource", (runtime) => ({
      response: jsonResponse(
        mcpProtectedResourceMetadata(runtime.context.publicOrigin),
        200,
      ),
      outcome: "ok",
      clientKind: null,
    }));
}
