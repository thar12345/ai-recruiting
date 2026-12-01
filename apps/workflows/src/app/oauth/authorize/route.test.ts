// @vitest-environment node

import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { workflowsLogger } from "../../../observability";
import {
  mcpRig,
  mcpRigCimdClientId,
  mcpRigChallenge,
  mcpRigClaudeCallback,
  mcpRigCorrelationId,
  mcpRigDynamicClientId,
  mcpRigResource,
} from "../../../test/mcp-oauth-rig";
import { createAuthorizeHandler } from "./handler";

const logger = vi.mocked(workflowsLogger);
const issuer = "https://mcp.example.test";

const registered = {
  outcome: "loaded" as const,
  clientId: mcpRigDynamicClientId,
  kind: "dynamic" as const,
  clientName: "Claude",
  redirectUris: [mcpRigClaudeCallback],
  metadataFetchedAt: null,
};

function authorizeRequest(
  overrides: Readonly<Record<string, string | null>> = {},
): Request {
  const values: Record<string, string | null> = {
    client_id: mcpRigDynamicClientId,
    redirect_uri: mcpRigClaudeCallback,
    response_type: "code",
    state: "state-secret-value",
    code_challenge: mcpRigChallenge,
    code_challenge_method: "S256",
    resource: mcpRigResource,
    scope: "context:write offline_access",
    ...overrides,
  };
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== null) query.set(name, value);
  }
  return new Request(`${issuer}/oauth/authorize?${query.toString()}`);
}

function expectLog(
  outcome: string,
  status: number,
  kind: "cimd" | "dynamic" | null,
) {
  expect(logger.info).toHaveBeenCalledExactlyOnceWith(
    {
      endpoint: "authorize",
      outcome,
      status,
      client_kind: kind,
      correlation_id: mcpRigCorrelationId,
    },
    "mcp_oauth_request_completed",
  );
}

describe("authorize route", () => {
  it("answers 404 with an empty body and one log line when the gate is off or the config fails", async () => {
    const rig = mcpRig({ runtime: null });
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest(),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(rig.openStore).not.toHaveBeenCalled();
    expect(rig.fetcher.fetch).not.toHaveBeenCalled();
    expectLog("gate_closed", 404, null);
  });

  it("stores the request under a handle hash and redirects to the consent page", async () => {
    const rig = mcpRig();
    rig.store.loadMcpOAuthClient.mockResolvedValue(registered);
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest(),
    );
    expect(response.status).toBe(302);
    const handle = rig.crypto.issued[0]!;
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/mcp/authorize/${handle}`,
    );
    expect(handle).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(rig.store.beginMcpAuthorization).toHaveBeenCalledTimes(1);
    const stored = rig.store.beginMcpAuthorization.mock.calls[0]![0];
    expect(stored.handleHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(JSON.stringify(stored)).not.toContain(handle);
    expect(stored).toMatchObject({
      clientId: mcpRigDynamicClientId,
      redirectUri: mcpRigClaudeCallback,
      codeChallenge: mcpRigChallenge,
      resource: mcpRigResource,
      scopes: ["context:write", "offline_access"],
      state: "state-secret-value",
    });
    // One store to load the client and one to store the request, each closed.
    expect(rig.openStore).toHaveBeenCalledTimes(2);
    expect(rig.close).toHaveBeenCalledTimes(2);
    expectLog("redirect", 302, "dynamic");
  });

  it("accepts a Claude Code loopback redirect on any port for a metadata document client", async () => {
    const rig = mcpRig();
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest({
        client_id: mcpRigCimdClientId,
        redirect_uri: "http://localhost:53682/callback",
      }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain(
      "/connect/mcp/authorize/",
    );
    expect(rig.fetcher.fetch).toHaveBeenCalledExactlyOnceWith(
      mcpRigCimdClientId,
    );
    expectLog("redirect", 302, "cimd");
  });

  it("holds no database connection open while it fetches a metadata document", async () => {
    const rig = mcpRig();
    const openDuringFetch: number[] = [];
    rig.fetcher.fetch.mockImplementation(async () => {
      openDuringFetch.push(
        rig.openStore.mock.calls.length - rig.close.mock.calls.length,
      );
      return {
        ok: true,
        document: {
          client_id: mcpRigCimdClientId,
          redirect_uris: ["http://localhost/callback"],
        },
      };
    });
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest({
        client_id: mcpRigCimdClientId,
        redirect_uri: "http://localhost:53682/callback",
      }),
    );
    expect(response.status).toBe(302);
    expect(openDuringFetch).toStrictEqual([0]);
    expect(rig.openStore).toHaveBeenCalledTimes(3);
    expect(rig.close).toHaveBeenCalledTimes(3);
  });

  it("closes the store before a stalled or failed fetch ends the request", async () => {
    const rig = mcpRig();
    rig.fetcher.fetch.mockResolvedValue({ ok: false, reason: "timeout" });
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest({
        client_id: mcpRigCimdClientId,
        redirect_uri: "http://localhost:53682/callback",
      }),
    );
    expect(response.status).toBe(400);
    expect(rig.openStore).toHaveBeenCalledTimes(1);
    expect(rig.close).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no client_id", { client_id: null }, "invalid_client"],
    [
      "an unknown client",
      { client_id: "9b671a64-40d5-491e-99b0-da01ff1f3341" },
      "invalid_client",
    ],
    ["a malformed client_id", { client_id: "not a client" }, "invalid_client"],
    [
      "an http metadata document client",
      { client_id: "http://claude.ai/oauth/meta" },
      "invalid_client",
    ],
    ["no redirect_uri", { redirect_uri: null }, "invalid_redirect_uri"],
    [
      "a redirect URI off the allow-list",
      { redirect_uri: "https://evil.example/cb" },
      "invalid_redirect_uri",
    ],
    [
      "a redirect URI the client did not register",
      { redirect_uri: "http://localhost:5555/callback" },
      "invalid_redirect_uri",
    ],
    [
      "an http look-alike of the Claude callback",
      { redirect_uri: "http://claude.ai/api/mcp/auth_callback" },
      "invalid_redirect_uri",
    ],
  ])(
    "shows a 400 error page and never redirects for %s",
    async (_label, overrides, reason) => {
      const rig = mcpRig();
      rig.store.loadMcpOAuthClient.mockImplementation(async (clientId) =>
        clientId === mcpRigDynamicClientId
          ? registered
          : { outcome: "not_found" },
      );
      const response = await createAuthorizeHandler(rig.dependencies)(
        authorizeRequest(overrides),
      );
      const text = await response.text();
      expect(response.status).toBe(400);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("content-type")).toBe(
        "text/html; charset=utf-8",
      );
      expect(response.headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(text).not.toContain("evil.example");
      expect(text).not.toContain("state-secret-value");
      expect(rig.store.beginMcpAuthorization).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.info.mock.calls[0]![0]).toMatchObject({
        endpoint: "authorize",
        outcome: reason,
        status: 400,
      });
    },
  );

  describe("a metadata document client that cannot be trusted", () => {
    const request = () =>
      authorizeRequest({
        client_id: mcpRigCimdClientId,
        redirect_uri: "http://localhost:53682/callback",
      });

    it.each([
      ["blocked_destination" as const],
      ["timeout" as const],
      ["http_status" as const],
      ["unsupported_type" as const],
      ["too_large" as const],
      ["invalid_json" as const],
      ["fetch_failed" as const],
    ])("shows the error page when the fetch fails with %s", async (reason) => {
      const rig = mcpRig();
      rig.fetcher.fetch.mockResolvedValue({ ok: false, reason });
      const response = await createAuthorizeHandler(rig.dependencies)(
        request(),
      );
      expect(response.status).toBe(400);
      expect(response.headers.get("location")).toBeNull();
      expect(rig.store.registerMcpOAuthClient).not.toHaveBeenCalled();
      expect(rig.store.beginMcpAuthorization).not.toHaveBeenCalled();
      expectLog("client_metadata_unavailable", 400, "cimd");
    });

    it.each([
      [
        "a client_id that differs from the URL",
        {
          client_id: "https://claude.ai/oauth/other",
          redirect_uris: ["http://localhost/callback"],
        },
      ],
      ["a missing client_id", { redirect_uris: ["http://localhost/callback"] }],
      [
        "a redirect URI off the allow-list",
        {
          client_id: mcpRigCimdClientId,
          redirect_uris: ["https://evil.example/cb"],
        },
      ],
      [
        "a confidential auth method",
        {
          client_id: mcpRigCimdClientId,
          redirect_uris: ["http://localhost/callback"],
          token_endpoint_auth_method: "client_secret_basic",
        },
      ],
    ])(
      "shows the error page for a document with %s",
      async (_label, document) => {
        const rig = mcpRig();
        rig.fetcher.fetch.mockResolvedValue({ ok: true, document });
        const response = await createAuthorizeHandler(rig.dependencies)(
          request(),
        );
        expect(response.status).toBe(400);
        expect(response.headers.get("location")).toBeNull();
        expect(rig.store.beginMcpAuthorization).not.toHaveBeenCalled();
      },
    );
  });

  it.each([
    [
      "a wrong resource",
      { resource: "https://mcp.example.test/other" },
      "invalid_target",
    ],
    ["no resource", { resource: null }, "invalid_request"],
    ["an unknown scope", { scope: "context:write admin" }, "invalid_scope"],
    [
      "the plain challenge method",
      { code_challenge_method: "plain" },
      "invalid_request",
    ],
    ["no challenge method", { code_challenge_method: null }, "invalid_request"],
    ["a malformed challenge", { code_challenge: "short" }, "invalid_request"],
    ["no response_type", { response_type: null }, "invalid_request"],
    [
      "the token response type",
      { response_type: "token" },
      "unsupported_response_type",
    ],
  ])(
    "redirects %s to the client with the standard error, state and issuer",
    async (_label, overrides, error) => {
      const rig = mcpRig();
      rig.store.loadMcpOAuthClient.mockResolvedValue(registered);
      const response = await createAuthorizeHandler(rig.dependencies)(
        authorizeRequest(overrides),
      );
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(
        `${mcpRigClaudeCallback}?error=${error}&state=state-secret-value&iss=${encodeURIComponent(issuer)}`,
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(rig.store.beginMcpAuthorization).not.toHaveBeenCalled();
      expectLog(error, 302, "dynamic");
    },
  );

  it("redirects a missing state without a state and with invalid_request", async () => {
    const rig = mcpRig();
    rig.store.loadMcpOAuthClient.mockResolvedValue(registered);
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest({ state: null }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      `${mcpRigClaudeCallback}?error=invalid_request&iss=${encodeURIComponent(issuer)}`,
    );
    expectLog("invalid_request", 302, "dynamic");
  });

  it("returns the error to a loopback redirect with its port", async () => {
    const rig = mcpRig();
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest({
        client_id: mcpRigCimdClientId,
        redirect_uri: "http://127.0.0.1:53682/callback",
        resource: "https://elsewhere.example.test/mcp",
      }),
    );
    expect(response.headers.get("location")).toMatch(
      /^http:\/\/127\.0\.0\.1:53682\/callback\?error=invalid_target&state=state-secret-value&iss=/u,
    );
  });

  it("redirects temporarily_unavailable once the redirect is trusted and the store fails", async () => {
    const rig = mcpRig();
    rig.store.loadMcpOAuthClient.mockResolvedValue(registered);
    rig.store.beginMcpAuthorization.mockRejectedValueOnce(new Error("down"));
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest(),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      `${mcpRigClaudeCallback}?error=temporarily_unavailable&state=state-secret-value&iss=${encodeURIComponent(issuer)}`,
    );
    expectLog("temporarily_unavailable", 302, "dynamic");
  });

  it("shows a 503 page when the client cannot be loaded at all", async () => {
    const rig = mcpRig();
    rig.store.loadMcpOAuthClient.mockRejectedValueOnce(new Error("down"));
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest(),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("location")).toBeNull();
    expectLog("temporarily_unavailable", 503, "dynamic");
  });

  it("shows a 503 page when the database cannot be opened", async () => {
    const rig = mcpRig();
    rig.openStore.mockImplementationOnce(() => {
      throw new Error("no pool");
    });
    const response = await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest(),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("location")).toBeNull();
  });

  it("refuses a repeated redirect_uri on the page and a repeated state at the redirect", async () => {
    const rig = mcpRig();
    rig.store.loadMcpOAuthClient.mockResolvedValue(registered);
    const handle = createAuthorizeHandler(rig.dependencies);
    const twice = new Request(
      `${authorizeRequest().url}&redirect_uri=${encodeURIComponent("https://evil.example/cb")}`,
    );
    expect((await handle(twice)).status).toBe(400);
    const stated = new Request(`${authorizeRequest().url}&state=other`);
    const response = await handle(stated);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("error=invalid_request");
  });

  it("writes one content-free line per request", async () => {
    const rig = mcpRig();
    rig.store.loadMcpOAuthClient.mockResolvedValue(registered);
    await createAuthorizeHandler(rig.dependencies)(
      authorizeRequest({ resource: "https://secret.example.test/mcp" }),
    );
    expect(logger.info).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(logger.info.mock.calls);
    for (const value of [
      "state-secret-value",
      mcpRigDynamicClientId,
      mcpRigClaudeCallback,
      mcpRigChallenge,
      "secret.example.test",
    ]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("runs on the Node.js runtime with an explicit duration", () => {
    const source = readFileSync(new URL("route.ts", import.meta.url), "utf8");
    expect(source).toContain('export const runtime = "nodejs";');
    expect(source).toContain('export const dynamic = "force-dynamic";');
    expect(source).toMatch(/export const maxDuration = 15;/u);
    expect(source).toContain("export function GET");
  });
});
