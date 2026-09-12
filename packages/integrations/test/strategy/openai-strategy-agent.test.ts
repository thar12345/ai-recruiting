import { strategyAgentBusinessDataEnvelope } from "@provena/application";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createOpenAIStrategyAgentFromSender,
  strategyAgentOpenAIJsonSchema,
  strategyAgentOpenAIJsonSchemaV2,
  strategyAgentOpenAIJsonSchemaV3,
  strategyAgentOpenAIJsonSchemaV3Routes,
  strategyAgentOpenAIMaxOutputTokens,
} from "../../src/strategy/openai-strategy-agent.js";
import {
  exactAgentInput,
  exactAgentInputV2,
  exactAgentInputV3,
  openAIResponse,
  structuralReadiness,
} from "./openai-support.js";

function providerRefusal() {
  return openAIResponse(null, {
    output: [
      {
        content: [
          { refusal: "synthetic private refusal text", type: "refusal" },
        ],
        id: "message_refusal",
        role: "assistant",
        status: "completed",
        type: "message",
      },
    ],
    output_text: "",
  });
}

describe("OpenAI Strategy agent", () => {
  it("keeps the reviewed output ceiling within the selected model limit", () => {
    expect(strategyAgentOpenAIMaxOutputTokens).toBe(32_768);
    expect(strategyAgentOpenAIMaxOutputTokens).toBeLessThanOrEqual(128_000);
  });

  it("sends the exact prompt-driven, tool-free foreground request", async () => {
    const output = structuralReadiness.agentOutcomes[0];
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse({ result: output })),
    };
    const input = await exactAgentInput(strategyAgentOpenAIJsonSchema);

    await expect(
      createOpenAIStrategyAgentFromSender(sender).respond(input),
    ).resolves.toEqual({
      inputTokenCount: 31,
      outcome: "succeeded",
      output,
      outputTokenCount: 47,
      providerResponseId: "resp_strategy_synthetic",
      usageMeasurementStatus: "reported",
    });

    expect(sender.create).toHaveBeenCalledTimes(1);
    expect(sender.create).toHaveBeenCalledWith(
      {
        background: false,
        input: expect.any(String),
        instructions: input.prompt.template,
        max_output_tokens: strategyAgentOpenAIMaxOutputTokens,
        model: "synthetic-prompt-selected-model",
        reasoning: { effort: "low" },
        store: false,
        stream: false,
        text: {
          format: {
            name: "strategy_agent_response_v1",
            schema: strategyAgentOpenAIJsonSchema,
            strict: true,
            type: "json_schema",
          },
        },
        tool_choice: "none",
        tools: [],
      },
      {
        maxRetries: 0,
        signal: expect.any(AbortSignal),
        timeout: 30_000,
      },
    );
    const body = sender.create.mock.calls[0]![0];
    const decoded = JSON.parse(body.input) as Record<string, unknown>;
    expect(decoded).toEqual(strategyAgentBusinessDataEnvelope(input));
    expect(decoded).not.toHaveProperty("prompt");
    expect(decoded.history).not.toHaveProperty("canonicalCodePointCount");
    expect(decoded.history).not.toHaveProperty("canonicalUtf8ByteCount");
    expect(body).not.toHaveProperty("metadata");
    expect(body).not.toHaveProperty("previous_response_id");
  });

  it.each(structuralReadiness.agentOutcomes)(
    "unwraps the reviewed root for agent outcome $kind",
    async (output) => {
      const input = await exactAgentInput(strategyAgentOpenAIJsonSchema);
      const result = await createOpenAIStrategyAgentFromSender({
        create: vi.fn().mockResolvedValue(openAIResponse({ result: output })),
      }).respond(input);
      expect(result).toMatchObject({ outcome: "succeeded", output });
    },
  );

  it("keeps prompt-injection text inert inside prompt-free business data", async () => {
    const output = structuralReadiness.agentOutcomes[0];
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse({ result: output })),
    };
    const base = await exactAgentInput(strategyAgentOpenAIJsonSchema);
    const input = {
      ...base,
      conversation: {
        ...base.conversation,
        messages: base.conversation.messages.map((message) => ({
          ...message,
          content: structuralReadiness.promptInjection,
        })),
      },
    };
    await expect(
      createOpenAIStrategyAgentFromSender(sender).respond(input),
    ).resolves.toMatchObject({
      outcome: "succeeded",
      output: structuralReadiness.agentOutcomes[0],
    });
    const body = sender.create.mock.calls[0]![0];
    expect(JSON.parse(body.input).conversation.messages[0].content).toBe(
      structuralReadiness.promptInjection,
    );
    expect(body.instructions).toBe(base.prompt.template);
  });

  it("accepts a semantically identical schema with different key order", async () => {
    const schema = {
      type: strategyAgentOpenAIJsonSchema.type,
      required: strategyAgentOpenAIJsonSchema.required,
      properties: strategyAgentOpenAIJsonSchema.properties,
      additionalProperties: strategyAgentOpenAIJsonSchema.additionalProperties,
      $defs: strategyAgentOpenAIJsonSchema.$defs,
    };
    const sender = {
      create: vi
        .fn()
        .mockResolvedValue(
          openAIResponse({ result: structuralReadiness.agentOutcomes[0] }),
        ),
    };
    await createOpenAIStrategyAgentFromSender(sender).respond(
      await exactAgentInput(schema),
    );
    expect(sender.create).toHaveBeenCalledOnce();
    expect(sender.create.mock.calls[0]![0].text?.format).toMatchObject({
      schema: strategyAgentOpenAIJsonSchema,
    });
  });

  it("accepts the reviewed Filters V2 schema without dropping V1 support", async () => {
    const sender = {
      create: vi
        .fn()
        .mockResolvedValue(
          openAIResponse({ result: structuralReadiness.agentOutcomes[0] }),
        ),
    };
    const input = await exactAgentInputV2(strategyAgentOpenAIJsonSchemaV2);
    await expect(
      createOpenAIStrategyAgentFromSender(sender).respond(input),
    ).resolves.toMatchObject({
      outcome: "succeeded",
      output: structuralReadiness.agentOutcomes[0],
    });
    expect(sender.create).toHaveBeenCalledOnce();
    expect(sender.create.mock.calls[0]![0].text?.format).toMatchObject({
      name: "strategy_agent_response_filters_v2",
      schema: strategyAgentOpenAIJsonSchemaV2,
    });
    expect(JSON.parse(sender.create.mock.calls[0]![0].input)).toMatchObject({
      capabilityContext: input.capabilityContext,
      capabilityContextChecksum: input.capabilityContextChecksum,
    });
  });

  it("makes no V2 request without an exact pinned capability context", async () => {
    const sender = { create: vi.fn() };
    const input = await exactAgentInputV2(strategyAgentOpenAIJsonSchemaV2);
    await expect(
      createOpenAIStrategyAgentFromSender(sender).respond({
        ...input,
        capabilityContext: undefined,
      } as never),
    ).resolves.toMatchObject({
      errorCode: "strategy_output_invalid",
      outcome: "failed",
    });
    expect(sender.create).not.toHaveBeenCalled();
  });

  it("makes no request when the reviewed output schema crosses the pinned mapping", async () => {
    const sender = { create: vi.fn() };
    const input = await exactAgentInputV2(strategyAgentOpenAIJsonSchema);
    await expect(
      createOpenAIStrategyAgentFromSender(sender).respond(input),
    ).resolves.toMatchObject({
      errorCode: "strategy_output_invalid",
      outcome: "failed",
    });
    expect(sender.create).not.toHaveBeenCalled();
  });

  it("makes no V2 request when the capability checksum does not match", async () => {
    const sender = { create: vi.fn() };
    const input = await exactAgentInputV2(strategyAgentOpenAIJsonSchemaV2);
    await expect(
      createOpenAIStrategyAgentFromSender(sender).respond({
        ...input,
        capabilityContextChecksum: "0".repeat(64),
      }),
    ).resolves.toMatchObject({
      errorCode: "strategy_output_invalid",
      outcome: "failed",
    });
    expect(sender.create).not.toHaveBeenCalled();
  });

  it("selects the reviewed Filters V3 schema only for the V3 mapping", async () => {
    const sender = {
      create: vi
        .fn()
        .mockResolvedValue(
          openAIResponse({ result: structuralReadiness.agentOutcomes[0] }),
        ),
    };
    const input = await exactAgentInputV3(strategyAgentOpenAIJsonSchemaV3);
    await expect(
      createOpenAIStrategyAgentFromSender(sender).respond(input),
    ).resolves.toMatchObject({
      outcome: "succeeded",
      output: structuralReadiness.agentOutcomes[0],
    });
    expect(sender.create).toHaveBeenCalledOnce();
    expect(sender.create.mock.calls[0]![0].text?.format).toMatchObject({
      name: "strategy_agent_response_filters_v3",
      schema: strategyAgentOpenAIJsonSchemaV3,
    });
    expect(JSON.parse(sender.create.mock.calls[0]![0].input)).toMatchObject({
      capabilityContext: input.capabilityContext,
      capabilityContextChecksum: input.capabilityContextChecksum,
    });
  });

  it("sends the route-aware schema for its exact prompt schema and drops a null proposal route list", async () => {
    const filters = {
      ...structuralReadiness.generation.content.filters,
      schemaVersion: 3,
    };
    const proposed = structuralReadiness.agentOutcomes[3]!;
    const outcome = {
      ...proposed,
      proposal: {
        ...proposed.proposal!,
        changedBlocks: ["filters"],
        criteria: null,
        filters: { ...filters, routes: null },
      },
    };
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse({ result: outcome })),
    };
    const input = await exactAgentInputV3(
      strategyAgentOpenAIJsonSchemaV3Routes,
    );
    const result =
      await createOpenAIStrategyAgentFromSender(sender).respond(input);
    expect(result.outcome).toBe("succeeded");
    expect(
      (result as { output: { proposal: { filters: unknown } } }).output.proposal
        .filters,
    ).toStrictEqual(filters);
    expect(sender.create).toHaveBeenCalledOnce();
    expect(sender.create.mock.calls[0]![0].text?.format).toMatchObject({
      name: "strategy_agent_response_filters_v3_routes",
      schema: strategyAgentOpenAIJsonSchemaV3Routes,
    });
  });

  it.each([
    ["V3 schema with the V2 mapping", strategyAgentOpenAIJsonSchemaV3, 2],
    [
      "route-aware V3 schema with the V2 mapping",
      strategyAgentOpenAIJsonSchemaV3Routes,
      2,
    ],
    ["V2 schema with the V3 mapping", strategyAgentOpenAIJsonSchemaV2, 3],
    ["V1 schema with the V3 mapping", strategyAgentOpenAIJsonSchema, 3],
  ] as const)(
    "makes no request for a %s",
    async (_name, schema, mappingVersion) => {
      const sender = { create: vi.fn() };
      const input =
        mappingVersion === 2
          ? await exactAgentInputV2(schema)
          : await exactAgentInputV3(schema);
      await expect(
        createOpenAIStrategyAgentFromSender(sender).respond(input),
      ).resolves.toMatchObject({
        errorCode: "strategy_output_invalid",
        outcome: "failed",
      });
      expect(sender.create).not.toHaveBeenCalled();
    },
  );

  it("makes no V3 request without an exact pinned capability context", async () => {
    const sender = { create: vi.fn() };
    const input = await exactAgentInputV3(strategyAgentOpenAIJsonSchemaV3);
    for (const changed of [
      { ...input, capabilityContext: undefined },
      { ...input, capabilityContextChecksum: "0".repeat(64) },
    ]) {
      await expect(
        createOpenAIStrategyAgentFromSender(sender).respond(changed as never),
      ).resolves.toMatchObject({
        errorCode: "strategy_output_invalid",
        outcome: "failed",
      });
    }
    expect(sender.create).not.toHaveBeenCalled();
  });

  it.each([{}, [], null, { ...strategyAgentOpenAIJsonSchema, extra: 1 }])(
    "makes no request for a non-reviewed stored schema %#",
    async (outputSchema) => {
      const sender = { create: vi.fn() };
      const result = await createOpenAIStrategyAgentFromSender(sender).respond(
        await exactAgentInput(outputSchema),
      );
      expect(result).toMatchObject({
        errorCode: "provider_not_configured",
        outcome: "failed",
      });
      expect(sender.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    structuralReadiness.agentOutcomes[0],
    { result: structuralReadiness.agentOutcomes[0], unexpected: true },
    [],
    null,
  ])("fails closed for malformed result wrapper %#", async (wrapped) => {
    const result = await createOpenAIStrategyAgentFromSender({
      create: vi.fn().mockResolvedValue(openAIResponse(wrapped)),
    }).respond(await exactAgentInput(strategyAgentOpenAIJsonSchema));
    expect(result).toMatchObject({
      errorCode: "strategy_output_invalid",
      outcome: "failed",
    });
  });

  it("does not retain raw provider output when the wrapper is malformed", async () => {
    const result = await createOpenAIStrategyAgentFromSender({
      create: vi.fn().mockResolvedValue(
        openAIResponse({
          privateProviderOutput: "must-not-escape",
          result: structuralReadiness.agentOutcomes[0],
        }),
      ),
    }).respond(await exactAgentInput(strategyAgentOpenAIJsonSchema));
    expect(result).toMatchObject({
      errorCode: "strategy_output_invalid",
      outcome: "failed",
    });
    expect(JSON.stringify(result)).not.toContain("must-not-escape");
  });

  it("distinguishes an in-schema scope refusal from a provider refusal", async () => {
    const scoped = structuralReadiness.agentOutcomes[2];
    const input = await exactAgentInput(strategyAgentOpenAIJsonSchema);
    await expect(
      createOpenAIStrategyAgentFromSender({
        create: vi.fn().mockResolvedValue(openAIResponse({ result: scoped })),
      }).respond(input),
    ).resolves.toMatchObject({ outcome: "succeeded", output: scoped });

    const providerResult = await createOpenAIStrategyAgentFromSender({
      create: vi.fn().mockResolvedValue(providerRefusal()),
    }).respond(input);
    expect(providerResult).toMatchObject({
      errorCode: "provider_refused",
      outcome: "failed",
    });
    expect(JSON.stringify(providerResult)).not.toContain("private refusal");
  });
});
