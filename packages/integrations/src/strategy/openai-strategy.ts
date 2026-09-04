import "server-only";

import type {
  ExactStrategyGenerationInput,
  StrategyGenerator,
} from "@provena/application";

import {
  createOpenAIStrategyResponseSender,
  invokeOpenAIStrategyResponse,
  openAIJsonSchemasEqual,
  strategyProviderFailure,
  type OpenAIStrategyResponseSender,
} from "./openai-strategy-shared.ts";
import { strategyGenerationOpenAIJsonSchema } from "./openai-strategy-schemas.ts";

export { strategyGenerationOpenAIJsonSchema };

export const strategyGenerationOpenAIMaxOutputTokens = 65_536 as const;

function promptFreeGenerationInput(
  input: ExactStrategyGenerationInput,
): string | null {
  try {
    return JSON.stringify({
      asOfDate: input.asOfDate,
      company: input.company,
      companyBrain: input.companyBrain,
      role: input.role,
      roleBrain: input.roleBrain,
      schemaVersion: input.schemaVersion,
      strategy: input.strategy,
    });
  } catch {
    return null;
  }
}

function reviewedOutputSchema(
  input: ExactStrategyGenerationInput,
): Record<string, unknown> | null {
  if (
    input.prompt.model.trim() === input.prompt.model &&
    input.prompt.model.length > 0 &&
    input.prompt.template.trim() === input.prompt.template &&
    input.prompt.template.length > 0 &&
    openAIJsonSchemasEqual(
      input.prompt.outputSchema,
      strategyGenerationOpenAIJsonSchema,
    )
  ) {
    return strategyGenerationOpenAIJsonSchema;
  }
  return null;
}

/** Build the Strategy generator around an injected Responses sender. */
export function createOpenAIStrategyGeneratorFromSender(
  sender: OpenAIStrategyResponseSender,
): StrategyGenerator {
  return Object.freeze({
    async generate(input: ExactStrategyGenerationInput) {
      const outputSchema = reviewedOutputSchema(input);
      if (outputSchema === null) {
        return strategyProviderFailure("provider_not_configured");
      }
      const providerInput = promptFreeGenerationInput(input);
      if (providerInput === null) {
        return strategyProviderFailure("strategy_output_invalid");
      }
      return invokeOpenAIStrategyResponse(sender, {
        input: providerInput,
        instructions: input.prompt.template,
        maxOutputTokens: strategyGenerationOpenAIMaxOutputTokens,
        model: input.prompt.model,
        outputSchema,
        schemaName: `strategy_generation_v${input.prompt.schemaVersion}`,
      });
    },
  });
}

/** Build the production OpenAI Strategy generator. */
export function createOpenAIStrategyGenerator(
  apiKey: string,
): StrategyGenerator {
  return createOpenAIStrategyGeneratorFromSender(
    createOpenAIStrategyResponseSender(apiKey),
  );
}
