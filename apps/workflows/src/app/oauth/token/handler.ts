import { exchangeMcpToken } from "@provena/application";
import { mcpTokenResponseSchema } from "@provena/contracts";

import {
  oauthErrorResponse,
  readFormBody,
  tokenJsonResponse,
} from "../../../lib/mcp-oauth-http";
import {
  handleMcpOAuthRequest,
  withMcpOAuthStore,
  type McpOAuthRouteDependencies,
} from "../../../lib/mcp-oauth-runtime";

const maximumBodyBytes = 8 * 1024;

/**
 * The token endpoint for a public client: a single-use code with its PKCE
 * verifier, or a refresh token. An unknown client is 401, a server failure is
 * 503, and every other refusal is 400 with the standard error code.
 */
export function createTokenHandler(
  dependencies: McpOAuthRouteDependencies,
): (request: Request) => Promise<Response> {
  return (request) =>
    handleMcpOAuthRequest(
      dependencies,
      "token",
      async (runtime, correlationId) => {
        const form = await readFormBody(request, maximumBodyBytes);
        if (!form.ok) {
          return {
            response: oauthErrorResponse("invalid_request", 400),
            outcome: "invalid_request",
            clientKind: null,
          };
        }
        const result = await withMcpOAuthStore(dependencies, runtime, (store) =>
          exchangeMcpToken(
            { store, crypto: dependencies.crypto, now: dependencies.now },
            form.parameters,
            correlationId,
          ),
        );
        if (result.outcome === "issued") {
          return {
            response: tokenJsonResponse(
              mcpTokenResponseSchema.parse(result.response),
            ),
            outcome: "issued",
            clientKind: result.clientKind,
          };
        }
        return {
          response: oauthErrorResponse(
            result.error,
            result.error === "invalid_client"
              ? 401
              : result.error === "server_error"
                ? 503
                : 400,
          ),
          outcome: result.error,
          clientKind: result.clientKind,
        };
      },
    );
}
