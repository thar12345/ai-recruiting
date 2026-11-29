// @vitest-environment node

import { FakeMcpConnectionStore } from "@provena/testkit";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { workflowsLogger } from "../../observability";
import { loadMcpOAuthRuntime } from "../../lib/mcp-oauth-runtime";
import {
  acmeConnection,
  acmeToken,
  betaConnection,
  betaToken,
  legacyInitialize,
  legacyToolCall,
  mcpEndpointCorrelationId,
  mcpEndpointOrigin,
  grantFixtureTokens,
  mcpEndpointRig,
  mcpEndpointUrl,
  mcpPost,
  mcpPostHeaders,
  sha256Hex,
  unknownToken,
} from "../../test/mcp-endpoint-rig";
import {
  createMcpEndpointHandler,
  logMcpRequest,
  maximumMcpRequestBytes,
  mcpRequestDeadlineMilliseconds,
  productionMcpEndpointDependencies,
} from "./handler";

function newRig(options: Parameters<typeof mcpEndpointRig>[1] = {}) {
  return mcpEndpointRig(
    grantFixtureTokens(new FakeMcpConnectionStore()),
    options,
  );
}

const logger = vi.mocked(workflowsLogger);

const metadata =
  'resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp", scope="context:write"';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** The JSON-RPC message in a reply, whether it came as one JSON body or as a server-sent event. */
async function rpc(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  const data =
    response.headers.get("content-type")?.includes("text/event-stream") === true
      ? text
          .split("\n")
          .filter((line) => line.startsWith("data: "))
          .map((line) => line.slice("data: ".length))
          .join("")
      : text;
  return JSON.parse(data) as Record<string, unknown>;
}

function statusCall(token: string, id = 2): Request {
  return mcpPost(token, legacyToolCall("provena_connection_status", {}, id));
}

const methods = ["GET", "POST", "DELETE"] as const;

function request(method: (typeof methods)[number], token: string | null) {
  return method === "POST"
    ? mcpPost(token, legacyInitialize)
    : new Request(mcpEndpointUrl, {
        method,
        headers: token === null ? {} : { authorization: `Bearer ${token}` },
      });
}

describe("the gate", () => {
  it.each(methods)(
    "answers %s with 404, an empty body and one log line when the gate is off",
    async (method) => {
      const rig = newRig({ runtime: null });
      const response = await createMcpEndpointHandler(rig.dependencies)(
        request(method, acmeToken),
      );
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
      expect(rig.openDatabase).not.toHaveBeenCalled();
      expect(rig.logs).toHaveLength(1);
      expect(rig.logs[0]).toMatchObject({
        correlationId: mcpEndpointCorrelationId,
        status: 404,
        outcome: "not_found",
      });
    },
  );

  const localEnvironment = {
    APP_ENV: "local",
    APP_ORIGIN: "http://127.0.0.1:3000",
    APP_VERSION: "local",
    HEALTHCHECK_TOKEN: "test-only-healthcheck-token",
    INNGEST_BASE_URL: "http://127.0.0.1:8288",
    INNGEST_DEV: "1",
    INNGEST_EVENT_KEY: "test-only-inngest-event-key",
    INNGEST_SIGNING_KEY: "test-only-inngest-signing-key",
    INTERNAL_SERVICE_TOKEN: "test-only-internal-token",
    LOG_LEVEL: "debug",
    OTEL_SERVICE_NAME: "provena-workflows",
    WORKER_DATABASE_URL:
      "postgresql://provena_worker_login:test-only@127.0.0.1:54322/postgres",
    WORKFLOWS_ORIGIN: "http://127.0.0.1:3001",
    MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3001",
    MCP_OAUTH_REDIRECT_ALLOWLIST: "https://claude.ai/api/mcp/auth_callback",
  } as const;

  it.each([
    ["unset", ""],
    ["0", "0"],
    ["true", "true"],
    ["a padded one", " 1"],
  ])(
    "stays closed for every method when MCP_CONNECT_ENABLED is %s",
    async (_label, value) => {
      for (const [name, entry] of Object.entries({
        ...localEnvironment,
        MCP_CONNECT_ENABLED: value,
      })) {
        vi.stubEnv(name, entry);
      }
      for (const method of methods) {
        const rig = newRig();
        const response = await createMcpEndpointHandler({
          ...rig.dependencies,
          loadRuntime: productionMcpEndpointDependencies.loadRuntime,
        })(request(method, acmeToken));
        expect(response.status).toBe(404);
        expect(await response.text()).toBe("");
        expect(rig.openDatabase).not.toHaveBeenCalled();
      }
    },
  );

  it("stays closed when the gate is on but the configuration fails", async () => {
    for (const [name, entry] of Object.entries({
      ...localEnvironment,
      MCP_CONNECT_ENABLED: "1",
      MCP_PUBLIC_ORIGIN: "not an origin",
    })) {
      vi.stubEnv(name, entry);
    }
    const rig = newRig();
    const response = await createMcpEndpointHandler({
      ...rig.dependencies,
      loadRuntime: loadMcpOAuthRuntime,
    })(request("POST", acmeToken));
    expect(response.status).toBe(404);
    expect(rig.openDatabase).not.toHaveBeenCalled();
  });

  it("uses the same gate as the OAuth endpoints", () => {
    expect(productionMcpEndpointDependencies.loadRuntime).toBe(
      loadMcpOAuthRuntime,
    );
  });
});

describe("authentication", () => {
  async function unauthenticated(
    make: () => Request,
    rig = newRig(),
  ): Promise<Response> {
    const response = await createMcpEndpointHandler(rig.dependencies)(make());
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.clone().json()).toStrictEqual({
      error: "invalid_token",
    });
    expect(rig.close).toHaveBeenCalledTimes(1);
    expect(rig.logs).toHaveLength(1);
    expect(rig.logs[0]).toMatchObject({
      status: 401,
      outcome: "unauthenticated",
    });
    return response;
  }

  it.each(methods)(
    "answers %s without a token with a bare challenge",
    async (method) => {
      const response = await unauthenticated(() => request(method, null));
      expect(response.headers.get("www-authenticate")).toBe(
        `Bearer ${metadata}`,
      );
    },
  );

  it.each([
    [
      "a Basic credential",
      () =>
        mcpPost(null, legacyInitialize, {
          authorization: `Basic ${acmeToken}`,
        }),
    ],
    ["a malformed token", () => mcpPost("short", legacyInitialize)],
    [
      "a token followed by more text",
      () =>
        mcpPost(null, legacyInitialize, {
          authorization: `Bearer ${acmeToken} x`,
        }),
    ],
    ["an unknown token", () => mcpPost(unknownToken, legacyInitialize)],
  ])(
    "answers %s with the challenge that names the error",
    async (_label, make) => {
      const response = await unauthenticated(make);
      expect(response.headers.get("www-authenticate")).toBe(
        `Bearer error="invalid_token", ${metadata}`,
      );
    },
  );

  it("answers an ended connection exactly as an unknown token", async () => {
    const rig = newRig();
    rig.store.deactivate(acmeConnection.connectionId);
    const ended = await unauthenticated(
      () => mcpPost(acmeToken, legacyInitialize),
      rig,
    );
    const unknown = await unauthenticated(() =>
      mcpPost(unknownToken, legacyInitialize),
    );
    expect(ended.headers.get("www-authenticate")).toBe(
      unknown.headers.get("www-authenticate"),
    );
    expect(await ended.text()).toBe(await unknown.text());
  });

  it("asks the door about the hash of the token and the endpoint's own address", async () => {
    const rig = newRig();
    const spy = vi.spyOn(rig.store, "authenticateMcpToken");
    await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, legacyInitialize),
    );
    expect(spy).toHaveBeenCalledExactlyOnceWith({
      accessHash: sha256Hex(acmeToken),
      resource: `${mcpEndpointOrigin}/mcp`,
    });
    expect(JSON.stringify(spy.mock.calls)).not.toContain(acmeToken);
  });

  it("answers a token without the context:write scope with 403", async () => {
    const rig = newRig();
    rig.store.grant(sha256Hex(unknownToken), acmeConnection, [
      "offline_access",
    ]);
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(unknownToken, legacyInitialize),
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer error="insufficient_scope", ${metadata}`,
    );
    expect(await response.json()).toStrictEqual({
      error: "insufficient_scope",
    });
    expect(rig.close).toHaveBeenCalledTimes(1);
    expect(rig.logs[0]).toMatchObject({
      status: 403,
      outcome: "insufficient_scope",
    });
  });
});

describe("origin", () => {
  it.each([
    "https://evil.example.test",
    "null",
    "https://mcp.example.test.evil.test",
    "http://mcp.example.test",
  ])(
    "refuses a browser request from %s before any database is opened",
    async (origin) => {
      const rig = newRig();
      const response = await createMcpEndpointHandler(rig.dependencies)(
        mcpPost(acmeToken, legacyInitialize, { origin }),
      );
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(rig.openDatabase).not.toHaveBeenCalled();
      expect(rig.logs[0]).toMatchObject({ outcome: "forbidden_origin" });
    },
  );

  it("serves a request from the endpoint's own origin and one with no origin", async () => {
    for (const extra of [{ origin: mcpEndpointOrigin }, {}]) {
      const rig = newRig();
      const response = await createMcpEndpointHandler(rig.dependencies)(
        mcpPost(acmeToken, legacyInitialize, extra),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
  });
});

describe("the body cap", () => {
  it("refuses a declared length over 512 KiB before any database is opened", async () => {
    const rig = newRig();
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, legacyInitialize, {
        "content-length": String(maximumMcpRequestBytes + 1),
      }),
    );
    expect(response.status).toBe(413);
    expect(await response.text()).toBe("");
    expect(rig.openDatabase).not.toHaveBeenCalled();
    expect(rig.logs[0]).toMatchObject({ status: 413, outcome: "too_large" });
  });

  it("refuses a streamed body over 512 KiB that declares no length", async () => {
    const rig = newRig();
    const chunk = new Uint8Array(64 * 1024).fill(97);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > maximumMcpRequestBytes) {
          controller.close();
          return;
        }
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const response = await createMcpEndpointHandler(rig.dependencies)(
      new Request(mcpEndpointUrl, {
        method: "POST",
        headers: mcpPostHeaders(acmeToken),
        body,
        duplex: "half",
      } as RequestInit),
    );
    expect(response.status).toBe(413);
    expect(rig.openDatabase).not.toHaveBeenCalled();
  });

  it("accepts a body at the cap, which the protocol then refuses as not JSON-RPC", async () => {
    const rig = newRig();
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, "x".repeat(maximumMcpRequestBytes)),
    );
    expect(response.status).not.toBe(413);
  });
});

describe("serving", () => {
  it("lists tools and calls the status tool for the caller's own Company", async () => {
    const rig = newRig();
    const handle = createMcpEndpointHandler(rig.dependencies);
    const list = await rpc(
      await handle(
        mcpPost(acmeToken, { jsonrpc: "2.0", id: 5, method: "tools/list" }),
      ),
    );
    expect(JSON.stringify(list)).toContain("provena_connection_status");
    const reply = await handle(statusCall(acmeToken));
    expect(reply.status).toBe(200);
    expect(reply.headers.get("cache-control")).toBe("no-store");
    expect(reply.headers.get("mcp-session-id")).toBeNull();
    expect(await rpc(reply)).toMatchObject({
      id: 2,
      result: {
        structuredContent: {
          companyName: acmeConnection.companyName,
          connectedPerson: acmeConnection.contactName,
          allowedSourceGroups: ["gmail", "slack"],
          openRequest: false,
        },
      },
    });
  });

  it("shows two tokens for two Companies only their own status", async () => {
    const rig = newRig();
    const handle = createMcpEndpointHandler(rig.dependencies);
    const acme = await rpc(await handle(statusCall(acmeToken)));
    const beta = await rpc(await handle(statusCall(betaToken)));
    const acmeText = JSON.stringify(acme);
    const betaText = JSON.stringify(beta);
    expect(acmeText).toContain(acmeConnection.companyName);
    expect(acmeText).not.toContain(betaConnection.companyName);
    expect(acmeText).not.toContain(betaConnection.contactName);
    expect(betaText).toContain(betaConnection.companyName);
    expect(betaText).not.toContain(acmeConnection.companyName);
    expect(betaText).not.toContain(acmeConnection.contactName);
    expect(rig.store.calls.map((call) => call.companyId)).toStrictEqual([
      acmeConnection.companyId,
      betaConnection.companyId,
    ]);
  });

  it("ignores a Company named in the arguments", async () => {
    const rig = newRig();
    const reply = await rpc(
      await createMcpEndpointHandler(rig.dependencies)(
        mcpPost(
          acmeToken,
          legacyToolCall("provena_connection_status", {
            companyId: betaConnection.companyId,
          }),
        ),
      ),
    );
    expect(JSON.stringify(reply)).toContain("invalid_input");
    expect(JSON.stringify(reply)).not.toContain(betaConnection.companyName);
  });

  it("writes one call row with the request's correlation id and no arguments", async () => {
    const rig = newRig();
    await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(
        acmeToken,
        legacyToolCall("provena_connection_status", {
          sentinel: "ARGUMENT-SENTINEL",
        }),
      ),
    );
    expect(rig.store.calls).toHaveLength(1);
    expect(rig.store.calls[0]).toMatchObject({
      connectionId: acmeConnection.connectionId,
      companyId: acmeConnection.companyId,
      tool: "provena_connection_status",
      outcome: "invalid_input",
      correlationId: mcpEndpointCorrelationId,
    });
    expect(JSON.stringify(rig.store.calls)).not.toContain("ARGUMENT-SENTINEL");
  });

  it("answers a call over the limit with a tool error that carries a retry hint", async () => {
    const rig = newRig();
    rig.store.perMinute = 1;
    const handle = createMcpEndpointHandler(rig.dependencies);
    expect(await rpc(await handle(statusCall(acmeToken, 2)))).toMatchObject({
      result: {
        structuredContent: { companyName: acmeConnection.companyName },
      },
    });
    const limited = await rpc(await handle(statusCall(acmeToken, 3)));
    expect(limited).toMatchObject({
      id: 3,
      result: {
        isError: true,
        content: [
          {
            type: "text",
            text: '{"error":{"code":"rate_limited","retryAfterSeconds":42}}',
          },
        ],
      },
    });
    expect(rig.store.calls.map((call) => call.outcome)).toStrictEqual(["ok"]);
    expect(rig.logs.at(-1)?.trace).toMatchObject({
      toolOutcome: "rate_limited",
    });
  });

  it("writes no call row and moves no last seen time for any number of refused calls", async () => {
    const rig = newRig();
    rig.store.perMinute = 0;
    const handle = createMcpEndpointHandler(rig.dependencies);
    for (let call = 0; call < 20; call += 1) {
      await handle(statusCall(acmeToken, call + 2));
    }
    expect(rig.store.calls).toStrictEqual([]);
    expect(rig.store.lastSeenOrdinal(acmeConnection.connectionId)).toBeNull();
    expect(rig.logs).toHaveLength(20);
    expect(
      rig.logs.every((entry) => entry.trace.toolOutcome === "rate_limited"),
    ).toBe(true);
  });

  it("keeps the database open until the tool has finished", async () => {
    const rig = newRig();
    const original = rig.store.loadClientConnectionStatus.bind(rig.store);
    let closedDuringTool: boolean | null = null;
    vi.spyOn(rig.store, "loadClientConnectionStatus").mockImplementation(
      async (command) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        closedDuringTool = rig.close.mock.calls.length > 0;
        return original(command);
      },
    );
    const response = await createMcpEndpointHandler(rig.dependencies)(
      statusCall(acmeToken),
    );
    expect(JSON.stringify(await rpc(response))).toContain(
      acmeConnection.companyName,
    );
    expect(closedDuringTool).toBe(false);
    expect(rig.close).toHaveBeenCalledTimes(1);
  });

  it.each(["GET", "DELETE"] as const)(
    "answers an authenticated %s with the protocol's 405 and no session",
    async (method) => {
      const rig = newRig();
      const response = await createMcpEndpointHandler(rig.dependencies)(
        new Request(mcpEndpointUrl, {
          method,
          headers: {
            authorization: `Bearer ${acmeToken}`,
            accept: "text/event-stream",
          },
        }),
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("mcp-session-id")).toBeNull();
      expect(rig.close).toHaveBeenCalledTimes(1);
    },
  );

  it("takes the correlation id from nowhere the caller controls", async () => {
    const rig = newRig();
    await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, legacyInitialize, {
        "x-correlation-id": "attacker-chosen",
        "x-request-id": "attacker-chosen",
      }),
    );
    expect(rig.logs[0]?.correlationId).toBe(mcpEndpointCorrelationId);
  });
});

describe("batches", () => {
  const batch = JSON.stringify(
    Array.from({ length: 100 }, (_, index) =>
      legacyToolCall("provena_connection_status", {}, index + 2),
    ),
  );

  it("refuses a JSON-RPC batch before any token check or database work", async () => {
    for (const token of [acmeToken, null, unknownToken]) {
      const rig = newRig();
      const response = await createMcpEndpointHandler(rig.dependencies)(
        mcpPost(token, batch),
      );
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toStrictEqual({
        jsonrpc: "2.0",
        error: { code: -32600, message: "Batch requests are not supported" },
        id: null,
      });
      expect(rig.openDatabase).not.toHaveBeenCalled();
      expect(rig.store.calls).toStrictEqual([]);
      expect(rig.logs).toHaveLength(1);
      expect(rig.logs[0]).toMatchObject({
        status: 400,
        outcome: "batch_refused",
      });
    }
  });

  it("refuses a batch with leading whitespace and a one-message batch", async () => {
    for (const body of [
      `\n  ${batch}`,
      `[${JSON.stringify(legacyInitialize)}]`,
    ]) {
      const rig = newRig();
      const response = await createMcpEndpointHandler(rig.dependencies)(
        mcpPost(acmeToken, body),
      );
      expect(response.status).toBe(400);
      expect(rig.openDatabase).not.toHaveBeenCalled();
    }
  });

  it("still serves a single message whose arguments contain an array", async () => {
    const rig = newRig();
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, legacyToolCall("provena_connection_status", [1, 2])),
    );
    expect(response.status).toBe(200);
    expect(rig.openDatabase).toHaveBeenCalledTimes(1);
  });
});

describe("the request deadline", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers a closed timeout, closes the database and logs once when a query never returns", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const rig = newRig();
    vi.spyOn(rig.store, "loadClientConnectionStatus").mockReturnValue(
      new Promise(() => undefined),
    );
    const pending = createMcpEndpointHandler(rig.dependencies)(
      statusCall(acmeToken),
    );
    await vi.advanceTimersByTimeAsync(mcpRequestDeadlineMilliseconds - 1);
    expect(rig.logs).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({
      jsonrpc: "2.0",
      error: { code: -32603, message: "Request timed out" },
      id: null,
    });
    expect(rig.close).toHaveBeenCalledTimes(1);
    expect(rig.logs).toHaveLength(1);
    expect(rig.logs[0]).toMatchObject({ status: 503, outcome: "timeout" });
  });

  it("answers a timeout when authentication never returns", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const rig = newRig();
    vi.spyOn(rig.store, "authenticateMcpToken").mockReturnValue(
      new Promise(() => undefined),
    );
    const pending = createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, legacyInitialize),
    );
    await vi.advanceTimersByTimeAsync(mcpRequestDeadlineMilliseconds);
    expect((await pending).status).toBe(503);
    expect(rig.close).toHaveBeenCalledTimes(1);
    expect(rig.logs[0]).toMatchObject({ outcome: "timeout" });
  });

  it("leaves no timer behind after a request that finishes in time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const rig = newRig();
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(null, legacyInitialize),
    );
    expect(response.status).toBe(401);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sits well inside the route's 60 seconds", () => {
    expect(mcpRequestDeadlineMilliseconds).toBeLessThanOrEqual(30_000);
  });
});

describe("failures", () => {
  it("answers 500 without throwing when the database cannot be opened", async () => {
    const rig = newRig();
    rig.openDatabase.mockImplementation(() => {
      throw new Error("connection string leaked");
    });
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, legacyInitialize),
    );
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("leaked");
    expect(JSON.parse(text)).toStrictEqual({
      jsonrpc: "2.0",
      error: { code: -32603, message: "Internal error" },
      id: null,
    });
    expect(rig.logs[0]).toMatchObject({ status: 500, outcome: "error" });
  });

  it("answers 500 and closes the database when authentication throws", async () => {
    const rig = newRig();
    rig.store.failure = "authenticate";
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, legacyInitialize),
    );
    expect(response.status).toBe(500);
    expect(rig.close).toHaveBeenCalledTimes(1);
    expect(rig.logs).toHaveLength(1);
  });

  it("answers a tool failure as a tool error and still closes the database", async () => {
    const rig = newRig();
    rig.store.failure = "status";
    const response = await createMcpEndpointHandler(rig.dependencies)(
      statusCall(acmeToken),
    );
    expect(response.status).toBe(200);
    expect(JSON.stringify(await rpc(response))).toContain("tool_failed");
    expect(rig.close).toHaveBeenCalledTimes(1);
  });

  it("closes the database on every request that opened one, and survives a close failure", async () => {
    const rig = newRig();
    rig.close.mockRejectedValue(new Error("close failed"));
    const handle = createMcpEndpointHandler(rig.dependencies);
    for (const make of [
      () => mcpPost(null, legacyInitialize),
      () => mcpPost(unknownToken, legacyInitialize),
      () => statusCall(acmeToken),
    ]) {
      const response = await handle(make());
      expect(response.status).toBeLessThan(500);
    }
    expect(rig.openDatabase).toHaveBeenCalledTimes(3);
    expect(rig.close).toHaveBeenCalledTimes(3);
  });

  it("does not change the answer when the log sink throws", async () => {
    const rig = newRig({
      log: () => {
        throw new Error("sink down");
      },
    });
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, legacyInitialize),
    );
    expect(response.status).toBe(200);
  });

  it("answers the protocol's own errors without a stack", async () => {
    const rig = newRig();
    const response = await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(acmeToken, "{not json"),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.text()).not.toMatch(/\bat \S+ \(/u);
  });
});

describe("logging", () => {
  async function drive(rig: ReturnType<typeof newRig>) {
    const handle = createMcpEndpointHandler(rig.dependencies);
    const secret = {
      "x-sentinel": "HEADER-SENTINEL",
      cookie: "session=COOKIE-SENTINEL",
    };
    await handle(mcpPost(acmeToken, legacyInitialize, secret));
    await handle(
      mcpPost(
        acmeToken,
        legacyToolCall("provena_connection_status", { q: "ARGUMENT-SENTINEL" }),
        secret,
      ),
    );
    await handle(statusCall(acmeToken));
    await handle(mcpPost(unknownToken, legacyInitialize, secret));
    await handle(
      mcpPost(null, legacyInitialize, {
        origin: "https://evil.example.test",
        ...secret,
      }),
    );
    await handle(mcpPost(acmeToken, "{bad ARGUMENT-SENTINEL", secret));
  }

  it("writes exactly one line per request and nothing the caller sent", async () => {
    const rig = newRig();
    await drive(rig);
    expect(rig.logs).toHaveLength(6);
    const serialized = JSON.stringify(rig.logs);
    for (const secret of [
      acmeToken,
      unknownToken,
      sha256Hex(acmeToken),
      "ARGUMENT-SENTINEL",
      "HEADER-SENTINEL",
      "COOKIE-SENTINEL",
      "evil.example.test",
      acmeConnection.companyName,
      acmeConnection.contactName,
      acmeConnection.companyId,
      acmeConnection.connectionId,
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("writes the structured line through the workflows logger", async () => {
    const rig = newRig({ log: logMcpRequest });
    await createMcpEndpointHandler(rig.dependencies)(statusCall(acmeToken));
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        correlation_id: mcpEndpointCorrelationId,
        status: 200,
        outcome: "served",
        era: "legacy",
        tool: "provena_connection_status",
        tool_outcome: "ok",
        tool_call_count: 1,
        record_failure_count: 0,
        sdk_error: false,
        duration_ms: expect.any(Number) as number,
      },
      "mcp_request_completed",
    );
    const serialized = JSON.stringify(logger.info.mock.calls);
    expect(serialized).not.toContain(acmeToken);
    expect(serialized).not.toContain(acmeConnection.companyName);
  });

  it("writes closed codes for a refusal", async () => {
    const rig = newRig({ log: logMcpRequest });
    await createMcpEndpointHandler(rig.dependencies)(
      mcpPost(unknownToken, legacyInitialize),
    );
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: 401,
        outcome: "unauthenticated",
        era: null,
        tool: null,
        tool_outcome: null,
        tool_call_count: 0,
      }),
      "mcp_request_completed",
    );
  });
});
