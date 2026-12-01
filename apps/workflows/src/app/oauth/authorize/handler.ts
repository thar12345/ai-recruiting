import { beginMcpAuthorization } from "@provena/application";
import { mcpIssuer } from "@provena/contracts";

import {
  errorPageResponse,
  redirectErrorLocation,
  redirectResponse,
} from "../../../lib/mcp-oauth-http";
import {
  handleMcpOAuthRequest,
  withMcpOAuthStore,
  type McpOAuthRouteDependencies,
} from "../../../lib/mcp-oauth-runtime";

/**
 * The browser's entry to sign-in. A client or redirect URI that cannot be
 * trusted gets a fixed error page and never a redirect. Every other refusal
 * goes back to the client's own redirect URI with the standard error, its
 * state and the issuer. Success sends the browser to the consent page.
 */
export function createAuthorizeHandler(
  dependencies: McpOAuthRouteDependencies,
): (request: Request) => Promise<Response> {
  return (request) =>
    handleMcpOAuthRequest(dependencies, "authorize", async (runtime) => {
      const query = new URL(request.url).searchParams;
      // Each database step opens and closes its own store, so no connection is
      // held while the command fetches a metadata document from a host the
      // caller chose.
      const result = await beginMcpAuthorization(
        {
          withStore: (operation) =>
            withMcpOAuthStore(dependencies, runtime, operation),
          crypto: dependencies.crypto,
          fetcher: dependencies.fetcher,
          now: dependencies.now,
        },
        runtime.context,
        query,
      );
      switch (result.outcome) {
        case "redirect":
          return {
            response: redirectResponse(result.location),
            outcome: "redirect",
            clientKind: result.clientKind,
          };
        case "redirect_error":
          return {
            response: redirectResponse(
              redirectErrorLocation(
                result.redirectUri,
                result.error,
                result.state,
                mcpIssuer(runtime.context.publicOrigin),
              ),
            ),
            outcome: result.error,
            clientKind: result.clientKind,
          };
        case "error_page":
          return {
            response: errorPageResponse(
              result.reason === "temporarily_unavailable" ? 503 : 400,
            ),
            outcome: result.reason,
            clientKind: result.clientKind,
          };
      }
    });
}
