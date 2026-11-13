import { describe, expect, it } from "vitest";

import { readResponsesUsage, sumModelUsage } from "../src/openai-usage.js";

describe("readResponsesUsage", () => {
  it("reads input, output, cached, reasoning and web search calls", () => {
    expect(
      readResponsesUsage({
        output: [
          { type: "reasoning" },
          { status: "completed", type: "web_search_call" },
          { status: "failed", type: "web_search_call" },
          { type: "message" },
        ],
        usage: {
          input_tokens: 1_000,
          input_tokens_details: { cached_tokens: 600 },
          output_tokens: 200,
          output_tokens_details: { reasoning_tokens: 150 },
        },
      }),
    ).toEqual({
      cachedInputTokens: 600,
      inputTokens: 1_000,
      outputTokens: 200,
      reasoningTokens: 150,
      webSearchCalls: 2,
    });
  });

  it("counts absent details as zero", () => {
    expect(
      readResponsesUsage({ usage: { input_tokens: 5, output_tokens: 7 } }),
    ).toEqual({
      cachedInputTokens: 0,
      inputTokens: 5,
      outputTokens: 7,
      reasoningTokens: 0,
      webSearchCalls: 0,
    });
  });

  it("is null when the response reports no usable usage", () => {
    expect(readResponsesUsage({})).toBeNull();
    expect(readResponsesUsage({ usage: null })).toBeNull();
    expect(readResponsesUsage({ usage: { output_tokens: 7 } })).toBeNull();
    expect(readResponsesUsage({ usage: { input_tokens: 7 } })).toBeNull();
    expect(
      readResponsesUsage({ usage: { input_tokens: -1, output_tokens: 7 } }),
    ).toBeNull();
    expect(
      readResponsesUsage({ usage: { input_tokens: 1.5, output_tokens: 7 } }),
    ).toBeNull();
    expect(
      readResponsesUsage({ usage: { input_tokens: "5", output_tokens: 7 } }),
    ).toBeNull();
  });

  it("is null when the details do not add up", () => {
    expect(
      readResponsesUsage({
        usage: {
          input_tokens: 5,
          input_tokens_details: { cached_tokens: 6 },
          output_tokens: 7,
        },
      }),
    ).toBeNull();
    expect(
      readResponsesUsage({
        usage: {
          input_tokens: 5,
          output_tokens: 7,
          output_tokens_details: { reasoning_tokens: "many" },
        },
      }),
    ).toBeNull();
  });
});

describe("sumModelUsage", () => {
  const part = {
    cachedInputTokens: 1,
    inputTokens: 10,
    outputTokens: 4,
    reasoningTokens: 2,
    webSearchCalls: 1,
  };

  it("adds every figure", () => {
    expect(sumModelUsage([part, part])).toEqual({
      cachedInputTokens: 2,
      inputTokens: 20,
      outputTokens: 8,
      reasoningTokens: 4,
      webSearchCalls: 2,
    });
  });

  it("is null when any part reported nothing", () => {
    expect(sumModelUsage([part, null])).toBeNull();
  });
});
