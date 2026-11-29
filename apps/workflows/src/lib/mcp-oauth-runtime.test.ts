// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { workflowsLogger } from "../observability";
import {
  handleMcpOAuthRequest,
  loadMcpOAuthRuntime,
  withMcpOAuthStore,
} from "./mcp-oauth-runtime";
import { mcpRig, mcpRigCorrelationId } from "../test/mcp-oauth-rig";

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
} as const;

function stubEnvironment(extra: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries({
    ...localEnvironment,
    ...extra,
  })) {
    vi.stubEnv(name, value);
  }
}

const enabled = {
  MCP_CONNECT_ENABLED: "1",
  MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3001",
  MCP_OAUTH_REDIRECT_ALLOWLIST:
    "https://claude.ai/api/mcp/auth_callback,http://localhost/callback",
} as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the MCP OAuth gate", () => {
  it("opens only for the exact gate value with a valid origin and allow-list", () => {
    stubEnvironment(enabled);
    expect(loadMcpOAuthRuntime()).toStrictEqual({
      context: {
        publicOrigin: "http://127.0.0.1:3001",
        appOrigin: "http://127.0.0.1:3000",
        redirectAllowlist: [
          "https://claude.ai/api/mcp/auth_callback",
          "http://localhost/callback",
        ],
      },
      databaseUrl: localEnvironment.WORKER_DATABASE_URL,
    });
  });

  it.each([undefined, ""])("stays closed for the gate value %j", (value) => {
    stubEnvironment({ ...enabled, MCP_CONNECT_ENABLED: value ?? "" });
    expect(loadMcpOAuthRuntime()).toBeNull();
  });

  it.each(["0", "true", "yes", "01", " 1", "1 "])(
    "stays closed for the non-literal gate %j",
    (value) => {
      stubEnvironment({ ...enabled, MCP_CONNECT_ENABLED: value });
      expect(loadMcpOAuthRuntime()).toBeNull();
    },
  );

  it("stays closed when the gate is on but the origin or allow-list is missing or invalid", () => {
    stubEnvironment({ ...enabled, MCP_PUBLIC_ORIGIN: "" });
    expect(loadMcpOAuthRuntime()).toBeNull();
    vi.unstubAllEnvs();
    stubEnvironment({ ...enabled, MCP_OAUTH_REDIRECT_ALLOWLIST: "" });
    expect(loadMcpOAuthRuntime()).toBeNull();
    vi.unstubAllEnvs();
    stubEnvironment({
      ...enabled,
      MCP_OAUTH_REDIRECT_ALLOWLIST: "https://claude.ai/*",
    });
    expect(loadMcpOAuthRuntime()).toBeNull();
    vi.unstubAllEnvs();
    stubEnvironment({ ...enabled, MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3999" });
    expect(loadMcpOAuthRuntime()).toBeNull();
  });

  it("stays closed when the rest of the configuration cannot load", () => {
    stubEnvironment({ ...enabled, WORKER_DATABASE_URL: "" });
    expect(loadMcpOAuthRuntime()).toBeNull();
  });
});

describe("the MCP OAuth request frame", () => {
  const logger = vi.mocked(workflowsLogger);

  it("answers 404 with an empty body and one log line when the gate is closed", async () => {
    const rig = mcpRig({ runtime: null });
    const run = vi.fn();
    const response = await handleMcpOAuthRequest(
      rig.dependencies,
      "token",
      run,
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(run).not.toHaveBeenCalled();
    expect(rig.openStore).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        endpoint: "token",
        outcome: "gate_closed",
        status: 404,
        client_kind: null,
        correlation_id: mcpRigCorrelationId,
      },
      "mcp_oauth_request_completed",
    );
  });

  it("logs the closed outcome the route reports", async () => {
    const rig = mcpRig();
    const response = await handleMcpOAuthRequest(
      rig.dependencies,
      "authorize",
      () => ({
        response: new Response(null, { status: 302 }),
        outcome: "invalid_target",
        clientKind: "cimd",
      }),
    );
    expect(response.status).toBe(302);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        endpoint: "authorize",
        outcome: "invalid_target",
        status: 302,
        client_kind: "cimd",
        correlation_id: mcpRigCorrelationId,
      },
      "mcp_oauth_request_completed",
    );
  });

  it.each([
    ["authorize", 503, "text/html; charset=utf-8"],
    ["register", 503, "application/json"],
    ["token", 503, "application/json"],
    ["revoke", 503, "application/json"],
    ["protected_resource", 500, null],
  ] as const)(
    "answers a route that throws on %s with a closed %i",
    async (endpoint, status, contentType) => {
      const rig = mcpRig();
      const response = await handleMcpOAuthRequest(
        rig.dependencies,
        endpoint,
        () => {
          throw new Error("secret detail that must not leave");
        },
      );
      expect(response.status).toBe(status);
      expect(response.headers.get("content-type")).toBe(contentType);
      expect(await response.text()).not.toContain("secret detail");
      expect(logger.info).toHaveBeenCalledExactlyOnceWith(
        {
          endpoint,
          outcome: "unexpected_failure",
          status,
          client_kind: null,
          correlation_id: mcpRigCorrelationId,
        },
        "mcp_oauth_request_completed",
      );
      expect(JSON.stringify(logger.info.mock.calls)).not.toContain("secret");
    },
  );

  it("always closes the database it opened", async () => {
    const rig = mcpRig();
    const runtime = rig.dependencies.loadRuntime()!;
    await expect(
      withMcpOAuthStore(rig.dependencies, runtime, async () => "done"),
    ).resolves.toBe("done");
    expect(rig.openStore).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic",
    );
    expect(rig.close).toHaveBeenCalledTimes(1);
    await expect(
      withMcpOAuthStore(rig.dependencies, runtime, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(rig.close).toHaveBeenCalledTimes(2);
    rig.close.mockRejectedValueOnce(new Error("close failed"));
    await expect(
      withMcpOAuthStore(rig.dependencies, runtime, async () => "ok"),
    ).resolves.toBe("ok");
  });
});
