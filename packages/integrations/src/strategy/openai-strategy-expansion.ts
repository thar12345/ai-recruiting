import {
  reviewedStrategyAfterStateSchema,
  strategyExpansionOpenAIJsonSchema,
  strategyExpansionOpenAIJsonSchemaV3,
  strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
  strategyExpansionOpenAIJsonSchemaV3Routes,
  withoutNullStrategyRoutesAt,
} from "./openai-strategy-schemas.ts";
import "server-only";

import {
  sourcingStrategyAiRequestIsBounded,
  sourcingStrategyAiUsage,
  type SourcingStrategyAiUsage,
} from "@provena/application";

import type {
  StrategyExpansionAgent,
  StrategyExpansionAgentOutcome,
} from "@provena/application";
import { strategyExpansionProviderOutputSchema } from "@provena/contracts";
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

export { strategyExpansionOpenAIJsonSchemaV3CohortRoutes };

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
  usage: SourcingStrategyAiUsage | null = null,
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
  return Object.freeze({ errorCode, status: "failed" as const, usage });
}

function responseDisposition(
  response: Response,
  usage: SourcingStrategyAiUsage | null,
) {
  if (response.error !== null && response.error !== undefined)
    return failed(classifyOpenAIResponseError(response.error).errorCode, usage);
  if (response.status === "incomplete")
    return failed("provider_timeout", usage);
  if (response.status !== "completed")
    return failed("provider_unknown_failure", usage);
  for (const item of response.output ?? []) {
    if (item.type !== "message") continue;
    for (const content of item.content ?? []) {
      if (content.type === "refusal") return failed("refusal", usage);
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
      // The proposed after-state keeps the base's Filters contract, and the
      // wire schema is exactly the one the claimed prompt row pinned.
      const outputSchema = await reviewedStrategyAfterStateSchema(
        input.baseContent.filters.schemaVersion,
        metadata.promptSchemaHash,
        {
          v2: strategyExpansionOpenAIJsonSchema,
          v3: strategyExpansionOpenAIJsonSchemaV3,
          v3CohortRoutes: strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
          v3Routes: strategyExpansionOpenAIJsonSchemaV3Routes,
        },
      );
      const usesCohortRoutes =
        outputSchema === strategyExpansionOpenAIJsonSchemaV3CohortRoutes;
      const usesRoutes =
        usesCohortRoutes ||
        outputSchema === strategyExpansionOpenAIJsonSchemaV3Routes;
      if (
        outputSchema === null ||
        !sourcingStrategyAiRequestIsBounded(input, outputSchema, metadata)
      )
        return Object.freeze({
          errorCode: "configuration_unavailable" as const,
          status: "failed" as const,
          usage: null,
        });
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
                name: usesCohortRoutes
                  ? "strategy_expansion_filters_v3_cohort_routes"
                  : usesRoutes
                    ? "strategy_expansion_filters_v3_routes"
                    : outputSchema === strategyExpansionOpenAIJsonSchemaV3
                      ? "strategy_expansion_filters_v3"
                      : "strategy_expansion_v1",
                schema: outputSchema,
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
      const usage = sourcingStrategyAiUsage(
        metadata.model,
        response.usage?.input_tokens,
        response.usage?.output_tokens,
      );
      const failure = responseDisposition(response, usage);
      if (failure !== null) return failure;
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failed("invalid", usage);
      }
      const parsed = strategyExpansionProviderOutputSchema.safeParse(
        usesRoutes
          ? withoutNullStrategyRoutesAt(output, ["afterState", "filters"])
          : output,
      );
      if (
        !parsed.success ||
        parsed.data.afterState.filters.schemaVersion !==
          input.baseContent.filters.schemaVersion
      )
        return failed("invalid", usage);

      return Object.freeze({
        output: parsed.data,
        status: "succeeded" as const,
        usage,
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
