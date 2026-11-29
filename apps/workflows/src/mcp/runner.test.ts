// @vitest-environment node

import { FakeMcpConnectionStore } from "@provena/testkit";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  newMcpRequestTrace,
  type McpToolContext,
  type McpToolDefinition,
  type McpToolResult,
} from "./contract";
import { defineMcpTool, maximumMcpToolResultBytes, runMcpTool } from "./runner";

const connectionId = "10000000-0000-4000-8000-000000000001";
const companyId = "10000000-0000-4000-8000-0000000000a1";
const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
const acme = {
  connectionId,
  companyId,
  companyName: "Acme",
  contactName: "Ada",
  sourceGroups: ["gmail"] as const,
};

function setup() {
  const store = new FakeMcpConnectionStore().grant("a".repeat(64), acme);
  let clock = 1_000;
  const ctx: McpToolContext = {
    scope: { connectionId, companyId },
    ports: store,
    correlationId,
    now: () => new Date((clock += 7)),
  };
  return { store, ctx, trace: newMcpRequestTrace() };
}

const echoOutput = z.strictObject({ value: z.string() });

function definition(
  run: McpToolDefinition<{ n: number }, { value: string }>["run"],
): McpToolDefinition<{ n: number }, { value: string }> {
  return {
    name: "synthetic_tool",
    title: "Synthetic",
    description: "A synthetic tool.",
    input: z.strictObject({ n: z.number().int() }),
    output: echoOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run,
  };
}

const ok = (value = "x"): McpToolResult<{ value: string }> => ({
  ok: true,
  data: { value },
});

function errorBody(result: Awaited<ReturnType<typeof runMcpTool>>) {
  expect("isError" in result && result.isError).toBe(true);
  expect(result).not.toHaveProperty("structuredContent");
  return JSON.parse(result.content[0]?.text ?? "") as unknown;
}

describe("runMcpTool", () => {
  it("runs an admitted, valid call and records one ok row", async () => {
    const { store, ctx, trace } = setup();
    const run = vi.fn().mockResolvedValue(ok("hello"));
    const result = await runMcpTool(definition(run), ctx, { n: 3 }, trace);
    expect(result).toStrictEqual({
      content: [{ type: "text", text: '{"value":"hello"}' }],
      structuredContent: { value: "hello" },
    });
    expect(run).toHaveBeenCalledExactlyOnceWith(ctx, { n: 3 });
    expect(store.calls).toStrictEqual([
      {
        connectionId,
        companyId,
        tool: "synthetic_tool",
        outcome: "ok",
        durationMs: 7,
        correlationId,
      },
    ]);
    expect(trace).toMatchObject({
      tool: "synthetic_tool",
      toolOutcome: "ok",
      toolCallCount: 1,
      recordFailureCount: 0,
    });
  });

  it("refuses a call over the limit with a retry hint before parsing or running, and writes nothing", async () => {
    const { store, ctx, trace } = setup();
    store.perMinute = 0;
    const run = vi.fn();
    const result = await runMcpTool(
      definition(run),
      ctx,
      "not even valid",
      trace,
    );
    expect(errorBody(result)).toStrictEqual({
      error: { code: "rate_limited", retryAfterSeconds: 42 },
    });
    expect(run).not.toHaveBeenCalled();
    expect(store.calls).toStrictEqual([]);
    expect(store.lastSeenOrdinal(connectionId)).toBeNull();
    expect(trace).toMatchObject({
      tool: "synthetic_tool",
      toolOutcome: "rate_limited",
      toolCallCount: 1,
      recordFailureCount: 0,
    });
  });

  it("keeps a refused call from touching the log however many arrive", async () => {
    const { store, ctx, trace } = setup();
    store.perMinute = 0;
    const recordSpy = vi.spyOn(store, "recordClientConnectionCall");
    for (let call = 0; call < 100; call += 1) {
      await runMcpTool(definition(vi.fn()), ctx, { n: 1 }, trace);
    }
    expect(recordSpy).not.toHaveBeenCalled();
    expect(store.calls).toHaveLength(0);
  });

  it("refuses a connection that is no longer active before parsing or running", async () => {
    const { store, ctx, trace } = setup();
    store.deactivate(connectionId);
    const run = vi.fn();
    const result = await runMcpTool(definition(run), ctx, { n: 1 }, trace);
    expect(errorBody(result)).toStrictEqual({ error: { code: "not_found" } });
    expect(run).not.toHaveBeenCalled();
    expect(store.calls).toStrictEqual([]);
    expect(trace.toolOutcome).toBe("not_found");
  });

  it("counts a malformed call toward the limit and answers a bare code", async () => {
    const { store, ctx, trace } = setup();
    const run = vi.fn();
    for (const raw of [{}, { n: "1" }, { n: 1, extra: true }, null, "x", []]) {
      const result = await runMcpTool(definition(run), ctx, raw, trace);
      expect(errorBody(result)).toStrictEqual({
        error: { code: "invalid_input" },
      });
      const text = result.content[0]?.text ?? "";
      expect(text).not.toMatch(/zod|expected|received|unrecognized|path/iu);
    }
    expect(run).not.toHaveBeenCalled();
    expect(store.calls).toHaveLength(6);
    expect(new Set(store.calls.map((call) => call.outcome))).toStrictEqual(
      new Set(["invalid_input"]),
    );
  });

  it("answers a throwing tool with a code and never its message", async () => {
    const { store, ctx, trace } = setup();
    const result = await runMcpTool(
      definition(() => Promise.reject(new Error("secret database detail"))),
      ctx,
      { n: 1 },
      trace,
    );
    expect(errorBody(result)).toStrictEqual({ error: { code: "tool_failed" } });
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(store.calls.map((call) => call.outcome)).toStrictEqual([
      "tool_failed",
    ]);
  });

  it("answers a tool that reports not_found with that code", async () => {
    const { store, ctx, trace } = setup();
    const result = await runMcpTool(
      definition(async () => ({ ok: false, code: "not_found" })),
      ctx,
      { n: 1 },
      trace,
    );
    expect(errorBody(result)).toStrictEqual({ error: { code: "not_found" } });
    expect(store.calls.map((call) => call.outcome)).toStrictEqual([
      "not_found",
    ]);
  });

  it("rejects an output that fails its schema", async () => {
    const { store, ctx, trace } = setup();
    const result = await runMcpTool(
      definition(async () => ({
        ok: true,
        data: { value: "x", leaked: "company" } as never,
      })),
      ctx,
      { n: 1 },
      trace,
    );
    expect(errorBody(result)).toStrictEqual({
      error: { code: "output_invalid" },
    });
    expect(JSON.stringify(result)).not.toContain("company");
    expect(store.calls.map((call) => call.outcome)).toStrictEqual([
      "output_invalid",
    ]);
  });

  it("rejects an output over 64 KiB serialized", async () => {
    const { store, ctx, trace } = setup();
    const result = await runMcpTool(
      definition(async () => ok("x".repeat(maximumMcpToolResultBytes))),
      ctx,
      { n: 1 },
      trace,
    );
    expect(errorBody(result)).toStrictEqual({
      error: { code: "output_invalid" },
    });
    const accepted = await runMcpTool(
      definition(async () => ok("x".repeat(maximumMcpToolResultBytes - 20))),
      ctx,
      { n: 1 },
      trace,
    );
    expect("isError" in accepted).toBe(false);
    expect(store.calls.map((call) => call.outcome)).toStrictEqual([
      "output_invalid",
      "ok",
    ]);
  });

  it("rejects an output that is not an object", async () => {
    const { ctx, trace } = setup();
    const scalar: McpToolDefinition<{ n: number }, string> = {
      ...definition(vi.fn()),
      output: z.string(),
      run: async () => ({ ok: true, data: "plain" }),
    };
    const result = await runMcpTool(scalar, ctx, { n: 1 }, trace);
    expect(errorBody(result)).toStrictEqual({
      error: { code: "output_invalid" },
    });
  });

  it("writes exactly one row per call, whatever happens", async () => {
    const { store, ctx, trace } = setup();
    const run = vi
      .fn()
      .mockResolvedValueOnce(ok())
      .mockRejectedValueOnce(new Error("x"))
      .mockResolvedValueOnce({ ok: false, code: "not_found" });
    for (let call = 0; call < 3; call += 1) {
      await runMcpTool(definition(run), ctx, { n: 1 }, trace);
    }
    await runMcpTool(definition(run), ctx, { bad: true }, trace);
    expect(store.calls).toHaveLength(4);
    expect(trace.toolCallCount).toBe(4);
  });

  it("does not change the answer when the log cannot be written", async () => {
    const { store, ctx, trace } = setup();
    store.failure = "record";
    const result = await runMcpTool(
      definition(async () => ok()),
      ctx,
      { n: 1 },
      trace,
    );
    expect(result).toMatchObject({ structuredContent: { value: "x" } });
    expect(trace.recordFailureCount).toBe(1);
    expect(store.calls).toHaveLength(0);
  });

  it("counts a refused row as a record failure too", async () => {
    const { ctx, trace } = setup();
    const refusing = {
      ...ctx,
      ports: {
        admitClientConnectionCall: () =>
          Promise.resolve({ outcome: "admitted" as const }),
        loadClientConnectionStatus: ctx.ports.loadClientConnectionStatus,
        recordClientConnectionCall: () =>
          Promise.resolve({ outcome: "not_found" as const }),
      },
    };
    await runMcpTool(
      definition(async () => ok()),
      refusing,
      { n: 1 },
      trace,
    );
    expect(trace.recordFailureCount).toBe(1);
  });

  it("answers a database failure at admission with tool_failed and writes nothing", async () => {
    const { store, ctx, trace } = setup();
    store.failure = "admit";
    const run = vi.fn();
    const result = await runMcpTool(definition(run), ctx, { n: 1 }, trace);
    expect(errorBody(result)).toStrictEqual({ error: { code: "tool_failed" } });
    expect(run).not.toHaveBeenCalled();
    expect(store.calls).toStrictEqual([]);
    expect(trace.toolOutcome).toBe("tool_failed");
  });

  it("bounds the recorded duration to what the log accepts", async () => {
    const { store, trace } = setup();
    const times = [0, 400_000];
    const ctx: McpToolContext = {
      scope: { connectionId, companyId },
      ports: store,
      correlationId,
      now: () => new Date(times.shift() ?? 400_000),
    };
    await runMcpTool(
      definition(async () => ok()),
      ctx,
      { n: 1 },
      trace,
    );
    expect(store.calls[0]?.durationMs).toBe(300_000);
    const backwards = [10, 5];
    await runMcpTool(
      definition(async () => ok()),
      { ...ctx, now: () => new Date(backwards.shift() ?? 5) },
      { n: 1 },
      trace,
    );
    expect(store.calls[1]?.durationMs).toBe(0);
  });
});

describe("defineMcpTool", () => {
  it("binds a typed definition to the run order and exposes only what the server needs", async () => {
    const { store, ctx, trace } = setup();
    const tool = defineMcpTool(definition(async () => ok("bound")));
    expect(Object.keys(tool).sort()).toStrictEqual([
      "annotations",
      "description",
      "execute",
      "inputSchema",
      "name",
      "outputSchema",
      "title",
    ]);
    expect(Object.isFrozen(tool)).toBe(true);
    await expect(tool.execute(ctx, { n: 1 }, trace)).resolves.toMatchObject({
      structuredContent: { value: "bound" },
    });
    expect(store.calls).toHaveLength(1);
  });
});
