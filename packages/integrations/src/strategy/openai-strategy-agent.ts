import "server-only";

import {
  strategyAgentBusinessDataEnvelope,
  type ExactStrategyAgentInput,
  type StrategyAgent,
} from "@provena/application";

import {
  createOpenAIStrategyResponseSender,
  invokeOpenAIStrategyResponse,
  openAIJsonSchemasEqual,
  strategyProviderFailure,
  type OpenAIStrategyResponseSender,
} from "./openai-strategy-shared.ts";
import { strategyAgentOpenAIJsonSchema } from "./openai-strategy-schemas.ts";

export { strategyAgentOpenAIJsonSchema };

export const strategyAgentOpenAIMaxOutputTokens = 32_768 as const;

function promptFreeAgentInput(input: ExactStrategyAgentInput): string | null {
  try {
    return JSON.stringify(strategyAgentBusinessDataEnvelope(input));
  } catch {
    return null;
  }
}

function reviewedOutputSchema(
  input: ExactStrategyAgentInput,
): Record<string, unknown> | null {
  if (
    input.prompt.model.trim() === input.prompt.model &&
    input.prompt.model.length > 0 &&
    input.prompt.template.trim() === input.prompt.template &&
    input.prompt.template.length > 0 &&
    openAIJsonSchemasEqual(
      input.prompt.outputSchema,
      strategyAgentOpenAIJsonSchema,
    )
  ) {
    return strategyAgentOpenAIJsonSchema;
  }
  return null;
}

/** Build the Strategy agent around an injected Responses sender. */
export function createOpenAIStrategyAgentFromSender(
  sender: OpenAIStrategyResponseSender,
): StrategyAgent {
  return Object.freeze({
    async respond(input: ExactStrategyAgentInput) {
      const outputSchema = reviewedOutputSchema(input);
      if (outputSchema === null) {
        return strategyProviderFailure("provider_not_configured");
      }
      const providerInput = promptFreeAgentInput(input);
      if (providerInput === null) {
        return strategyProviderFailure("strategy_output_invalid");
      }
      const response = await invokeOpenAIStrategyResponse(sender, {
        input: providerInput,
        instructions: input.prompt.template,
        maxOutputTokens: strategyAgentOpenAIMaxOutputTokens,
        model: input.prompt.model,
        outputSchema,
        schemaName: `strategy_agent_response_v${input.prompt.schemaVersion}`,
      });
      if (response.outcome === "failed") return response;
      if (
        typeof response.output !== "object" ||
        response.output === null ||
        Array.isArray(response.output) ||
        Object.keys(response.output).length !== 1 ||
        !("result" in response.output)
      ) {
        return strategyProviderFailure("strategy_output_invalid", response);
      }
      return Object.freeze({
        inputTokenCount: response.inputTokenCount,
        outcome: "succeeded" as const,
        output: response.output.result,
        outputTokenCount: response.outputTokenCount,
        providerResponseId: response.providerResponseId,
        usageMeasurementStatus: response.usageMeasurementStatus,
      });
    },
  });
}

/** Build the production OpenAI Strategy agent. */
export function createOpenAIStrategyAgent(apiKey: string): StrategyAgent {
  return createOpenAIStrategyAgentFromSender(
    createOpenAIStrategyResponseSender(apiKey),
  );
}
