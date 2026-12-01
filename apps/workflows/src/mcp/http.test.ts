// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  bufferedNoStoreResponse,
  forbiddenOriginResponse,
  insufficientScopeResponse,
  internalErrorResponse,
  notFoundResponse,
  tooLargeResponse,
  unauthenticatedResponse,
} from "./http";

const origin = "https://mcp.example.test";
const metadata =
  'resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp", scope="context:write"';

describe("fixed MCP responses", () => {
  it("answers 404, 403 for a foreign origin and 413 with an empty uncached body", async () => {
    for (const [response, status] of [
      [notFoundResponse(), 404],
      [forbiddenOriginResponse(), 403],
      [tooLargeResponse(), 413],
    ] as const) {
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
    }
  });

  it("points a missing token at the protected resource metadata without an error parameter", async () => {
    const response = unauthenticatedResponse(origin, false);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(`Bearer ${metadata}`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({ error: "invalid_token" });
  });

  it("adds error first when a token was presented, with the same body", async () => {
    const response = unauthenticatedResponse(origin, true);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer error="invalid_token", ${metadata}`,
    );
    expect(await response.json()).toStrictEqual({ error: "invalid_token" });
  });

  it("answers insufficient scope with the scope that is needed", async () => {
    const response = insufficientScopeResponse(origin);
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer error="insufficient_scope", ${metadata}`,
    );
    expect(await response.json()).toStrictEqual({
      error: "insufficient_scope",
    });
  });

  it("answers an internal error as a JSON-RPC error that says nothing", async () => {
    const response = internalErrorResponse();
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({
      jsonrpc: "2.0",
      error: { code: -32603, message: "Internal error" },
      id: null,
    });
  });
});

describe("bufferedNoStoreResponse", () => {
  it("reads the body to its end, keeps the status and marks it uncached", async () => {
    let finished = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode("event: message\n"));
        await Promise.resolve();
        controller.enqueue(new TextEncoder().encode("data: {}\n\n"));
        finished = true;
        controller.close();
      },
    });
    const response = await bufferedNoStoreResponse(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream", "content-length": "1" },
      }),
    );
    expect(finished).toBe(true);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("content-length")).toBeNull();
    expect(await response.text()).toBe("event: message\ndata: {}\n\n");
  });

  it("passes a bodiless status through without a body", async () => {
    const response = await bufferedNoStoreResponse(
      new Response(null, { status: 204 }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });

  it("keeps an empty accepted answer", async () => {
    const response = await bufferedNoStoreResponse(
      new Response(null, { status: 202 }),
    );
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
  });
});
