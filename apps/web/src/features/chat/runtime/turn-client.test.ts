import { describe, expect, it, vi } from "vitest";

import type { LiveTurn } from "./live-turn";
import { postTurn, type TurnBody } from "./turn-client";

const turnId = "00000000-0000-4000-8000-000000000101";
const conversationId = "00000000-0000-4000-8000-000000000201";
const body: TurnBody = {
  conversationId: null,
  focus: null,
  idempotencyKey: "00000000-0000-4000-8000-000000000301",
  message: "Hello",
  retryOfTurnId: null,
};

const turnPart = (status: string, extra: Record<string, unknown> = {}) => ({
  data: { conversationId, sequence: 1, status, turnId, ...extra },
  id: turnId,
  type: "data-agent-turn",
});

function sse(chunks: readonly unknown[], keepOpen = false): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks)
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
        );
      if (!keepOpen) {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream" },
    status: 200,
  });
}

const fullTurn = [
  { messageId: turnId, type: "start" },
  turnPart("running"),
  { type: "start-step" },
  { id: `${turnId}:0`, type: "text-start" },
  { delta: "Hi ", id: `${turnId}:0`, type: "text-delta" },
  { delta: "there.", id: `${turnId}:0`, type: "text-delta" },
  { id: `${turnId}:0`, type: "text-end" },
  { type: "finish-step" },
  turnPart("succeeded", { errorCode: null }),
  { type: "finish" },
];

function run(
  response: Response | Error,
  signal = new AbortController().signal,
) {
  const turns: LiveTurn[] = [];
  const fetchMock = vi.fn(async () => {
    if (response instanceof Error || response instanceof DOMException)
      throw response;
    return response;
  });
  const result = postTurn({
    body,
    fetch: fetchMock as unknown as typeof fetch,
    onTurn: (turn) => turns.push(turn),
    signal,
  });
  return { fetchMock, result, turns };
}

describe("postTurn", () => {
  it("posts the body as JSON to the turn route with the session and no cache", async () => {
    const { fetchMock, result } = run(sse(fullTurn));
    await result;
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/chat/turns", {
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      method: "POST",
      signal: expect.any(AbortSignal),
    });
  });

  it("shows the turn as it streams and finishes with the final status", async () => {
    const { result, turns } = run(sse(fullTurn));

    const outcome = await result;

    expect(outcome).toMatchObject({
      kind: "finished",
      turn: { conversationId, status: "succeeded", turnId },
    });
    expect(turns[0]).toMatchObject({ blocks: [], status: "running" });
    const texts = turns.map((turn) =>
      JSON.stringify(turn.blocks.map((block) => block.part)),
    );
    expect(texts.some((text) => text.includes("Hi"))).toBe(true);
    expect(texts.at(-1)).toContain("Hi there.");
    expect(turns.at(-1)?.status).toBe("succeeded");
  });

  it("carries a failed turn's closed code", async () => {
    const failed = [
      { messageId: turnId, type: "start" },
      turnPart("running"),
      turnPart("failed", { errorCode: "provider_timeout" }),
      { errorText: "provider_timeout", type: "error" },
      { type: "finish" },
    ];
    await expect(run(sse(failed)).result).resolves.toMatchObject({
      kind: "finished",
      turn: { errorCode: "provider_timeout", status: "failed" },
    });
  });

  it("returns the last turn, still running, when the connection drops mid-stream", async () => {
    const encoder = new TextEncoder();
    let pulls = 0;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (pulls === 1) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ messageId: turnId, type: "start" })}\n\n` +
                  `data: ${JSON.stringify(turnPart("running"))}\n\n`,
              ),
            );
          } else {
            controller.error(new TypeError("network"));
          }
        },
      }),
    );
    await expect(run(response).result).resolves.toMatchObject({
      kind: "finished",
      turn: { status: "running" },
    });
  });

  it.each([
    [409, { code: "turn_in_progress", status: "refused" }, "turn_in_progress"],
    [
      429,
      { code: "member_rate_limited", status: "refused" },
      "member_rate_limited",
    ],
    [404, { code: "not_found", status: "refused" }, "not_found"],
    [
      503,
      { code: "prompt_unavailable", status: "refused" },
      "prompt_unavailable",
    ],
    [
      503,
      { code: "configuration_unavailable", status: "refused" },
      "configuration_unavailable",
    ],
    [401, { code: "unauthenticated", status: "refused" }, "unauthenticated"],
    [403, { code: "actor_forbidden", status: "refused" }, "actor_forbidden"],
    [418, { code: "teapot", status: "refused" }, "unavailable"],
    [401, "not json", "unauthenticated"],
    [403, "not json", "actor_forbidden"],
    [500, "not json", "unavailable"],
  ])("reads a %s refusal as %s", async (status, payload, code) => {
    const response = new Response(
      typeof payload === "string" ? payload : JSON.stringify(payload),
      { status },
    );
    await expect(run(response).result).resolves.toEqual({
      code,
      conversationId: null,
      kind: "refused",
    });
  });

  it("returns the conversation a replayed key started", async () => {
    const response = new Response(
      JSON.stringify({
        code: "replayed",
        conversationId,
        status: "refused",
        turnId,
        turnStatus: "running",
      }),
      { status: 409 },
    );
    await expect(run(response).result).resolves.toEqual({
      code: "replayed",
      conversationId,
      kind: "refused",
    });
  });

  it("reports unavailable when the request itself fails, and aborted when it was aborted", async () => {
    await expect(run(new TypeError("network")).result).resolves.toEqual({
      kind: "unavailable",
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      run(new DOMException("aborted", "AbortError"), controller.signal).result,
    ).resolves.toEqual({ kind: "aborted" });
  });

  it("reports unavailable for an answer with no body", async () => {
    await expect(
      run(new Response(null, { status: 200 })).result,
    ).resolves.toEqual({ kind: "unavailable" });
  });

  it("stops reading when aborted mid-stream", async () => {
    const encoder = new TextEncoder();
    const controller = new AbortController();
    const turns: LiveTurn[] = [];
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ messageId: turnId, type: "start" })}\n\n` +
                `data: ${JSON.stringify(turnPart("running"))}\n\n`,
            ),
          );
          // A real fetch errors the body when its signal aborts.
          controller.signal.addEventListener("abort", () => {
            stream.error(new DOMException("aborted", "AbortError"));
          });
        },
      }),
    );
    const result = postTurn({
      body,
      fetch: (async () => response) as unknown as typeof fetch,
      onTurn: (turn) => {
        turns.push(turn);
        controller.abort();
      },
      signal: controller.signal,
    });
    await expect(result).resolves.toEqual({ kind: "aborted" });
    expect(turns).toHaveLength(1);
  });

  it("ends the read on a chunk the contract does not describe", async () => {
    const outcome = await run(
      sse([
        { messageId: turnId, type: "start" },
        turnPart("running"),
        { type: "surprise" },
      ]),
    ).result;
    expect(outcome).toMatchObject({
      kind: "finished",
      turn: { status: "running" },
    });
  });
});
