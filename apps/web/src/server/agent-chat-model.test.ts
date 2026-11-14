// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AgentModelEvent } from "@provena/application";

import { agentChatModelFor } from "./agent-chat-model";

const request = {
  instructions: "PROMPT",
  messages: [{ role: "user" as const, text: "Hi" }],
  model: "model-x",
  reasoningEffort: null,
  signal: new AbortController().signal,
  toolChoice: "auto" as const,
  tools: [],
};

describe("agentChatModelFor", () => {
  it("fails closed without a key and makes no provider call", async () => {
    const events: AgentModelEvent[] = [];
    for await (const event of agentChatModelFor(undefined).streamStep(request))
      events.push(event);
    expect(events).toEqual([
      {
        errorCode: "configuration_unavailable",
        retryable: false,
        type: "failed",
      },
    ]);
  });

  it("builds the provider model when a key is configured", () => {
    expect(agentChatModelFor("synthetic-key").streamStep).toBeTypeOf(
      "function",
    );
  });
});
