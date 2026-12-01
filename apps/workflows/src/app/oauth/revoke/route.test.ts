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
  mcpRigCorrelationId,
  mcpRigDynamicClientId,
} from "../../../test/mcp-oauth-rig";
import { createRevokeHandler } from "./handler";

const logger = vi.mocked(workflowsLogger);
const url = "https://mcp.example.test/oauth/revoke";
const token = "t".repeat(43);

function expectLog(
  outcome: string,
  status: number,
  kind: "cimd" | "dynamic" | null,
) {
  expect(logger.info).toHaveBeenCalledExactlyOnceWith(
    {
      endpoint: "revoke",
      outcome,
      status,
      client_kind: kind,
      correlation_id: mcpRigCorrelationId,
    },
    "mcp_oauth_request_completed",
  );
}

describe("revoke route", () => {
  it("answers 404 with an empty body and one log line when the gate is off or the config fails", async () => {
    const rig = mcpRig({ runtime: null });
    const response = await createRevokeHandler(rig.dependencies)(
      formRequest(url, { token }),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(rig.openStore).not.toHaveBeenCalled();
    expectLog("gate_closed", 404, null);
  });

  it("revokes by token hash and answers an empty 200", async () => {
    const rig = mcpRig();
    const response = await createRevokeHandler(rig.dependencies)(
      formRequest(url, {
        token,
        token_type_hint: "refresh_token",
        client_id: mcpRigDynamicClientId,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const command = rig.store.revokeMcpGrant.mock.calls[0]![0];
    expect(command).toStrictEqual({
      tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      clientId: mcpRigDynamicClientId,
      correlationId: mcpRigCorrelationId,
    });
    expect(JSON.stringify(command)).not.toContain(token);
    expect(rig.close).toHaveBeenCalledTimes(1);
    expectLog("ok", 200, "dynamic");
  });

  it("answers the same empty 200 for an unknown token, another client's token and a malformed token", async () => {
    const rig = mcpRig();
    rig.store.revokeMcpGrant.mockResolvedValue({ outcome: "ignored" });
    const handle = createRevokeHandler(rig.dependencies);
    const unknown = await handle(formRequest(url, { token }));
    const other = await handle(
      formRequest(url, { token, client_id: mcpRigDynamicClientId }),
    );
    const malformed = await handle(formRequest(url, { token: "short" }));
    for (const response of [unknown, other, malformed]) {
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("");
    }
    expect(rig.store.revokeMcpGrant).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["no token", {}],
    ["an empty token", { token: "" }],
  ])("refuses %s with 400 invalid_request", async (_label, fields) => {
    const rig = mcpRig();
    const response = await createRevokeHandler(rig.dependencies)(
      formRequest(url, fields),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: "invalid_request" });
    expect(rig.store.revokeMcpGrant).not.toHaveBeenCalled();
    expectLog("invalid_request", 400, null);
  });

  it.each([
    [
      "a JSON body",
      () =>
        new Request(url, {
          method: "POST",
          body: JSON.stringify({ token }),
          headers: { "content-type": "application/json" },
        }),
    ],
    [
      "a repeated token",
      () =>
        new Request(url, {
          method: "POST",
          body: `token=${token}&token=${token}`,
          headers: { "content-type": "application/x-www-form-urlencoded" },
        }),
    ],
    [
      "a body over 8 KiB",
      () => formRequest(url, { token, padding: "x".repeat(9 * 1024) }),
    ],
  ])("refuses %s with 400 invalid_request", async (_label, build) => {
    const rig = mcpRig();
    const response = await createRevokeHandler(rig.dependencies)(build());
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: "invalid_request" });
    expect(rig.openStore).not.toHaveBeenCalled();
    expectLog("invalid_request", 400, null);
  });

  it("answers 503 server_error when the store fails or the database cannot be opened", async () => {
    const rig = mcpRig();
    rig.store.revokeMcpGrant.mockRejectedValueOnce(new Error("down"));
    const failed = await createRevokeHandler(rig.dependencies)(
      formRequest(url, { token }),
    );
    expect(failed.status).toBe(503);
    expect(await failed.json()).toStrictEqual({ error: "server_error" });
    expectLog("server_error", 503, null);
    rig.openStore.mockImplementationOnce(() => {
      throw new Error("no pool");
    });
    const unopened = await createRevokeHandler(rig.dependencies)(
      formRequest(url, { token }),
    );
    expect(unopened.status).toBe(503);
  });

  it("writes one line per request with no token or client id", async () => {
    const rig = mcpRig();
    await createRevokeHandler(rig.dependencies)(
      formRequest(url, { token, client_id: mcpRigDynamicClientId }),
    );
    expect(logger.info).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(logger.info.mock.calls);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain(mcpRigDynamicClientId);
  });

  it("runs on the Node.js runtime with an explicit duration", () => {
    const source = readFileSync(new URL("route.ts", import.meta.url), "utf8");
    expect(source).toContain('export const runtime = "nodejs";');
    expect(source).toContain('export const dynamic = "force-dynamic";');
    expect(source).toMatch(/export const maxDuration = 10;/u);
    expect(source).toContain("export function POST");
  });
});
