// @vitest-environment node

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, ProtocolError } from "@modelcontextprotocol/server";
import { FakeMcpConnectionStore } from "@provena/testkit";
import { describe, expect, it } from "vitest";

import { mcpToolCatalogue } from "./catalogue";
import { newMcpRequestTrace } from "./contract";
import { mcpServerInstructions } from "./instructions";
import { createProvenaMcpServer } from "./server";

const acme = {
  connectionId: "10000000-0000-4000-8000-000000000001",
  companyId: "10000000-0000-4000-8000-0000000000a1",
  companyName: "Acme Robotics",
  contactName: "Ada Lovelace",
  sourceGroups: ["slack"] as const,
};
const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";

async function connected() {
  const store = new FakeMcpConnectionStore().grant("a".repeat(64), acme);
  const trace = newMcpRequestTrace();
  const server = createProvenaMcpServer({
    scope: { connectionId: acme.connectionId, companyId: acme.companyId },
    ports: store,
    trace,
    correlationId,
    now: () => new Date("2026-11-29T12:00:00.000Z"),
    era: "legacy",
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "synthetic", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, store, trace };
}

/** Every property name at any depth of a JSON Schema document. */
function propertyNames(schema: unknown): string[] {
  if (typeof schema !== "object" || schema === null) return [];
  return Object.entries(schema).flatMap(([key, value]) =>
    key === "properties" && typeof value === "object" && value !== null
      ? [...Object.keys(value), ...Object.values(value).flatMap(propertyNames)]
      : propertyNames(value),
  );
}

describe("the Provena MCP server", () => {
  it("declares its name, title, version and instructions", async () => {
    const { client } = await connected();
    expect(client.getServerVersion()).toMatchObject({
      name: "provena",
      title: "Provena",
      version: "1.0.0",
    });
    expect(client.getInstructions()).toBe(mcpServerInstructions);
    expect(client.getServerCapabilities()).toMatchObject({
      tools: { listChanged: false },
    });
  });

  it("lists one read-only tool with a title and both schemas", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({
      name: "provena_connection_status",
      title: "Provena connection status",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    });
    expect(tools[0]?.outputSchema?.type).toBe("object");
    expect(JSON.stringify(tools[0])).not.toContain("$schema");
  });

  it("lets no tool input name a Company or a connection", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(
        propertyNames(tool.inputSchema).filter((name) =>
          /company|connection|tenant|account|org/iu.test(name),
        ),
      ).toStrictEqual([]);
    }
    for (const tool of mcpToolCatalogue) {
      expect(
        tool.inputSchema.safeParse({ companyId: acme.companyId }).success,
      ).toBe(false);
    }
  });

  it("calls a tool for the scope it was built with and records one row", async () => {
    const { client, store, trace } = await connected();
    const result = await client.callTool({
      name: "provena_connection_status",
      arguments: {},
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toStrictEqual({
      companyName: "Acme Robotics",
      connectedPerson: "Ada Lovelace",
      allowedSourceGroups: ["slack"],
      openRequest: false,
    });
    expect(store.calls).toHaveLength(1);
    expect(trace).toMatchObject({
      era: "legacy",
      tool: "provena_connection_status",
      toolOutcome: "ok",
      toolCallCount: 1,
    });
  });

  it("answers bad arguments as a tool error with a code", async () => {
    const { client, store } = await connected();
    const result = await client.callTool({
      name: "provena_connection_status",
      arguments: { companyId: "20000000-0000-4000-8000-0000000000b2" },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("invalid_input");
    expect(store.calls.map((call) => call.outcome)).toStrictEqual([
      "invalid_input",
    ]);
  });

  it("treats a missing arguments object as empty", async () => {
    const { client } = await connected();
    const result = await client.callTool({ name: "provena_connection_status" });
    expect(result.isError).toBeFalsy();
  });

  it("refuses an unknown tool as a protocol error and records nothing", async () => {
    const { client, store, trace } = await connected();
    await expect(
      client.callTool({ name: "not_a_tool_xyz", arguments: {} }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ProtocolError);
      expect(String((error as Error).message)).not.toContain("not_a_tool_xyz");
      return true;
    });
    expect(store.calls).toHaveLength(0);
    expect(trace.toolCallCount).toBe(0);
    expect(trace.tool).toBeNull();
  });
});
