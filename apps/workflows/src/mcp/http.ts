import { mcpResourcePath } from "@provena/contracts";
import { mcpScopeContextWrite } from "@provena/domain";

const noStore = { "Cache-Control": "no-store" } as const;

/** With the gate off, or the configuration unusable, nothing answers. */
export function notFoundResponse(): Response {
  return new Response(null, { status: 404, headers: noStore });
}

/** A request from a browser page of another origin is never one of ours. */
export function forbiddenOriginResponse(): Response {
  return new Response(null, { status: 403, headers: noStore });
}

export function tooLargeResponse(): Response {
  return new Response(null, { status: 413, headers: noStore });
}

function challenge(
  publicOrigin: string,
  parameters: readonly string[],
): string {
  return [
    "Bearer",
    [
      ...parameters,
      `resource_metadata="${publicOrigin}/.well-known/oauth-protected-resource${mcpResourcePath}"`,
      `scope="${mcpScopeContextWrite}"`,
    ].join(", "),
  ].join(" ");
}

/**
 * Sign-in starts only on a 401 that points at the protected resource
 * metadata. The body is the same whatever was wrong, and `error` appears only
 * when a token was sent (RFC 6750 section 3.1), so the response never says
 * whether a Company, a grant or a token exists.
 */
export function unauthenticatedResponse(
  publicOrigin: string,
  tokenPresented: boolean,
): Response {
  return Response.json(
    { error: "invalid_token" },
    {
      status: 401,
      headers: {
        ...noStore,
        "WWW-Authenticate": challenge(
          publicOrigin,
          tokenPresented ? ['error="invalid_token"'] : [],
        ),
      },
    },
  );
}

export function insufficientScopeResponse(publicOrigin: string): Response {
  return Response.json(
    { error: "insufficient_scope" },
    {
      status: 403,
      headers: {
        ...noStore,
        "WWW-Authenticate": challenge(publicOrigin, [
          'error="insufficient_scope"',
        ]),
      },
    },
  );
}

/**
 * A JSON-RPC batch is a request for many calls in one: every revision Claude
 * speaks has dropped it, and one request could otherwise multiply database
 * work a hundredfold. It is refused before any token check or database work.
 */
export function batchRefusedResponse(): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: { code: -32600, message: "Batch requests are not supported" },
      id: null,
    },
    { status: 400, headers: noStore },
  );
}

/** The request outran its own deadline, which is well inside the platform's. */
export function timeoutResponse(): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: { code: -32603, message: "Request timed out" },
      id: null,
    },
    { status: 503, headers: noStore },
  );
}

/** What answers when nothing the endpoint intended to say could be said. */
export function internalErrorResponse(): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: { code: -32603, message: "Internal error" },
      id: null,
    },
    { status: 500, headers: noStore },
  );
}

const bodilessStatuses: ReadonlySet<number> = new Set([204, 205, 304]);

/**
 * The protocol's response, read to its end and marked uncached. A streamed
 * reply is produced while the tool runs, so the endpoint must hold the
 * database open until the stream finishes; one tool result is at most 64 KiB,
 * so buffering it costs nothing. The reply holds one client's context and is
 * never cached.
 */
export async function bufferedNoStoreResponse(
  response: Response,
): Promise<Response> {
  const body = bodilessStatuses.has(response.status)
    ? null
    : await response.arrayBuffer();
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  headers.delete("content-length");
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
