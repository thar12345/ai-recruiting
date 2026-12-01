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
  mcpRigClaudeCallback,
  mcpRigCorrelationId,
  mcpRigDynamicClientId,
} from "../../../test/mcp-oauth-rig";
import { createRegisterHandler } from "./handler";

const logger = vi.mocked(workflowsLogger);
const url = "https://mcp.example.test/oauth/register";

function jsonRequest(body: unknown, contentType = "application/json"): Request {
  return new Request(url, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": contentType },
  });
}

function loggedLine(outcome: string, status: number) {
  return [
    {
      endpoint: "register",
      outcome,
      status,
      client_kind: "dynamic",
      correlation_id: mcpRigCorrelationId,
    },
    "mcp_oauth_request_completed",
  ];
}

describe("client registration route", () => {
  it("answers 404 with an empty body and one log line when the gate is off or the config fails", async () => {
    const rig = mcpRig({ runtime: null });
    const response = await createRegisterHandler(rig.dependencies)(
      jsonRequest({ redirect_uris: [mcpRigClaudeCallback] }),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(rig.openStore).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        endpoint: "register",
        outcome: "gate_closed",
        status: 404,
        client_kind: null,
        correlation_id: mcpRigCorrelationId,
      },
      "mcp_oauth_request_completed",
    );
  });

  it("registers a public client and answers 201 with its public metadata", async () => {
    const rig = mcpRig();
    const response = await createRegisterHandler(rig.dependencies)(
      jsonRequest({
        redirect_uris: [mcpRigClaudeCallback],
        client_name: "Claude",
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        client_secret: "never stored",
      }),
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({
      client_id: mcpRigDynamicClientId,
      client_id_issued_at: 1_795_953_600,
      client_name: "Claude",
      redirect_uris: [mcpRigClaudeCallback],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
    expect(
      JSON.stringify(rig.store.registerMcpOAuthClient.mock.calls),
    ).not.toContain("never stored");
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      ...loggedLine("registered", 201),
    );
    expect(rig.close).toHaveBeenCalledTimes(1);
  });

  it("returns the same client for an identical repeat", async () => {
    const rig = mcpRig();
    const handle = createRegisterHandler(rig.dependencies);
    const body = { redirect_uris: [mcpRigClaudeCallback] };
    const first = await (await handle(jsonRequest(body))).json();
    const second = await (await handle(jsonRequest(body))).json();
    expect(second.client_id).toBe(first.client_id);
  });

  it.each([
    [
      "a redirect URI off the allow-list",
      { redirect_uris: ["https://evil.example/cb"] },
      "invalid_redirect_uri",
    ],
    [
      "a mix of allowed and forbidden redirects",
      { redirect_uris: [mcpRigClaudeCallback, "https://evil.example/cb"] },
      "invalid_redirect_uri",
    ],
    [
      "a loopback path off the allow-list",
      { redirect_uris: ["http://localhost:5555/other"] },
      "invalid_redirect_uri",
    ],
    [
      "a confidential auth method",
      {
        redirect_uris: [mcpRigClaudeCallback],
        token_endpoint_auth_method: "client_secret_basic",
      },
      "invalid_client_metadata",
    ],
    [
      "the password grant",
      { redirect_uris: [mcpRigClaudeCallback], grant_types: ["password"] },
      "invalid_client_metadata",
    ],
    [
      "the implicit grant beside a good one",
      {
        redirect_uris: [mcpRigClaudeCallback],
        grant_types: ["authorization_code", "implicit"],
      },
      "invalid_client_metadata",
    ],
    [
      "the token response type",
      { redirect_uris: [mcpRigClaudeCallback], response_types: ["token"] },
      "invalid_client_metadata",
    ],
    ["no redirect URIs", {}, "invalid_client_metadata"],
    [
      "an empty redirect list",
      { redirect_uris: [] },
      "invalid_client_metadata",
    ],
    ["a JSON array body", [mcpRigClaudeCallback], "invalid_client_metadata"],
  ])("refuses %s with 400 and stores nothing", async (_label, body, error) => {
    const rig = mcpRig();
    const response = await createRegisterHandler(rig.dependencies)(
      jsonRequest(body),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error });
    expect(rig.store.registerMcpOAuthClient).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      ...loggedLine(error, 400),
    );
  });

  it.each([
    [
      "a form content type",
      "redirect_uris=x",
      "application/x-www-form-urlencoded",
    ],
    ["malformed JSON", "{", "application/json"],
    ["an empty body", "", "application/json"],
    [
      "a body over 16 KiB",
      JSON.stringify({
        redirect_uris: [mcpRigClaudeCallback],
        client_name: "n".repeat(17 * 1024),
      }),
      "application/json",
    ],
  ])(
    "refuses %s with 400 and stores nothing",
    async (_label, body, contentType) => {
      const rig = mcpRig();
      const response = await createRegisterHandler(rig.dependencies)(
        jsonRequest(body, contentType),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toStrictEqual({
        error: "invalid_client_metadata",
      });
      expect(rig.store.registerMcpOAuthClient).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledExactlyOnceWith(
        ...loggedLine("invalid_client_metadata", 400),
      );
    },
  );

  it("answers 503 when the store is unavailable", async () => {
    const rig = mcpRig();
    rig.store.registerMcpOAuthClient.mockRejectedValueOnce(new Error("down"));
    const response = await createRegisterHandler(rig.dependencies)(
      jsonRequest({ redirect_uris: [mcpRigClaudeCallback] }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toStrictEqual({ error: "server_error" });
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      ...loggedLine("unavailable", 503),
    );
  });

  it("answers 503 when the database cannot be opened", async () => {
    const rig = mcpRig();
    rig.openStore.mockImplementationOnce(() => {
      throw new Error("no pool");
    });
    const response = await createRegisterHandler(rig.dependencies)(
      jsonRequest({ redirect_uris: [mcpRigClaudeCallback] }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toStrictEqual({ error: "server_error" });
  });

  it("writes one line that holds no redirect, name or secret", async () => {
    const rig = mcpRig();
    await createRegisterHandler(rig.dependencies)(
      jsonRequest({
        redirect_uris: ["https://evil.example/cb?secret=1"],
        client_name: "Secret Name",
      }),
    );
    expect(logger.info).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(logger.info.mock.calls);
    for (const value of ["evil.example", "secret", "Secret Name"]) {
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
