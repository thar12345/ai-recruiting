import { describe, expect, it, vi } from "vitest";
import { APIUserAbortError } from "openai";

vi.mock("server-only", () => ({}));

import {
  createOpenAIStrategyGeneratorFromSender,
  strategyGenerationOpenAIJsonSchema,
  strategyGenerationOpenAIJsonSchemaV2,
  strategyGenerationOpenAIJsonSchemaV3,
  strategyGenerationOpenAIJsonSchemaV3Routes,
  strategyGenerationOpenAIMaxOutputTokens,
} from "../../src/strategy/openai-strategy.js";
import {
  exactGenerationInput,
  exactGenerationInputV2,
  exactGenerationInputV3,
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

describe("OpenAI Strategy generator", () => {
  it("keeps the reviewed ceiling within the selected model's documented limit", () => {
    const documentedTerraMaximumOutputTokens = 128_000;
    expect(strategyGenerationOpenAIMaxOutputTokens).toBe(65_536);
    expect(strategyGenerationOpenAIMaxOutputTokens).toBeLessThanOrEqual(
      documentedTerraMaximumOutputTokens,
    );
  });

  it("sends the exact prompt-driven, tool-free foreground request", async () => {
    const sender = {
      create: vi
        .fn()
        .mockResolvedValue(openAIResponse(structuralReadiness.generation)),
    };
    const input = exactGenerationInput(strategyGenerationOpenAIJsonSchema);

    await expect(
      createOpenAIStrategyGeneratorFromSender(sender).generate(input),
    ).resolves.toEqual({
      inputTokenCount: 31,
      outcome: "succeeded",
      output: structuralReadiness.generation,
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
        max_output_tokens: strategyGenerationOpenAIMaxOutputTokens,
        model: "synthetic-prompt-selected-model",
        reasoning: { effort: "low" },
        store: false,
        stream: false,
        text: {
          format: {
            name: "strategy_generation_v1",
            schema: strategyGenerationOpenAIJsonSchema,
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
        timeout: 90_000,
      },
    );
    const body = sender.create.mock.calls[0]![0];
    const decoded = JSON.parse(body.input) as Record<string, unknown>;
    expect(decoded).toEqual({
      asOfDate: input.asOfDate,
      company: input.company,
      companyBrain: input.companyBrain,
      role: input.role,
      roleBrain: input.roleBrain,
      schemaVersion: input.schemaVersion,
      strategy: input.strategy,
    });
    expect(decoded).not.toHaveProperty("prompt");
    expect(body).not.toHaveProperty("metadata");
    expect(body).not.toHaveProperty("previous_response_id");
  });

  it.each([
    { responseAfter: 45_000, outcome: "succeeded" },
    { responseAfter: 91_000, outcome: "failed" },
  ] as const)(
    "bounds a generation completing after $responseAfter ms",
    async ({ responseAfter, outcome }) => {
      vi.useFakeTimers();
      const timeout = vi
        .spyOn(AbortSignal, "timeout")
        .mockImplementation((ms) => {
          const controller = new AbortController();
          setTimeout(() => controller.abort(), ms);
          return controller.signal;
        });
      const sender = {
        create: vi.fn(
          async (_body: unknown, options: { signal: AbortSignal }) =>
            new Promise<ReturnType<typeof openAIResponse>>(
              (resolve, reject) => {
                options.signal.addEventListener("abort", () => {
                  reject(new APIUserAbortError());
                });
                setTimeout(
                  () => resolve(openAIResponse(structuralReadiness.generation)),
                  responseAfter,
                );
              },
            ),
        ),
      };
      try {
        const pending = createOpenAIStrategyGeneratorFromSender(
          sender,
        ).generate(exactGenerationInput(strategyGenerationOpenAIJsonSchema));
        await vi.advanceTimersByTimeAsync(90_000);
        const result = await pending;
        expect(result.outcome).toBe(outcome);
        if (outcome === "failed") {
          expect(result).toMatchObject({ errorCode: "provider_timeout" });
        }
        expect(timeout).toHaveBeenCalledWith(90_000);
        expect(sender.create).toHaveBeenCalledOnce();
      } finally {
        timeout.mockRestore();
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    },
  );

  it("keeps prompt-injection text inert inside the prompt-free JSON input", async () => {
    const sender = {
      create: vi
        .fn()
        .mockResolvedValue(openAIResponse(structuralReadiness.generation)),
    };
    const base = exactGenerationInput(strategyGenerationOpenAIJsonSchema);
    const input = {
      ...base,
      role: { ...base.role, title: structuralReadiness.promptInjection },
    };
    await createOpenAIStrategyGeneratorFromSender(sender).generate(input);
    const body = sender.create.mock.calls[0]![0];
    expect(JSON.parse(body.input).role.title).toBe(
      structuralReadiness.promptInjection,
    );
    expect(body.instructions).toBe(base.prompt.template);
  });

  it("accepts a semantically identical schema with different key order", async () => {
    const schema = {
      type: strategyGenerationOpenAIJsonSchema.type,
      required: strategyGenerationOpenAIJsonSchema.required,
      properties: strategyGenerationOpenAIJsonSchema.properties,
      additionalProperties:
        strategyGenerationOpenAIJsonSchema.additionalProperties,
      $defs: strategyGenerationOpenAIJsonSchema.$defs,
    };
    const sender = {
      create: vi
        .fn()
        .mockResolvedValue(openAIResponse(structuralReadiness.generation)),
    };
    await createOpenAIStrategyGeneratorFromSender(sender).generate(
      exactGenerationInput(schema),
    );
    expect(sender.create).toHaveBeenCalledOnce();
    expect(sender.create.mock.calls[0]![0].text?.format).toMatchObject({
      schema: strategyGenerationOpenAIJsonSchema,
    });
  });

  it("accepts the reviewed Filters V2 schema without dropping V1 support", async () => {
    const output = {
      ...structuralReadiness.generation,
      content: {
        ...structuralReadiness.generation.content,
        filters: {
          ...structuralReadiness.generation.content.filters,
          schemaVersion: 2,
        },
      },
    };
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse(output)),
    };
    const input = await exactGenerationInputV2(
      strategyGenerationOpenAIJsonSchemaV2,
    );
    await expect(
      createOpenAIStrategyGeneratorFromSender(sender).generate(input),
    ).resolves.toMatchObject({ outcome: "succeeded", output });
    expect(sender.create).toHaveBeenCalledOnce();
    expect(sender.create.mock.calls[0]![0].text?.format).toMatchObject({
      name: "strategy_generation_filters_v2",
      schema: strategyGenerationOpenAIJsonSchemaV2,
    });
    expect(JSON.parse(sender.create.mock.calls[0]![0].input)).toMatchObject({
      capabilityContext: input.capabilityContext,
      capabilityContextChecksum: input.capabilityContextChecksum,
    });
  });

  it("makes no V2 request without an exact pinned capability context", async () => {
    const sender = { create: vi.fn() };
    const input = await exactGenerationInputV2(
      strategyGenerationOpenAIJsonSchemaV2,
    );
    await expect(
      createOpenAIStrategyGeneratorFromSender(sender).generate({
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
    const input = await exactGenerationInputV2(
      strategyGenerationOpenAIJsonSchema,
    );
    await expect(
      createOpenAIStrategyGeneratorFromSender(sender).generate(input),
    ).resolves.toMatchObject({
      errorCode: "strategy_output_invalid",
      outcome: "failed",
    });
    expect(sender.create).not.toHaveBeenCalled();
  });

  it("makes no V2 request when the capability checksum does not match", async () => {
    const sender = { create: vi.fn() };
    const input = await exactGenerationInputV2(
      strategyGenerationOpenAIJsonSchemaV2,
    );
    await expect(
      createOpenAIStrategyGeneratorFromSender(sender).generate({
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
    const output = {
      ...structuralReadiness.generation,
      content: {
        ...structuralReadiness.generation.content,
        filters: {
          ...structuralReadiness.generation.content.filters,
          schemaVersion: 3,
        },
      },
    };
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse(output)),
    };
    const input = await exactGenerationInputV3(
      strategyGenerationOpenAIJsonSchemaV3,
    );
    await expect(
      createOpenAIStrategyGeneratorFromSender(sender).generate(input),
    ).resolves.toMatchObject({ outcome: "succeeded", output });
    expect(sender.create).toHaveBeenCalledOnce();
    expect(sender.create.mock.calls[0]![0].text?.format).toMatchObject({
      name: "strategy_generation_filters_v3",
      schema: strategyGenerationOpenAIJsonSchemaV3,
    });
    expect(JSON.parse(sender.create.mock.calls[0]![0].input)).toMatchObject({
      capabilityContext: input.capabilityContext,
      capabilityContextChecksum: input.capabilityContextChecksum,
    });
  });

  it("sends the route-aware schema for its exact prompt schema and drops a null route list", async () => {
    const filters = {
      ...structuralReadiness.generation.content.filters,
      schemaVersion: 3,
    };
    const response = (routes: unknown) => ({
      ...structuralReadiness.generation,
      content: {
        ...structuralReadiness.generation.content,
        filters: { ...filters, routes },
      },
    });
    const routes = [
      {
        childId: "route_key",
        intent: "Core individual contributors",
        kind: "filtered",
        share: 100,
        sort: "profile_updated",
      },
    ];
    const sender = {
      create: vi
        .fn()
        .mockResolvedValueOnce(openAIResponse(response(null)))
        .mockResolvedValueOnce(openAIResponse(response(routes))),
    };
    const input = await exactGenerationInputV3(
      strategyGenerationOpenAIJsonSchemaV3Routes,
    );
    const generator = createOpenAIStrategyGeneratorFromSender(sender);
    const collapsed = await generator.generate(input);
    expect(collapsed.outcome).toBe("succeeded");
    expect(
      (collapsed as { output: { content: { filters: unknown } } }).output
        .content.filters,
    ).toStrictEqual(filters);
    await expect(generator.generate(input)).resolves.toMatchObject({
      outcome: "succeeded",
      output: response(routes),
    });
    expect(sender.create).toHaveBeenCalledTimes(2);
    expect(sender.create.mock.calls[0]![0].text?.format).toMatchObject({
      name: "strategy_generation_filters_v3_routes",
      schema: strategyGenerationOpenAIJsonSchemaV3Routes,
    });
  });

  it.each([
    ["V3 schema with the V2 mapping", strategyGenerationOpenAIJsonSchemaV3, 2],
    [
      "route-aware V3 schema with the V2 mapping",
      strategyGenerationOpenAIJsonSchemaV3Routes,
      2,
    ],
    ["V2 schema with the V3 mapping", strategyGenerationOpenAIJsonSchemaV2, 3],
    ["V1 schema with the V3 mapping", strategyGenerationOpenAIJsonSchema, 3],
  ] as const)(
    "makes no request for a %s",
    async (_name, schema, mappingVersion) => {
      const sender = { create: vi.fn() };
      const input =
        mappingVersion === 2
          ? await exactGenerationInputV2(schema)
          : await exactGenerationInputV3(schema);
      await expect(
        createOpenAIStrategyGeneratorFromSender(sender).generate(input),
      ).resolves.toMatchObject({
        errorCode: "strategy_output_invalid",
        outcome: "failed",
      });
      expect(sender.create).not.toHaveBeenCalled();
    },
  );

  it("makes no V3 request without an exact pinned capability context", async () => {
    const sender = { create: vi.fn() };
    const input = await exactGenerationInputV3(
      strategyGenerationOpenAIJsonSchemaV3,
    );
    for (const changed of [
      { ...input, capabilityContext: undefined },
      { ...input, capabilityContextChecksum: "0".repeat(64) },
    ]) {
      await expect(
        createOpenAIStrategyGeneratorFromSender(sender).generate(
          changed as never,
        ),
      ).resolves.toMatchObject({
        errorCode: "strategy_output_invalid",
        outcome: "failed",
      });
    }
    expect(sender.create).not.toHaveBeenCalled();
  });

  it.each([{}, [], null, { ...strategyGenerationOpenAIJsonSchema, extra: 1 }])(
    "makes no request for a non-reviewed stored schema %#",
    async (outputSchema) => {
      const sender = { create: vi.fn() };
      const result = await createOpenAIStrategyGeneratorFromSender(
        sender,
      ).generate(exactGenerationInput(outputSchema));
      expect(result).toMatchObject({
        errorCode: "provider_not_configured",
        outcome: "failed",
      });
      expect(sender.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    [new APIUserAbortError(), "provider_timeout"],
    [{ status: 401 }, "provider_authentication_failed"],
    [{ status: 403 }, "provider_permission_denied"],
    [{ status: 400 }, "provider_unknown_failure"],
    [{ status: 404 }, "provider_unknown_failure"],
    [{ status: 408 }, "provider_timeout"],
    [
      { error: { code: "credit_balance_exhausted" }, status: 429 },
      "provider_credits_exhausted",
    ],
    [{ error: { code: "slow_down" }, status: 429 }, "provider_rate_limited"],
    [
      { error: { code: "unrecognized" }, status: 429 },
      "provider_unknown_failure",
    ],
    [{ status: 503 }, "provider_unavailable"],
    ["private provider detail", "provider_unknown_failure"],
  ] as const)(
    "maps thrown provider failure %# to a safe code",
    async (thrown, errorCode) => {
      const result = await createOpenAIStrategyGeneratorFromSender({
        create: vi.fn().mockRejectedValue(thrown),
      }).generate(exactGenerationInput(strategyGenerationOpenAIJsonSchema));
      expect(result).toEqual({
        errorCode,
        inputTokenCount: 0,
        outcome: "failed",
        outputTokenCount: 0,
        providerResponseId: null,
        usageMeasurementStatus: "unknown",
      });
      expect(JSON.stringify(result)).not.toContain("private provider detail");
    },
  );

  it.each([
    ["rate_limit_exceeded", "provider_rate_limited"],
    ["server_error", "provider_unavailable"],
    ["invalid_api_key", "provider_authentication_failed"],
    ["permission_denied", "provider_permission_denied"],
    ["unrecognized", "provider_unknown_failure"],
  ] as const)(
    "maps fulfilled provider error %s without its text",
    async (providerCode, errorCode) => {
      const result = await createOpenAIStrategyGeneratorFromSender({
        create: vi.fn().mockResolvedValue(
          openAIResponse(null, {
            error: { code: providerCode, message: "synthetic private detail" },
            status: "failed",
          }),
        ),
      }).generate(exactGenerationInput(strategyGenerationOpenAIJsonSchema));
      expect(result).toMatchObject({
        errorCode,
        inputTokenCount: 31,
        outcome: "failed",
        outputTokenCount: 47,
        usageMeasurementStatus: "reported",
      });
      expect(JSON.stringify(result)).not.toContain("synthetic private detail");
    },
  );

  it("maps provider refusal without retaining refusal text", async () => {
    const result = await createOpenAIStrategyGeneratorFromSender({
      create: vi.fn().mockResolvedValue(providerRefusal()),
    }).generate(exactGenerationInput(strategyGenerationOpenAIJsonSchema));
    expect(result).toMatchObject({
      errorCode: "provider_refused",
      outcome: "failed",
      usageMeasurementStatus: "reported",
    });
    expect(JSON.stringify(result)).not.toContain("private refusal");
  });

  it.each([
    [
      { incomplete_details: { reason: "max_output_tokens" } },
      "provider_incomplete",
    ],
    [{ status: "incomplete" }, "provider_incomplete"],
    [{ status: "cancelled" }, "provider_unknown_failure"],
    [{ output_text: "{" }, "strategy_output_invalid"],
    [{ output: [] }, "strategy_output_invalid"],
    [
      {
        output: [
          {
            id: "unexpected_tool",
            status: "completed",
            type: "web_search_call",
          },
        ],
      },
      "strategy_output_invalid",
    ],
  ] as const)(
    "fails closed for an adversarial response %#",
    async (change, errorCode) => {
      const result = await createOpenAIStrategyGeneratorFromSender({
        create: vi
          .fn()
          .mockResolvedValue(
            openAIResponse(structuralReadiness.generation, change),
          ),
      }).generate(exactGenerationInput(strategyGenerationOpenAIJsonSchema));
      expect(result).toMatchObject({ errorCode, outcome: "failed" });
    },
  );

  it("records missing or invalid usage as unknown rather than reported zero", async () => {
    const input = exactGenerationInput(strategyGenerationOpenAIJsonSchema);
    for (const usage of [
      undefined,
      { input_tokens: 1 },
      { input_tokens: -1, output_tokens: 2 },
    ]) {
      const result = await createOpenAIStrategyGeneratorFromSender({
        create: vi
          .fn()
          .mockResolvedValue(
            openAIResponse(structuralReadiness.generation, { usage }),
          ),
      }).generate(input);
      expect(result).toMatchObject({
        inputTokenCount: 0,
        outputTokenCount: 0,
        usageMeasurementStatus: "unknown",
      });
    }
  });
});
