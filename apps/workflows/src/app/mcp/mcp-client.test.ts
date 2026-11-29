// @vitest-environment node

import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { FakeMcpConnectionStore } from "@provena/testkit";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import {
  acmeConnection,
  acmeToken,
  betaConnection,
  betaToken,
  grantFixtureTokens,
  mcpEndpointRig,
  mcpEndpointUrl,
} from "../../test/mcp-endpoint-rig";
import { createMcpEndpointHandler } from "./handler";

function newRig(options: Parameters<typeof mcpEndpointRig>[1] = {}) {
  return mcpEndpointRig(
    grantFixtureTokens(new FakeMcpConnectionStore()),
    options,
  );
}

const eras = [
  {
    label: "2025-era (initialize, 2025-11-25)",
    options: { versionNegotiation: { mode: "legacy" as const } },
    era: "legacy",
  },
  {
    label: "2026-07-28 (server/discover, pinned)",
    options: { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    era: "modern",
  },
] as const;

/**
 * A client whose every request goes to the next of two handlers, each built
 * on its own, so no request can rely on what a previous one left behind.
 */
async function connect(
  rig: ReturnType<typeof newRig>,
  token: string,
  options: (typeof eras)[number]["options"],
) {
  const instances = [
    createMcpEndpointHandler(rig.dependencies),
    createMcpEndpointHandler(rig.dependencies),
  ];
  const served = [0, 0];
  let next = 0;
  const sessionIds: (string | null)[] = [];
  const client = new Client(
    { name: "synthetic-client", version: "0.0.0" },
    options,
  );
  const transport = new StreamableHTTPClientTransport(new URL(mcpEndpointUrl), {
    authProvider: { token: async () => token },
    fetch: async (input, init) => {
      const index = next++ % instances.length;
      served[index] = (served[index] ?? 0) + 1;
      const response = await instances[index]!(new Request(input, init));
      sessionIds.push(response.headers.get("mcp-session-id"));
      return response;
    },
  });
  await client.connect(transport);
  return { client, served, sessionIds };
}

describe.each(eras)("an MCP client of the $label", ({ options, era }) => {
  it("lists the tool, reads the instructions and calls the status tool across two instances", async () => {
    const rig = newRig();
    const { client, served, sessionIds } = await connect(
      rig,
      acmeToken,
      options,
    );

    expect(client.getServerVersion()).toMatchObject({
      name: "provena",
      title: "Provena",
      version: "1.0.0",
    });
    expect(client.getInstructions()).toMatch(/Provena is a hiring partner/u);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toStrictEqual([
      "provena_connection_status",
    ]);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(true);

    const result = await client.callTool({
      name: "provena_connection_status",
      arguments: {},
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual({
      companyName: acmeConnection.companyName,
      connectedPerson: acmeConnection.contactName,
      allowedSourceGroups: ["gmail", "slack"],
      openRequest: false,
    });

    expect(served[0]).toBeGreaterThan(0);
    expect(served[1]).toBeGreaterThan(0);
    expect(sessionIds.every((id) => id === null)).toBe(true);
    expect(rig.logs.some((entry) => entry.trace.era === era)).toBe(true);
    expect(rig.store.calls).toHaveLength(1);
    expect(rig.close).toHaveBeenCalledTimes(rig.openDatabase.mock.calls.length);
    await client.close();
  });

  it("shows two tokens for two Companies only their own status", async () => {
    const rig = newRig();
    const acme = await connect(rig, acmeToken, options);
    const beta = await connect(rig, betaToken, options);
    const first = await acme.client.callTool({
      name: "provena_connection_status",
    });
    const second = await beta.client.callTool({
      name: "provena_connection_status",
    });
    expect(JSON.stringify(first)).toContain(acmeConnection.companyName);
    expect(JSON.stringify(first)).not.toContain(betaConnection.companyName);
    expect(JSON.stringify(second)).toContain(betaConnection.companyName);
    expect(JSON.stringify(second)).not.toContain(acmeConnection.companyName);
    expect(rig.store.calls.map((call) => call.companyId)).toStrictEqual([
      acmeConnection.companyId,
      betaConnection.companyId,
    ]);
    await Promise.all([acme.client.close(), beta.client.close()]);
  });

  it("returns the rate-limit tool error to a call over the limit", async () => {
    const rig = newRig();
    rig.store.perMinute = 1;
    const { client } = await connect(rig, acmeToken, options);
    const first = await client.callTool({ name: "provena_connection_status" });
    expect(first.isError).toBeFalsy();
    const limited = await client.callTool({
      name: "provena_connection_status",
    });
    expect(limited.isError).toBe(true);
    expect(JSON.stringify(limited.content)).toContain("rate_limited");
    expect(JSON.stringify(limited.content)).toContain("retryAfterSeconds");
    expect(rig.store.calls.map((call) => call.outcome)).toStrictEqual([
      "ok",
      "rate_limited",
    ]);
    await client.close();
  });

  it("answers a bad argument with a coded tool error", async () => {
    const rig = newRig();
    const { client } = await connect(rig, acmeToken, options);
    const result = await client.callTool({
      name: "provena_connection_status",
      arguments: { companyId: betaConnection.companyId },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("invalid_input");
    expect(JSON.stringify(result.content)).not.toContain(
      betaConnection.companyName,
    );
    await client.close();
  });

  it("cannot connect with a token the door does not know", async () => {
    const rig = newRig();
    await expect(
      connect(rig, `none${"Z".repeat(39)}`, options),
    ).rejects.toThrow();
    expect(rig.store.calls).toHaveLength(0);
  });
});
