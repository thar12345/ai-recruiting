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
import { createProtectedResourceHandler } from "./handler";

const logger = vi.mocked(workflowsLogger);

describe("protected resource metadata route", () => {
  it("answers 404 with an empty body and one log line when the gate is off or the config fails", async () => {
    const rig = mcpRig({ runtime: null });
    const response = await createProtectedResourceHandler(rig.dependencies)();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        endpoint: "protected_resource",
        outcome: "gate_closed",
        status: 404,
        client_kind: null,
        correlation_id: mcpRigCorrelationId,
      },
      "mcp_oauth_request_completed",
    );
  });

  it("publishes the exact RFC 9728 document without opening a database", async () => {
    const rig = mcpRig();
    const response = await createProtectedResourceHandler(rig.dependencies)();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toStrictEqual({
      resource: "https://mcp.example.test/mcp",
      authorization_servers: ["https://mcp.example.test"],
      scopes_supported: ["context:write"],
      bearer_methods_supported: ["header"],
      resource_name: "Provena",
    });
    expect(rig.openStore).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      {
        endpoint: "protected_resource",
        outcome: "ok",
        status: 200,
        client_kind: null,
        correlation_id: mcpRigCorrelationId,
      },
      "mcp_oauth_request_completed",
    );
  });

  it("runs on the Node.js runtime with an explicit duration, on both discovery paths", () => {
    for (const file of ["route.ts", "mcp/route.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source).toContain('export const runtime = "nodejs";');
      expect(source).toContain('export const dynamic = "force-dynamic";');
      expect(source).toMatch(/export const maxDuration = 5;/u);
      expect(source).toContain("export function GET");
      expect(source).not.toContain("export function POST");
    }
  });
});
