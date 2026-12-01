import { registerMcpClient } from "@provena/application";
import { mcpClientRegistrationResponseSchema } from "@provena/contracts";

import {
  jsonResponse,
  oauthErrorResponse,
  readJsonBody,
} from "../../../lib/mcp-oauth-http";
import {
  handleMcpOAuthRequest,
  withMcpOAuthStore,
  type McpOAuthRouteDependencies,
} from "../../../lib/mcp-oauth-runtime";

const maximumBodyBytes = 16 * 1024;

/**
 * Dynamic client registration for a public client. Anything the redirect
 * allow-list does not admit, a secret-bearing method or a grant outside the
 * two supported ones is refused and nothing is stored.
 */
export function createRegisterHandler(
  dependencies: McpOAuthRouteDependencies,
): (request: Request) => Promise<Response> {
  return (request) =>
    handleMcpOAuthRequest(dependencies, "register", async (runtime) => {
      const body = await readJsonBody(request, maximumBodyBytes);
      if (!body.ok) {
        return {
          response: oauthErrorResponse("invalid_client_metadata", 400),
          outcome: "invalid_client_metadata",
          clientKind: "dynamic",
        };
      }
      const result = await withMcpOAuthStore(dependencies, runtime, (store) =>
        registerMcpClient(
          {
            store,
            crypto: dependencies.crypto,
            now: dependencies.now,
          },
          runtime.context,
          body.value,
        ),
      );
      if (result.outcome === "registered") {
        return {
          response: jsonResponse(
            mcpClientRegistrationResponseSchema.parse(result.response),
            201,
          ),
          outcome: "registered",
          clientKind: "dynamic",
        };
      }
      return {
        response:
          result.outcome === "unavailable"
            ? oauthErrorResponse("server_error", 503)
            : oauthErrorResponse(result.outcome, 400),
        outcome: result.outcome,
        clientKind: "dynamic",
      };
    });
}
