import { revokeMcpToken } from "@provena/application";

import {
  emptyResponse,
  oauthErrorResponse,
  readFormBody,
} from "../../../lib/mcp-oauth-http";
import {
  handleMcpOAuthRequest,
  withMcpOAuthStore,
  type McpOAuthRouteDependencies,
} from "../../../lib/mcp-oauth-runtime";

const maximumBodyBytes = 8 * 1024;

/**
 * RFC 7009. Either token revokes its grant. A token that is unknown, already
 * revoked or another client's gets the same empty 200, so the answer never
 * says whether a token exists.
 */
export function createRevokeHandler(
  dependencies: McpOAuthRouteDependencies,
): (request: Request) => Promise<Response> {
  return (request) =>
    handleMcpOAuthRequest(
      dependencies,
      "revoke",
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
          revokeMcpToken(
            { store, crypto: dependencies.crypto, now: dependencies.now },
            form.parameters,
            correlationId,
          ),
        );
        if (result.outcome === "ok") {
          return {
            response: emptyResponse(200),
            outcome: "ok",
            clientKind: result.clientKind,
          };
        }
        return {
          response: oauthErrorResponse(
            result.outcome === "server_error"
              ? "server_error"
              : "invalid_request",
            result.outcome === "server_error" ? 503 : 400,
          ),
          outcome: result.outcome,
          clientKind: result.clientKind,
        };
      },
    );
}
