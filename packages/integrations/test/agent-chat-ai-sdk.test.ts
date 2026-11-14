import type {
  AgentModelEvent,
  AgentModelStepRequest,
} from "@provena/application";
import { APICallError } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  classifyAgentChatError,
  createAgentChatModel,
  createAgentChatModelFromLanguageModel,
  unavailableAgentChatModel,
} from "../src/agent-chat/ai-sdk-agent-model.ts";

const synthetic = "synthetic.candidate@example.test";

const usage = (input = 10, output = 5) => ({
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: input, total: input },
  outputTokens: { reasoning: 0, text: output, total: output },
});
const finishPart = (unified = "stop", raw = "stop") => ({
  finishReason: { raw, unified },
  type: "finish",
  usage: usage(),
});
const head = [
  { type: "stream-start", warnings: [] },
  {
    id: "resp_1",
    modelId: "model-x",
    timestamp: new Date("2026-11-13T09:00:00.000Z"),
    type: "response-metadata",
  },
];
const textParts = (value: string) => [
  { id: "msg_1", type: "text-start" },
  { delta: value, id: "msg_1", type: "text-delta" },
  { id: "msg_1", type: "text-end" },
];
const reasoningParts = (itemId: string, encrypted: string | null) => [
  {
    id: itemId,
    providerMetadata: { openai: { itemId, reasoningEncryptedContent: null } },
    type: "reasoning-start",
  },
  {
    id: itemId,
    providerMetadata: {
      openai: { itemId, reasoningEncryptedContent: encrypted },
    },
    type: "reasoning-end",
  },
];
const callPart = (callId = "call_1", input = "{}") => ({
  input,
  toolCallId: callId,
  toolName: "roles_list",
  type: "tool-call",
});

function modelWith(chunks: readonly unknown[]) {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [...head, ...chunks] as never[],
        chunkDelayInMs: null,
        initialDelayInMs: null,
      }),
    }),
  });
}

const request = (
  overrides: Partial<AgentModelStepRequest> = {},
): AgentModelStepRequest => ({
  instructions: "PROMPT",
  messages: [{ role: "user", text: "Which roles do I have?" }],
  model: "model-x",
  reasoningEffort: "low",
  signal: new AbortController().signal,
  toolChoice: "auto",
  tools: [
    {
      description: "List roles",
      name: "roles_list",
      parameters: {
        additionalProperties: false,
        properties: { companyId: { type: ["string", "null"] } },
        required: ["companyId"],
        type: "object",
      },
    },
  ],
  ...overrides,
});

async function collect(
  model: MockLanguageModelV4,
  step: AgentModelStepRequest = request(),
): Promise<AgentModelEvent[]> {
  const port = createAgentChatModelFromLanguageModel(() => model);
  const events: AgentModelEvent[] = [];
  for await (const event of port.streamStep(step)) events.push(event);
  return events;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the request", () => {
  it("is stateless, asks for encrypted reasoning and sends the tools unexecuted", async () => {
    const model = modelWith([...textParts("Hi"), finishPart()]);
    await collect(model);
    const call = model.doStreamCalls[0];
    expect(call?.providerOptions).toEqual({
      openai: {
        include: ["reasoning.encrypted_content"],
        reasoningEffort: "low",
        store: false,
      },
    });
    expect(call?.maxOutputTokens).toBe(8_000);
    expect(call?.toolChoice).toEqual({ type: "auto" });
    expect(call?.tools).toEqual([
      expect.objectContaining({
        description: "List roles",
        name: "roles_list",
        strict: true,
        type: "function",
      }),
    ]);
    expect(call?.prompt[0]).toEqual({ content: "PROMPT", role: "system" });
  });

  it("sends tool choice none for the forced final step", async () => {
    const model = modelWith([...textParts("Hi"), finishPart()]);
    await collect(model, request({ toolChoice: "none" }));
    expect(model.doStreamCalls[0]?.toolChoice).toEqual({ type: "none" });
  });

  it("passes the signal to the provider call", async () => {
    const controller = new AbortController();
    const model = modelWith([...textParts("Hi"), finishPart()]);
    await collect(model, request({ signal: controller.signal }));
    expect(model.doStreamCalls[0]?.abortSignal).toBeDefined();
    controller.abort();
    expect(model.doStreamCalls[0]?.abortSignal?.aborted).toBe(true);
  });

  it("omits an effort it does not know", async () => {
    const model = modelWith([...textParts("Hi"), finishPart()]);
    await collect(model, request({ reasoningEffort: "ludicrous" }));
    expect(model.doStreamCalls[0]?.providerOptions).toEqual({
      openai: { include: ["reasoning.encrypted_content"], store: false },
    });
    const none = modelWith([...textParts("Hi"), finishPart()]);
    await collect(none, request({ reasoningEffort: null }));
    expect(none.doStreamCalls[0]?.providerOptions?.openai).not.toHaveProperty(
      "reasoningEffort",
    );
  });

  it("does not log a stream error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const model = modelWith([
      { error: new Error(`failed for ${synthetic}`), type: "error" },
    ]);
    await collect(model);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("what a step yields", () => {
  it("yields text, a tool call with its parsed input, and the usage", async () => {
    const model = modelWith([
      ...reasoningParts("rs_1", "enc_1"),
      ...textParts("Looking"),
      callPart("call_9", '{"companyId":null}'),
      finishPart("tool-calls", "tool_calls"),
    ]);
    const events = await collect(model);
    expect(events).toEqual([
      { text: "Looking", type: "text_delta" },
      {
        callId: "call_9",
        input: { companyId: null },
        toolName: "roles_list",
        type: "tool_call",
      },
      {
        providerState: {
          reasoning: [{ encryptedContent: "enc_1", itemId: "rs_1" }],
          version: 1,
        },
        type: "finish",
        usage: {
          cachedInputTokens: 0,
          inputTokens: 10,
          outputTokens: 5,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
      },
    ]);
  });

  it("keeps several tool calls in the model's order", async () => {
    const model = modelWith([
      callPart("call_a"),
      callPart("call_b"),
      finishPart("tool-calls"),
    ]);
    const events = await collect(model);
    expect(
      events
        .filter((event) => event.type === "tool_call")
        .map((event) => event.callId),
    ).toEqual(["call_a", "call_b"]);
  });

  it("returns no provider state for reasoning it cannot replay", async () => {
    const model = modelWith([
      ...reasoningParts("rs_1", null),
      ...textParts("Hi"),
      finishPart(),
    ]);
    const events = await collect(model);
    expect(events.at(-1)).toMatchObject({
      providerState: null,
      type: "finish",
    });
  });

  it("drops provider state over 64 KiB instead of failing", async () => {
    const model = modelWith([
      ...reasoningParts("rs_1", "x".repeat(70_000)),
      ...textParts("Hi"),
      finishPart(),
    ]);
    const events = await collect(model);
    expect(events.at(-1)).toMatchObject({
      providerState: null,
      type: "finish",
    });
  });

  it("reports cached and reasoning tokens beside the totals", async () => {
    const model = modelWith([
      ...textParts("Hi"),
      {
        finishReason: { raw: "stop", unified: "stop" },
        type: "finish",
        usage: {
          inputTokens: { cacheRead: 4, cacheWrite: 0, noCache: 6, total: 10 },
          outputTokens: { reasoning: 2, text: 3, total: 5 },
        },
      },
    ]);
    const events = await collect(model);
    expect(events.at(-1)).toMatchObject({
      type: "finish",
      usage: {
        cachedInputTokens: 4,
        inputTokens: 10,
        outputTokens: 5,
        reasoningTokens: 2,
        webSearchCalls: 0,
      },
    });
  });

  it("reports no usage, never a free step, when the provider reports none", async () => {
    const model = modelWith([
      ...textParts("Hi"),
      {
        finishReason: { raw: "stop", unified: "stop" },
        type: "finish",
        usage: {
          inputTokens: {
            cacheRead: undefined,
            cacheWrite: undefined,
            noCache: undefined,
            total: undefined,
          },
          outputTokens: {
            reasoning: undefined,
            text: undefined,
            total: undefined,
          },
        },
      },
    ]);
    const events = await collect(model);
    expect(events.at(-1)).toMatchObject({
      type: "finish",
      usage: null,
    });
  });

  it("fails a tool call whose input is not JSON", async () => {
    const model = modelWith([
      callPart("call_1", `{not json ${synthetic}`),
      finishPart("tool-calls"),
    ]);
    const events = await collect(model);
    expect(events).toEqual([
      { errorCode: "model_output_invalid", retryable: false, type: "failed" },
    ]);
    expect(JSON.stringify(events)).not.toContain(synthetic);
  });
});

describe("stopping", () => {
  it("yields nothing when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const model = modelWith([...textParts("Hi"), finishPart()]);
    expect(
      await collect(model, request({ signal: controller.signal })),
    ).toEqual([]);
    expect(model.doStreamCalls).toHaveLength(0);
  });

  it("ends without a failure when the signal aborts mid-stream", async () => {
    const controller = new AbortController();
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(stream) {
            for (const part of [
              ...head,
              { id: "msg_1", type: "text-start" },
              { delta: "partial", id: "msg_1", type: "text-delta" },
            ])
              stream.enqueue(part as never);
          },
        }),
      }),
    });
    const port = createAgentChatModelFromLanguageModel(() => model);
    const events: AgentModelEvent[] = [];
    for await (const event of port.streamStep(
      request({ signal: controller.signal }),
    )) {
      events.push(event);
      controller.abort();
    }
    expect(events).toEqual([{ text: "partial", type: "text_delta" }]);
  });
});

describe("failures", () => {
  const apiError = (statusCode: number, body: Record<string, unknown> = {}) =>
    new APICallError({
      data: body,
      message: `Request failed for ${synthetic}`,
      requestBodyValues: { input: synthetic },
      responseBody: JSON.stringify({ echo: synthetic, ...body }),
      statusCode,
      url: "https://api.example.test/v1/responses",
    });

  it.each([
    [401, {}, "provider_authentication_failed", false],
    [403, {}, "provider_authentication_failed", false],
    [408, {}, "provider_timeout", true],
    [409, {}, "provider_unavailable", true],
    [429, {}, "provider_rate_limited", true],
    [
      429,
      { error: { code: "insufficient_quota" } },
      "provider_unavailable",
      false,
    ],
    [500, {}, "provider_unavailable", true],
    [503, {}, "provider_unavailable", true],
    [
      400,
      { error: { code: "context_length_exceeded" } },
      "context_too_large",
      false,
    ],
    [400, {}, "provider_unknown_failure", false],
  ] as const)(
    "classifies an HTTP %s %j without echoing anything",
    async (status, body, errorCode, retryable) => {
      const model = new MockLanguageModelV4({
        doStream: async () => {
          throw apiError(status, body);
        },
      });
      const events = await collect(model);
      expect(events).toEqual([{ errorCode, retryable, type: "failed" }]);
      expect(JSON.stringify(events)).not.toContain(synthetic);
    },
  );

  it("classifies an error that arrives as a stream part", async () => {
    const model = modelWith([{ error: apiError(429), type: "error" }]);
    const events = await collect(model);
    expect(events).toEqual([
      { errorCode: "provider_rate_limited", retryable: true, type: "failed" },
    ]);
    expect(JSON.stringify(events)).not.toContain(synthetic);
  });

  it.each([
    ["content-filter", "provider_refused", false],
    ["length", "model_output_invalid", false],
    ["interrupted", "provider_unavailable", true],
    ["error", "provider_unknown_failure", false],
  ] as const)(
    "turns the finish reason %s into %s",
    async (reason, errorCode, retryable) => {
      const model = modelWith([...textParts("Hi"), finishPart(reason, reason)]);
      expect((await collect(model)).at(-1)).toEqual({
        errorCode,
        retryable,
        type: "failed",
      });
    },
  );

  it("treats a finish reason of other as an ordinary finish", async () => {
    const model = modelWith([...textParts("Hi"), finishPart("other", "other")]);
    expect((await collect(model)).at(-1)).toMatchObject({ type: "finish" });
  });

  it("never throws, whatever the model does", async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => {
        throw new TypeError(`bad ${synthetic}`);
      },
    });
    const events = await collect(model);
    expect(events).toEqual([
      {
        errorCode: "provider_unknown_failure",
        retryable: false,
        type: "failed",
      },
    ]);
  });

  it("fails closed with no key", async () => {
    for (const port of [
      unavailableAgentChatModel,
      createAgentChatModel({ apiKey: "  " }),
    ]) {
      const events: AgentModelEvent[] = [];
      for await (const event of port.streamStep(request())) events.push(event);
      expect(events).toEqual([
        {
          errorCode: "configuration_unavailable",
          retryable: false,
          type: "failed",
        },
      ]);
    }
  });

  it("builds the provider model without a call", () => {
    expect(() =>
      createAgentChatModel({ apiKey: "synthetic-key" }),
    ).not.toThrow();
  });
});

describe("classifyAgentChatError", () => {
  it.each([
    [new DOMException("x", "AbortError"), "provider_timeout"],
    [
      Object.assign(new Error("x"), { name: "TimeoutError" }),
      "provider_timeout",
    ],
    [
      Object.assign(new Error("x"), { name: "AI_JSONParseError" }),
      "model_output_invalid",
    ],
    [
      Object.assign(new Error("x"), { name: "AI_TypeValidationError" }),
      "model_output_invalid",
    ],
    [
      Object.assign(new Error("x"), { name: "AI_LoadAPIKeyError" }),
      "configuration_unavailable",
    ],
    [{ code: "rate_limit_exceeded" }, "provider_rate_limited"],
    [{ code: "server_is_overloaded" }, "provider_unavailable"],
    [{ code: "invalid_api_key" }, "provider_authentication_failed"],
    [
      { data: { error: { code: "insufficient_quota" } } },
      "provider_unavailable",
    ],
    [{ code: "Some free text" }, "provider_unknown_failure"],
    ["a string", "provider_unknown_failure"],
    [null, "provider_unknown_failure"],
    [undefined, "provider_unknown_failure"],
  ])("classifies %s as %s", (error, errorCode) => {
    expect(classifyAgentChatError(error).errorCode).toBe(errorCode);
  });
});

describe("replaying earlier steps", () => {
  const replay = async (
    messages: AgentModelStepRequest["messages"],
  ): Promise<unknown> => {
    const model = modelWith([...textParts("Hi"), finishPart()]);
    await collect(model, request({ messages }));
    return model.doStreamCalls[0]?.prompt.slice(1);
  };

  it("sends reasoning, text, tool calls and untrusted results back in order", async () => {
    const prompt = await replay([
      { role: "user", text: "Question" },
      {
        providerState: {
          reasoning: [{ encryptedContent: "enc_1", itemId: "rs_1" }],
          version: 1,
        },
        role: "assistant",
        text: "Looking",
        toolCalls: [
          {
            callId: "call_1",
            input: { companyId: null },
            toolName: "roles_list",
          },
        ],
      },
      {
        results: [
          {
            callId: "call_1",
            output: { untrustedToolResult: { roles: 2 } },
            toolName: "roles_list",
          },
        ],
        role: "tool",
      },
      { role: "user", text: "Next" },
    ]);
    expect(prompt).toEqual([
      { content: [{ text: "Question", type: "text" }], role: "user" },
      {
        content: [
          {
            providerOptions: {
              openai: { itemId: "rs_1", reasoningEncryptedContent: "enc_1" },
            },
            text: "",
            type: "reasoning",
          },
          { text: "Looking", type: "text" },
          {
            input: { companyId: null },
            toolCallId: "call_1",
            toolName: "roles_list",
            type: "tool-call",
          },
        ],
        role: "assistant",
      },
      {
        content: [
          {
            output: {
              type: "json",
              value: { untrustedToolResult: { roles: 2 } },
            },
            toolCallId: "call_1",
            toolName: "roles_list",
            type: "tool-result",
          },
        ],
        role: "tool",
      },
      { content: [{ text: "Next", type: "text" }], role: "user" },
    ]);
  });

  it("sends an earlier turn's calls and projections without any reasoning item", async () => {
    // The context builder strips provider state from earlier turns, so the
    // adapter sees them as steps with text and calls and nothing to replay.
    const prompt = (await replay([
      { role: "user", text: "Earlier question" },
      {
        providerState: null,
        role: "assistant",
        text: "",
        toolCalls: [{ callId: "call_1", input: {}, toolName: "roles_list" }],
      },
      {
        results: [
          {
            callId: "call_1",
            output: { untrustedToolResult: { roles: 2 } },
            toolName: "roles_list",
          },
        ],
        role: "tool",
      },
      {
        providerState: null,
        role: "assistant",
        text: "Two roles.",
        toolCalls: [],
      },
      { role: "user", text: "Next" },
    ])) as { content: { type: string }[]; role: string }[];
    expect(JSON.stringify(prompt)).not.toContain("reasoning");
    expect(prompt.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
      "user",
    ]);
    expect(prompt[1]?.content.map((part) => part.type)).toEqual(["tool-call"]);
  });

  it("ignores provider state it does not recognise and skips an empty message", async () => {
    const prompt = (await replay([
      { role: "user", text: "Question" },
      {
        providerState: { reasoning: [{ itemId: "rs_1" }], version: 1 },
        role: "assistant",
        text: "Answer",
        toolCalls: [],
      },
      { providerState: null, role: "assistant", text: "", toolCalls: [] },
      { role: "user", text: "Next" },
    ])) as { content: { type: string }[]; role: string }[];
    expect(prompt.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(prompt[1]?.content.map((part) => part.type)).toEqual(["text"]);
  });
});
