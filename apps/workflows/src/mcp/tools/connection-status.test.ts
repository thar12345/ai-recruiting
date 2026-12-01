// @vitest-environment node

import { FakeMcpConnectionStore } from "@provena/testkit";
import { describe, expect, it } from "vitest";

import { newMcpRequestTrace, type McpToolContext } from "../contract";
import { connectionStatusTool } from "./connection-status";

const connectionId = "10000000-0000-4000-8000-000000000001";
const companyId = "10000000-0000-4000-8000-0000000000a1";
const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
const acme = {
  connectionId,
  companyId,
  companyName: "Acme Robotics",
  contactName: "Ada Lovelace",
  sourceGroups: ["slack", "gmail"] as const,
};

function context(store: FakeMcpConnectionStore): McpToolContext {
  return {
    scope: { connectionId, companyId },
    ports: store,
    correlationId,
    now: () => new Date("2026-11-29T12:00:00.000Z"),
  };
}

describe("provena_connection_status", () => {
  it("is annotated read-only and takes no input", () => {
    expect(connectionStatusTool.name).toBe("provena_connection_status");
    expect(connectionStatusTool.title).toBe("Provena connection status");
    expect(connectionStatusTool.annotations).toStrictEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(connectionStatusTool.inputSchema.safeParse({}).success).toBe(true);
    for (const raw of [{ companyId }, { connectionId }, { extra: 1 }, null]) {
      expect(connectionStatusTool.inputSchema.safeParse(raw).success).toBe(
        false,
      );
    }
  });

  it("returns the Company, the person, the allowed groups and the open request", async () => {
    const store = new FakeMcpConnectionStore().grant("a".repeat(64), acme);
    const trace = newMcpRequestTrace();
    const result = await connectionStatusTool.execute(
      context(store),
      {},
      trace,
    );
    expect(result).toStrictEqual({
      content: [
        {
          type: "text",
          text: '{"companyName":"Acme Robotics","connectedPerson":"Ada Lovelace","allowedSourceGroups":["gmail","slack"],"openRequest":false}',
        },
      ],
      structuredContent: {
        companyName: "Acme Robotics",
        connectedPerson: "Ada Lovelace",
        allowedSourceGroups: ["gmail", "slack"],
        openRequest: false,
      },
    });
    expect(store.calls.map((call) => call.tool)).toStrictEqual([
      "provena_connection_status",
    ]);
  });

  it("answers not_found when the status door no longer knows the connection", async () => {
    const store = new FakeMcpConnectionStore().grant("a".repeat(64), acme);
    const ctx = context(store);
    const flaky: McpToolContext = {
      ...ctx,
      ports: {
        ...ctx.ports,
        admitClientConnectionCall: () =>
          Promise.resolve({ outcome: "admitted" as const }),
        recordClientConnectionCall: (command) =>
          store.recordClientConnectionCall(command),
        loadClientConnectionStatus: () =>
          Promise.resolve({ outcome: "not_found" as const }),
      },
    };
    const result = await connectionStatusTool.execute(
      flaky,
      {},
      newMcpRequestTrace(),
    );
    expect(result).toStrictEqual({
      isError: true,
      content: [{ type: "text", text: '{"error":{"code":"not_found"}}' }],
    });
  });

  it("answers tool_failed when the status door refuses the request", async () => {
    const store = new FakeMcpConnectionStore().grant("a".repeat(64), acme);
    const ctx = context(store);
    const result = await connectionStatusTool.execute(
      {
        ...ctx,
        ports: {
          ...ctx.ports,
          admitClientConnectionCall: () =>
            Promise.resolve({ outcome: "admitted" as const }),
          recordClientConnectionCall: (command) =>
            store.recordClientConnectionCall(command),
          loadClientConnectionStatus: () =>
            Promise.resolve({ outcome: "invalid_request" as const }),
        },
      },
      {},
      newMcpRequestTrace(),
    );
    expect(result).toStrictEqual({
      isError: true,
      content: [{ type: "text", text: '{"error":{"code":"tool_failed"}}' }],
    });
  });
});
