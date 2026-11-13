import { describe, expect, it } from "vitest";

import type { UIMessage } from "ai";

import {
  conversationFocusFixture,
  memberIdentityFixture,
} from "@/features/chat/chat-fixtures";

import { liveTurnFromMessage } from "./live-turn";

const turnId = "00000000-0000-4000-8000-000000000101";
const conversationId = "00000000-0000-4000-8000-000000000201";
const callId = "00000000-0000-4000-8000-000000000f01";

const turnPart = (status: string, extra: Record<string, unknown> = {}) => ({
  data: { conversationId, sequence: 2, status, turnId, ...extra },
  id: turnId,
  type: "data-agent-turn" as const,
});
const toolPart = (data: unknown) => ({
  data,
  id: callId,
  type: "data-agent-tool-call" as const,
});
const message = (parts: unknown[]) =>
  ({ id: turnId, parts, role: "assistant" }) as unknown as UIMessage;

describe("liveTurnFromMessage", () => {
  it("is null before the turn's own first part", () => {
    expect(liveTurnFromMessage(message([]))).toBeNull();
    expect(
      liveTurnFromMessage(message([{ text: "Hi", type: "text" }])),
    ).toBeNull();
  });

  it("reads the running turn and its words so far", () => {
    expect(
      liveTurnFromMessage(
        message([
          turnPart("running"),
          { type: "step-start" },
          { text: "Looking ", type: "text" },
        ]),
      ),
    ).toEqual({
      blocks: [
        {
          key: "words-2",
          part: {
            component: { kind: "text", paragraphs: ["Looking"] },
            type: "display",
          },
        },
      ],
      conversationId,
      errorCode: null,
      memberText: null,
      sequence: 2,
      status: "running",
      turnId,
    });
  });

  it("keeps words and tool calls in the order they arrived, and the id as the tool key", () => {
    const live = liveTurnFromMessage(
      message([
        turnPart("running"),
        toolPart({
          kind: "member_identity",
          state: {
            data: memberIdentityFixture,
            replayed: false,
            status: "ok",
          },
          toolCallId: callId,
        }),
        { text: "You are signed in.", type: "text" },
      ]),
    );
    expect(live?.blocks.map((block) => block.key)).toEqual([
      `tool-${callId}`,
      "words-2",
    ]);
    expect(live?.blocks[0]?.part).toMatchObject({
      call: { kind: "member_identity", state: { status: "ok" } },
      type: "tool",
    });
  });

  it("draws a running call, then the same call settled, as one block", () => {
    const running = liveTurnFromMessage(
      message([
        turnPart("running"),
        toolPart({
          kind: "conversation_focus",
          state: { status: "running" },
          toolCallId: callId,
        }),
      ]),
    );
    expect(running?.blocks[0]?.part).toMatchObject({
      call: { kind: "conversation_focus", state: { status: "running" } },
    });
    const settled = liveTurnFromMessage(
      message([
        turnPart("running"),
        toolPart({
          kind: "conversation_focus",
          state: {
            data: conversationFocusFixture,
            replayed: false,
            status: "ok",
          },
          toolCallId: callId,
        }),
      ]),
    );
    expect(settled?.blocks).toHaveLength(1);
    expect(settled?.blocks[0]?.key).toBe(running?.blocks[0]?.key);
  });

  it("reads the final status and the closed error code", () => {
    expect(
      liveTurnFromMessage(
        message([turnPart("failed", { errorCode: "provider_timeout" })]),
      ),
    ).toMatchObject({ errorCode: "provider_timeout", status: "failed" });
    expect(
      liveTurnFromMessage(
        message([turnPart("cancelled", { errorCode: null })]),
      ),
    ).toMatchObject({ errorCode: null, status: "cancelled" });
  });

  it.each([
    [
      "an unknown kind",
      {
        kind: "sourcing_run",
        state: { status: "running" },
        toolCallId: callId,
      },
    ],
    [
      "an unknown kind with a result",
      {
        kind: "sourcing_run",
        state: { data: {}, replayed: false, status: "ok" },
        toolCallId: callId,
      },
    ],
    [
      "data that fails its schema",
      {
        kind: "member_identity",
        state: { data: { nope: 1 }, replayed: false, status: "ok" },
        toolCallId: callId,
      },
    ],
    [
      "a running state with extra keys",
      {
        kind: "member_identity",
        state: { extra: 1, status: "running" },
        toolCallId: callId,
      },
    ],
    [
      "a part with extra keys",
      {
        extra: true,
        kind: "member_identity",
        state: { status: "running" },
        toolCallId: callId,
      },
    ],
    ["not an object", "text"],
    ["a missing id", { kind: "member_identity", state: { status: "running" } }],
  ])("draws a tool part with %s as unsupported", (_name, data) => {
    const live = liveTurnFromMessage(
      message([turnPart("running"), toolPart(data)]),
    );
    expect(live?.blocks).toHaveLength(1);
    expect(live?.blocks[0]?.part).toEqual({ type: "unsupported" });
  });

  it("ignores a turn part that does not match the stream contract", () => {
    expect(
      liveTurnFromMessage(
        message([
          {
            data: {
              conversationId: "nope",
              sequence: 1,
              status: "running",
              turnId,
            },
            id: turnId,
            type: "data-agent-turn",
          },
        ]),
      ),
    ).toBeNull();
  });
});
