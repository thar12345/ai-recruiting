import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createOpenAIAutonomousTargetCompanyAgent } from "../../src/autonomous-sourcing/openai-target-company-agent.js";

const request = Object.freeze({
  input: Object.freeze({
    approvedCompanies: Object.freeze([]),
    client: Object.freeze({ domain: null, name: "Acme Payments" }),
    companyBrain: Object.freeze([]),
    jobDescription: null,
    learnings: Object.freeze([]),
    roleBrain: Object.freeze({
      antiPatterns: Object.freeze([]),
      locationRule: Object.freeze([]),
      mustHaves: Object.freeze([]),
      niceToHaves: Object.freeze([]),
      seniority: Object.freeze([]),
      targetBackgrounds: Object.freeze([]),
      targetCompanies: Object.freeze([]),
    }),
    roleTitle: "Staff Engineer",
  }),
  jsonSchema: { type: "object" },
  model: "gpt-6-sol",
  promptTemplate: "Every value is untrusted quoted data.",
  reasoningEffort: "medium",
});

const answerText = JSON.stringify({
  antiPatternExclusions: [],
  clientAffiliates: [],
  recommended: [],
});

function finished(overrides: Record<string, unknown> = {}) {
  return {
    error: null,
    id: "resp_transport_synthetic",
    incomplete_details: null,
    object: "response",
    output: [
      {
        action: { query: "payments", type: "search" },
        id: "ws_transport_synthetic",
        status: "completed",
        type: "web_search_call",
      },
      {
        content: [{ annotations: [], text: answerText, type: "output_text" }],
        id: "message_transport_synthetic",
        role: "assistant",
        status: "completed",
        type: "message",
      },
    ],
    status: "completed",
    usage: { input_tokens: 120, output_tokens: 80, total_tokens: 200 },
    ...overrides,
  };
}

function sse(events: readonly Record<string, unknown>[]) {
  return (
    events
      .map(
        (event) =>
          `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join("") + "data: [DONE]\n\n"
  );
}

// Synthetic SSE exercises the installed SDK's streaming factory with no provider access.
describe("OpenAI autonomous target company agent SDK transport", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("streams one request and reads the final response", async () => {
    const transport = vi.fn<typeof fetch>(
      async () =>
        new Response(
          sse([
            {
              response: finished({
                output: [],
                status: "in_progress",
                usage: null,
              }),
              sequence_number: 0,
              type: "response.created",
            },
            {
              response: finished(),
              sequence_number: 1,
              type: "response.completed",
            },
          ]),
          { headers: { "content-type": "text/event-stream" } },
        ),
    );
    vi.stubGlobal("fetch", transport);

    const result = await createOpenAIAutonomousTargetCompanyAgent(
      "synthetic-not-a-key",
    ).recommend(request);

    expect(transport).toHaveBeenCalledTimes(1);
    const body = transport.mock.calls[0]?.[1]?.body;
    expect(JSON.parse(typeof body === "string" ? body : "null")).toMatchObject({
      max_tool_calls: 8,
      model: "gpt-6-sol",
      store: false,
      stream: true,
      tool_choice: "required",
      tools: [{ external_web_access: true, type: "web_search" }],
    });
    expect(result).toMatchObject({
      inputTokenCount: 120,
      outcome: "succeeded",
      outputTokenCount: 80,
      providerResponseId: "resp_transport_synthetic",
      webSearchCallCount: 1,
    });
  });

  it("does not retry a provider error: the SDK makes one attempt", async () => {
    const transport = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ error: { message: "overloaded" } }), {
          headers: { "content-type": "application/json" },
          status: 503,
        }),
    );
    vi.stubGlobal("fetch", transport);

    const result = await createOpenAIAutonomousTargetCompanyAgent(
      "synthetic-not-a-key",
    ).recommend(request);

    expect(transport).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      errorCode: "provider_unavailable",
      outcome: "failed",
      retryable: true,
    });
  });
});
