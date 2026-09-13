import {
  reviewedStrategyAfterStateSchema,
  strategyFeedbackReviewOpenAIJsonSchema,
  strategyFeedbackReviewOpenAIJsonSchemaV3,
  strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes,
  strategyFeedbackReviewOpenAIJsonSchemaV3CompactCohortRoutes,
  strategyFeedbackReviewOpenAIJsonSchemaV3Routes,
  withoutNullStrategyRoutesAt,
  withUnchangedStrategyBlocks,
} from "./openai-strategy-schemas.ts";
import "server-only";

import {
  sourcingStrategyAiRequestIsBounded,
  sourcingStrategyAiUsage,
  type SourcingStrategyAiUsage,
} from "@provena/application";

import type {
  StrategyFeedbackReviewAgent,
  StrategyFeedbackReviewAgentOutcome,
} from "@provena/application";
import { strategyFeedbackReviewProviderOutputSchema } from "@provena/contracts";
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

export {
  strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes,
  strategyFeedbackReviewOpenAIJsonSchemaV3CompactCohortRoutes,
};

export type OpenAIStrategyFeedbackReviewResponseSender = Readonly<{
  create: (
    body: ResponseCreateParamsNonStreaming,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: number;
    }>,
  ) => Promise<Response>;
}>;

function failed(
  code:
    | ReturnType<typeof classifyOpenAIThrownError>["errorCode"]
    | "refusal"
    | "invalid",
  usage: SourcingStrategyAiUsage | null = null,
): StrategyFeedbackReviewAgentOutcome {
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

/** Strict Responses call: no tools, no storage, no SDK retries. */
export function createOpenAIStrategyFeedbackReviewAgentFromSender(
  sender: OpenAIStrategyFeedbackReviewResponseSender,
): StrategyFeedbackReviewAgent {
  return Object.freeze({
    async generate(
      input: Parameters<StrategyFeedbackReviewAgent["generate"]>[0],
      metadata: Parameters<StrategyFeedbackReviewAgent["generate"]>[1],
    ) {
      // The proposed after-state keeps the base's Filters contract, and the
      // wire schema is exactly the one the claimed prompt row pinned.
      const outputSchema = await reviewedStrategyAfterStateSchema(
        input.baseContent.filters.schemaVersion,
        metadata.promptSchemaHash,
        {
          v2: strategyFeedbackReviewOpenAIJsonSchema,
          v3: strategyFeedbackReviewOpenAIJsonSchemaV3,
          v3CohortRoutes: strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes,
          v3CompactCohortRoutes:
            strategyFeedbackReviewOpenAIJsonSchemaV3CompactCohortRoutes,
          v3Routes: strategyFeedbackReviewOpenAIJsonSchemaV3Routes,
        },
      );
      const usesCompact =
        outputSchema ===
        strategyFeedbackReviewOpenAIJsonSchemaV3CompactCohortRoutes;
      const usesCohortRoutes =
        usesCompact ||
        outputSchema === strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes;
      const usesRoutes =
        usesCohortRoutes ||
        outputSchema === strategyFeedbackReviewOpenAIJsonSchemaV3Routes;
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
                name: usesCompact
                  ? "strategy_feedback_review_filters_v3_compact_cohort_routes"
                  : usesCohortRoutes
                    ? "strategy_feedback_review_filters_v3_cohort_routes"
                    : usesRoutes
                      ? "strategy_feedback_review_filters_v3_routes"
                      : outputSchema ===
                          strategyFeedbackReviewOpenAIJsonSchemaV3
                        ? "strategy_feedback_review_filters_v3"
                        : "strategy_feedback_review_v1",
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
            signal: AbortSignal.timeout(metadata.timeoutMilliseconds),
            timeout: metadata.timeoutMilliseconds,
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
      // A compact answer spells an unchanged block as null; the complete
      // after-state is rebuilt from the exact base before validation.
      const complete = usesCompact
        ? withUnchangedStrategyBlocks(output, input.baseContent)
        : output;
      const parsed = strategyFeedbackReviewProviderOutputSchema.safeParse(
        usesRoutes
          ? withoutNullStrategyRoutesAt(complete, ["afterState", "filters"])
          : complete,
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

export function createOpenAIStrategyFeedbackReviewAgent(
  apiKey: string,
): StrategyFeedbackReviewAgent {
  const client = new OpenAI({ apiKey, maxRetries: 0, timeout: 30_000 });
  return createOpenAIStrategyFeedbackReviewAgentFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}
