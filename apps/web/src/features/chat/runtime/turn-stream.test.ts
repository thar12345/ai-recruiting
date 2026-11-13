// @vitest-environment node

import type { UIMessageChunk } from "ai";
import { describe, expect, it } from "vitest";

import { createTurnStream } from "./turn-stream";

const identity = {
  conversationId: "00000000-0000-4000-8000-000000000001",
  sequence: 3,
  turnId: "00000000-0000-4000-8000-000000000002",
} as const;

async function drain(
  stream: ReadableStream<UIMessageChunk>,
): Promise<UIMessageChunk[]> {
  const chunks: UIMessageChunk[] = [];
  const reader = stream.getReader();
  for (;;) {
    const next = await reader.read();
    if (next.done) return chunks;
    chunks.push(next.value);
  }
}

describe("createTurnStream", () => {
  it("opens with the turn id as the message id and a running turn part", async () => {
    const { sink, stream } = createTurnStream(identity);
    sink.finished({ status: "succeeded" });
    const chunks = await drain(stream);
    expect(chunks[0]).toEqual({ messageId: identity.turnId, type: "start" });
    expect(chunks[1]).toEqual({
      data: {
        conversationId: identity.conversationId,
        sequence: 3,
        status: "running",
        turnId: identity.turnId,
      },
      id: identity.turnId,
      type: "data-agent-turn",
    });
  });

  it("streams a step's text under one id per step and closes it", async () => {
    const { sink, stream } = createTurnStream(identity);
    sink.stepStarted(0);
    sink.textDelta(0, "Hello ");
    sink.textDelta(0, "there");
    sink.stepFinished(0);
    sink.finished({ status: "succeeded" });
    const chunks = await drain(stream);
    expect(chunks.slice(2)).toEqual([
      { type: "start-step" },
      { id: `${identity.turnId}:0`, type: "text-start" },
      { delta: "Hello ", id: `${identity.turnId}:0`, type: "text-delta" },
      { delta: "there", id: `${identity.turnId}:0`, type: "text-delta" },
      { id: `${identity.turnId}:0`, type: "text-end" },
      { type: "finish-step" },
      expect.objectContaining({
        data: expect.objectContaining({ errorCode: null, status: "succeeded" }),
        type: "data-agent-turn",
      }),
      { type: "finish" },
    ]);
  });

  it("gives a step that only called tools no text part", async () => {
    const { sink, stream } = createTurnStream(identity);
    sink.stepStarted(0);
    sink.stepFinished(0);
    sink.finished({ status: "succeeded" });
    const types = (await drain(stream)).map((chunk) => chunk.type);
    expect(types).toEqual([
      "start",
      "data-agent-turn",
      "start-step",
      "finish-step",
      "data-agent-turn",
      "finish",
    ]);
  });

  it("sends a tool call as running and then with the same id and its full result", async () => {
    const { sink, stream } = createTurnStream(identity);
    const toolCallId = "00000000-0000-4000-8000-000000000003";
    sink.toolStarted({
      resultKind: "role_list",
      toolCallId,
      toolName: "roles_list",
    });
    sink.toolSettled({
      result: { data: { roles: [] }, replayed: false, status: "ok" },
      resultKind: "role_list",
      toolCallId,
      toolName: "roles_list",
    });
    sink.finished({ status: "succeeded" });
    const chunks = (await drain(stream)).filter(
      (chunk) => chunk.type === "data-agent-tool-call",
    );
    expect(chunks).toEqual([
      {
        data: { kind: "role_list", state: { status: "running" }, toolCallId },
        id: toolCallId,
        type: "data-agent-tool-call",
      },
      {
        data: {
          kind: "role_list",
          state: { data: { roles: [] }, replayed: false, status: "ok" },
          toolCallId,
        },
        id: toolCallId,
        type: "data-agent-tool-call",
      },
    ]);
  });

  it.each([
    [{ status: "cancelled" } as const, "cancelled", null],
    [{ status: "interrupted" } as const, "interrupted", null],
  ])(
    "ends %j with that status and no error chunk",
    async (outcome, status, code) => {
      const { sink, stream } = createTurnStream(identity);
      sink.finished(outcome);
      const chunks = await drain(stream);
      expect(chunks.at(-2)).toMatchObject({
        data: { errorCode: code, status },
        type: "data-agent-turn",
      });
      expect(chunks.some((chunk) => chunk.type === "error")).toBe(false);
    },
  );

  it("ends a failed turn with its closed code, in the part and in one error chunk", async () => {
    const { sink, stream } = createTurnStream(identity);
    sink.stepStarted(0);
    sink.textDelta(0, "partial");
    sink.finished({ errorCode: "provider_timeout", status: "failed" });
    const chunks = await drain(stream);
    expect(chunks.slice(-5)).toEqual([
      { id: `${identity.turnId}:0`, type: "text-end" },
      { type: "finish-step" },
      expect.objectContaining({
        data: expect.objectContaining({
          errorCode: "provider_timeout",
          status: "failed",
        }),
      }),
      { errorText: "provider_timeout", type: "error" },
      { type: "finish" },
    ]);
  });

  it("closes the open step when the turn ends without finishing it", async () => {
    const { sink, stream } = createTurnStream(identity);
    sink.stepStarted(0);
    sink.finished({ status: "cancelled" });
    const types = (await drain(stream)).map((chunk) => chunk.type);
    expect(types.slice(-4)).toEqual([
      "start-step",
      "finish-step",
      "data-agent-turn",
      "finish",
    ]);
  });

  it("ignores everything after the turn has finished", async () => {
    const { sink, stream } = createTurnStream(identity);
    sink.finished({ status: "succeeded" });
    sink.stepStarted(0);
    sink.textDelta(0, "late");
    sink.finished({ status: "cancelled" });
    const chunks = await drain(stream);
    expect(chunks.map((chunk) => chunk.type)).toEqual([
      "start",
      "data-agent-turn",
      "data-agent-turn",
      "finish",
    ]);
  });

  it("stops queuing, and never throws, once the reader has gone", async () => {
    const { closed, sink, stream } = createTurnStream(identity);
    await stream.cancel();
    expect(closed()).toBe(true);
    expect(() => {
      sink.stepStarted(0);
      sink.textDelta(0, "gone");
      sink.toolStarted({
        resultKind: "role_list",
        toolCallId: "x",
        toolName: "roles_list",
      });
      sink.stepFinished(0);
      sink.finished({ status: "succeeded" });
    }).not.toThrow();
  });
});
