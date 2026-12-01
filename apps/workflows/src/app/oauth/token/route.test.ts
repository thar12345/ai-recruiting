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
  formRequest,
  mcpRig,
  mcpRigCimdClientId,
  mcpRigClaudeCallback,
  mcpRigCorrelationId,
  mcpRigDynamicClientId,
  mcpRigResource,
  mcpRigVerifier,
} from "../../../test/mcp-oauth-rig";
import { createTokenHandler } from "./handler";

const logger = vi.mocked(workflowsLogger);
const url = "https://mcp.example.test/oauth/token";
const code = "c".repeat(43);
const refresh = "r".repeat(43);

const authorizationCode = {
  grant_type: "authorization_code",
  client_id: mcpRigDynamicClientId,
  code,
  redirect_uri: mcpRigClaudeCallback,
  code_verifier: mcpRigVerifier,
  resource: mcpRigResource,
};
const refreshGrant = {
  grant_type: "refresh_token",
  client_id: mcpRigCimdClientId,
  refresh_token: refresh,
};

function expectLog(
  outcome: string,
  status: number,
  kind: "cimd" | "dynamic" | null,
) {
  expect(logger.info).toHaveBeenCalledExactlyOnceWith(
    {
      endpoint: "token",
      outcome,
      status,
      client_kind: kind,
      correlation_id: mcpRigCorrelationId,
    },
    "mcp_oauth_request_completed",
  );
}

describe("token route", () => {
  it("answers 404 with an empty body and one log line when the gate is off or the config fails", async () => {
    const rig = mcpRig({ runtime: null });
    const response = await createTokenHandler(rig.dependencies)(
      formRequest(url, authorizationCode),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(rig.openStore).not.toHaveBeenCalled();
    expectLog("gate_closed", 404, null);
  });

  it("exchanges a code for a one-hour access token and a refresh token, uncached", async () => {
    const rig = mcpRig();
    const response = await createTokenHandler(rig.dependencies)(
      formRequest(url, authorizationCode),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(await response.json()).toStrictEqual({
      access_token: rig.crypto.issued[0],
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: rig.crypto.issued[1],
      scope: "context:write offline_access",
    });
    const command = rig.store.exchangeMcpAuthorizationCode.mock.calls[0]![0];
    expect(command).toMatchObject({
      clientId: mcpRigDynamicClientId,
      redirectUri: mcpRigClaudeCallback,
      resource: mcpRigResource,
      correlationId: mcpRigCorrelationId,
    });
    const serialized = JSON.stringify(command);
    for (const secret of [
      code,
      mcpRigVerifier,
      rig.crypto.issued[0]!,
      rig.crypto.issued[1]!,
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(rig.close).toHaveBeenCalledTimes(1);
    expectLog("issued", 200, "dynamic");
  });

  it("rotates a refresh token and returns a new pair", async () => {
    const rig = mcpRig();
    const response = await createTokenHandler(rig.dependencies)(
      formRequest(url, refreshGrant),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.refresh_token).toBe(rig.crypto.issued[1]);
    expect(body.refresh_token).not.toBe(refresh);
    expect(JSON.stringify(rig.store.refreshMcpToken.mock.calls)).not.toContain(
      refresh,
    );
    expectLog("issued", 200, "cimd");
  });

  it.each(["invalid_grant", "invalid_request"] as const)(
    "answers a %s from the store with 400",
    async (outcome) => {
      const rig = mcpRig();
      rig.store.exchangeMcpAuthorizationCode.mockResolvedValueOnce({ outcome });
      const response = await createTokenHandler(rig.dependencies)(
        formRequest(url, authorizationCode),
      );
      expect(response.status).toBe(400);
      expect(response.headers.get("pragma")).toBe("no-cache");
      expect(await response.json()).toStrictEqual({ error: outcome });
    },
  );

  it("answers an unknown client with 401 invalid_client", async () => {
    const rig = mcpRig();
    rig.store.exchangeMcpAuthorizationCode.mockResolvedValueOnce({
      outcome: "invalid_client",
    });
    const response = await createTokenHandler(rig.dependencies)(
      formRequest(url, authorizationCode),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toStrictEqual({ error: "invalid_client" });
    expectLog("invalid_client", 401, "dynamic");
  });

  it("answers a refresh for a scope the grant lacks with invalid_scope", async () => {
    const rig = mcpRig();
    rig.store.refreshMcpToken.mockResolvedValueOnce({
      outcome: "invalid_scope",
    });
    const response = await createTokenHandler(rig.dependencies)(
      formRequest(url, {
        ...refreshGrant,
        scope: "context:write offline_access",
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: "invalid_scope" });
  });

  it("answers a reused refresh token with invalid_grant", async () => {
    const rig = mcpRig();
    rig.store.refreshMcpToken.mockResolvedValueOnce({
      outcome: "invalid_grant",
    });
    const response = await createTokenHandler(rig.dependencies)(
      formRequest(url, refreshGrant),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: "invalid_grant" });
    expectLog("invalid_grant", 400, "cimd");
  });

  it.each([
    [
      "a code with a malformed value",
      { ...authorizationCode, code: "short" },
      "invalid_grant",
    ],
    [
      "a malformed verifier",
      { ...authorizationCode, code_verifier: "short" },
      "invalid_grant",
    ],
    ["no code", { ...authorizationCode, code: undefined }, "invalid_request"],
    [
      "no verifier",
      { ...authorizationCode, code_verifier: undefined },
      "invalid_request",
    ],
    [
      "no redirect_uri",
      { ...authorizationCode, redirect_uri: undefined },
      "invalid_request",
    ],
    [
      "no resource",
      { ...authorizationCode, resource: undefined },
      "invalid_request",
    ],
    [
      "an empty redirect_uri",
      { ...authorizationCode, redirect_uri: "" },
      "invalid_request",
    ],
    [
      "an empty resource",
      { ...authorizationCode, resource: "" },
      "invalid_request",
    ],
    [
      "an over-long redirect_uri",
      {
        ...authorizationCode,
        redirect_uri: `https://x.test/${"a".repeat(2048)}`,
      },
      "invalid_grant",
    ],
    [
      "an over-long resource",
      { ...authorizationCode, resource: "r".repeat(2049) },
      "invalid_grant",
    ],
    [
      "an empty refresh resource",
      { ...refreshGrant, resource: "" },
      "invalid_request",
    ],
    [
      "an over-long refresh resource",
      { ...refreshGrant, resource: "r".repeat(2049) },
      "invalid_grant",
    ],
    [
      "no client_id",
      { ...authorizationCode, client_id: undefined },
      "invalid_request",
    ],
    [
      "no grant_type",
      { ...authorizationCode, grant_type: undefined },
      "invalid_request",
    ],
    [
      "an unsupported grant type",
      { ...authorizationCode, grant_type: "client_credentials" },
      "unsupported_grant_type",
    ],
    [
      "the password grant",
      { ...authorizationCode, grant_type: "password" },
      "unsupported_grant_type",
    ],
    [
      "a refresh token of the wrong shape",
      { ...refreshGrant, refresh_token: "short" },
      "invalid_grant",
    ],
    [
      "no refresh token",
      { ...refreshGrant, refresh_token: undefined },
      "invalid_request",
    ],
    [
      "an unknown refresh scope",
      { ...refreshGrant, scope: "admin" },
      "invalid_scope",
    ],
  ])("refuses %s before the store with %s", async (_label, fields, error) => {
    const rig = mcpRig();
    const defined = Object.fromEntries(
      Object.entries(fields).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    );
    const response = await createTokenHandler(rig.dependencies)(
      formRequest(url, defined),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error });
    expect(rig.store.exchangeMcpAuthorizationCode).not.toHaveBeenCalled();
    expect(rig.store.refreshMcpToken).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls[0]![0]).toMatchObject({
      endpoint: "token",
      outcome: error,
      status: 400,
    });
  });

  it.each([
    [
      "a JSON body",
      () =>
        new Request(url, {
          method: "POST",
          body: JSON.stringify(authorizationCode),
          headers: { "content-type": "application/json" },
        }),
    ],
    [
      "no content type",
      () =>
        new Request(url, {
          method: "POST",
          body: new URLSearchParams(authorizationCode).toString(),
        }),
    ],
    [
      "a repeated parameter",
      () =>
        new Request(url, {
          method: "POST",
          body: `${new URLSearchParams(authorizationCode).toString()}&code=other`,
          headers: { "content-type": "application/x-www-form-urlencoded" },
        }),
    ],
    [
      "a body over 8 KiB",
      () =>
        formRequest(url, {
          ...authorizationCode,
          padding: "x".repeat(9 * 1024),
        }),
    ],
  ])("refuses %s with 400 invalid_request", async (_label, build) => {
    const rig = mcpRig();
    const response = await createTokenHandler(rig.dependencies)(build());
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: "invalid_request" });
    expect(rig.openStore).not.toHaveBeenCalled();
    expectLog("invalid_request", 400, null);
  });

  it("answers 503 server_error when the store fails or the database cannot be opened", async () => {
    const rig = mcpRig();
    rig.store.exchangeMcpAuthorizationCode.mockRejectedValueOnce(
      new Error("down"),
    );
    const failed = await createTokenHandler(rig.dependencies)(
      formRequest(url, authorizationCode),
    );
    expect(failed.status).toBe(503);
    expect(await failed.json()).toStrictEqual({ error: "server_error" });
    expectLog("server_error", 503, "dynamic");
    rig.openStore.mockImplementationOnce(() => {
      throw new Error("no pool");
    });
    const unopened = await createTokenHandler(rig.dependencies)(
      formRequest(url, authorizationCode),
    );
    expect(unopened.status).toBe(503);
    expect(await unopened.json()).toStrictEqual({ error: "server_error" });
  });

  it("writes one line per request with no code, verifier, token or client id", async () => {
    const rig = mcpRig();
    await createTokenHandler(rig.dependencies)(
      formRequest(url, authorizationCode),
    );
    rig.store.exchangeMcpAuthorizationCode.mockResolvedValueOnce({
      outcome: "invalid_grant",
    });
    await createTokenHandler(rig.dependencies)(
      formRequest(url, authorizationCode),
    );
    expect(logger.info).toHaveBeenCalledTimes(2);
    const serialized = JSON.stringify(logger.info.mock.calls);
    for (const value of [
      code,
      mcpRigVerifier,
      mcpRigDynamicClientId,
      mcpRigClaudeCallback,
      rig.crypto.issued[0]!,
    ]) {
      expect(serialized).not.toContain(value);
    }
  });

  it("runs on the Node.js runtime with an explicit duration under Claude's limit", () => {
    const source = readFileSync(new URL("route.ts", import.meta.url), "utf8");
    expect(source).toContain('export const runtime = "nodejs";');
    expect(source).toContain('export const dynamic = "force-dynamic";');
    expect(source).toMatch(/export const maxDuration = 10;/u);
    expect(source).toContain("export function POST");
  });
});
