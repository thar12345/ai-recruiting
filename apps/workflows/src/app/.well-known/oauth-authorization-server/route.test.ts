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
import { mcpRig, mcpRigCorrelationId } from "../../../test/mcp-oauth-rig";
import { createAuthorizationServerHandler } from "./handler";

const logger = vi.mocked(workflowsLogger);

describe("authorization server metadata route", () => {
  it("answers 404 with an empty body and one log line when the gate is off or the config fails", async () => {
    const rig = mcpRig({ runtime: null });
    const response = await createAuthorizationServerHandler(rig.dependencies)();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        endpoint: "authorization_server",
        outcome: "gate_closed",
        status: 404,
        client_kind: null,
        correlation_id: mcpRigCorrelationId,
      },
      "mcp_oauth_request_completed",
    );
  });

  it("publishes the exact RFC 8414 document without opening a database", async () => {
    const rig = mcpRig();
    const response = await createAuthorizationServerHandler(rig.dependencies)();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({
      issuer: "https://mcp.example.test",
      authorization_endpoint: "https://mcp.example.test/oauth/authorize",
      token_endpoint: "https://mcp.example.test/oauth/token",
      registration_endpoint: "https://mcp.example.test/oauth/register",
      revocation_endpoint: "https://mcp.example.test/oauth/revoke",
      scopes_supported: ["context:write", "offline_access"],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
    expect(rig.openStore).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        endpoint: "authorization_server",
        outcome: "ok",
        status: 200,
        client_kind: null,
        correlation_id: mcpRigCorrelationId,
      },
      "mcp_oauth_request_completed",
    );
  });

  it("runs on the Node.js runtime with an explicit duration", () => {
    const source = readFileSync(new URL("route.ts", import.meta.url), "utf8");
    expect(source).toContain('export const runtime = "nodejs";');
    expect(source).toContain('export const dynamic = "force-dynamic";');
    expect(source).toMatch(/export const maxDuration = 5;/u);
    expect(source).toContain("export function GET");
  });
});
