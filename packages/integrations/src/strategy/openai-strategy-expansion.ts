import "server-only";

import type {
  StrategyExpansionAgent,
  StrategyExpansionAgentOutcome,
} from "@provena/application";
import {
  strategyExpansionProviderOutputJsonSchema,
  strategyExpansionProviderOutputSchema,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";
import OpenAI from "openai";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";

export type OpenAIStrategyExpansionResponseSender = Readonly<{
  create: (
    body: ResponseCreateParamsNonStreaming,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 30_000;
    }>,
  ) => Promise<Response>;
}>;

function failed(
  code:
    | ReturnType<typeof classifyOpenAIThrownError>["errorCode"]
    | "refusal"
    | "invalid",
): StrategyExpansionAgentOutcome {
  const errorCode =
    code === "provider_credits_exhausted"
      ? "out_of_credit"
      : code === "provider_timeout"
        ? "timeout"
        : code === "refusal"
          ? "provider_refusal"
          : code === "invalid"
            ? "invalid_output"
            : "unknown_provider_failure";
  return Object.freeze({ errorCode, status: "failed" as const });
}

function responseDisposition(response: Response) {
  if (response.error !== null && response.error !== undefined)
    return failed(classifyOpenAIResponseError(response.error).errorCode);
  if (response.status === "incomplete") return failed("provider_timeout");
  if (response.status !== "completed")
    return failed("provider_unknown_failure");
  for (const item of response.output ?? []) {
    if (item.type !== "message") continue;
    for (const content of item.content ?? []) {
      if (content.type === "refusal") return failed("refusal");
    }
  }
  return null;
}

/** Responses API adapter: strict JSON, no tools, no SDK retry, no storage. */
export function createOpenAIStrategyExpansionAgentFromSender(
  sender: OpenAIStrategyExpansionResponseSender,
): StrategyExpansionAgent {
  return Object.freeze({
    async generate(
      input: Parameters<StrategyExpansionAgent["generate"]>[0],
      metadata: Parameters<StrategyExpansionAgent["generate"]>[1],
    ) {
      let response: Response;
      try {
        response = await sender.create(
          {
            background: false,
            input: canonicalStrategyJson(input),
            instructions: metadata.promptTemplate,
            max_output_tokens: metadata.maximumOutputTokens,
            model: metadata.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: "strategy_expansion_v1",
                schema: strategyExpansionProviderOutputJsonSchema,
                strict: true,
                type: "json_schema",
              },
            },
            tool_choice: "none",
            tools: [],
            truncation: "disabled",
          },
          {
            maxRetries: 0,
            signal: AbortSignal.timeout(30_000),
            timeout: 30_000,
          },
        );
      } catch (error) {
        return failed(classifyOpenAIThrownError(error).errorCode);
      }
      const failure = responseDisposition(response);
      if (failure !== null) return failure;
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failed("invalid");
      }
      const parsed = strategyExpansionProviderOutputSchema.safeParse(output);
      if (!parsed.success) return failed("invalid");
      const inputTokens = response.usage?.input_tokens;
      const outputTokens = response.usage?.output_tokens;
      if (
        !Number.isSafeInteger(inputTokens) ||
        (inputTokens ?? -1) < 0 ||
        !Number.isSafeInteger(outputTokens) ||
        (outputTokens ?? -1) < 0
      )
        return failed("invalid");
      return Object.freeze({
        output: parsed.data,
        status: "succeeded" as const,
        usage: Object.freeze({
          // A dedicated immutable rate card is activated with A5-15. Until
          // then this gate is off and no production invocation reaches here.
          estimatedCostMilliUsd: 0,
          inputTokens: inputTokens ?? 0,
          outputTokens: outputTokens ?? 0,
        }),
      });
    },
  });
}

export function createOpenAIStrategyExpansionAgent(
  apiKey: string,
): StrategyExpansionAgent {
  const client = new OpenAI({ apiKey, maxRetries: 0, timeout: 30_000 });
  return createOpenAIStrategyExpansionAgentFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}
