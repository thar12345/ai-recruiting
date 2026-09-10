import "server-only";

import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  type ExactStrategyGenerationInput,
  type StrategyGenerator,
} from "@provena/application";
import { strategyCrustdataMappingContractIdV2 } from "@provena/contracts";

import {
  createOpenAIStrategyResponseSender,
  invokeOpenAIStrategyResponse,
  openAIJsonSchemasEqual,
  strategyProviderFailure,
  type OpenAIStrategyResponseSender,
} from "./openai-strategy-shared.ts";
import {
  strategyGenerationOpenAIJsonSchema,
  strategyGenerationOpenAIJsonSchemaV1,
  strategyGenerationOpenAIJsonSchemaV2,
} from "./openai-strategy-schemas.ts";

export {
  strategyGenerationOpenAIJsonSchema,
  strategyGenerationOpenAIJsonSchemaV1,
  strategyGenerationOpenAIJsonSchemaV2,
};

export const strategyGenerationOpenAIMaxOutputTokens = 65_536 as const;

async function promptFreeGenerationInput(
  input: ExactStrategyGenerationInput,
  outputSchema: Record<string, unknown>,
): Promise<string | null> {
  const capabilityContext =
    outputSchema === strategyGenerationOpenAIJsonSchemaV2
      ? parseStrategyCrustCapabilityContextV1(input.capabilityContext)
      : null;
  if (
    outputSchema === strategyGenerationOpenAIJsonSchemaV2 &&
    (capabilityContext === null ||
      input.capabilityContextChecksum !==
        (await checksumStrategyCrustCapabilityContextV1(capabilityContext)))
  )
    return null;
  try {
    return JSON.stringify({
      asOfDate: input.asOfDate,
      ...(capabilityContext === null
        ? {}
        : {
            capabilityContext,
            capabilityContextChecksum: input.capabilityContextChecksum,
          }),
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
    input.prompt.template.length > 0
  )
    return (
      [
        strategyGenerationOpenAIJsonSchemaV2,
        strategyGenerationOpenAIJsonSchemaV1,
      ].find((schema) =>
        openAIJsonSchemasEqual(input.prompt.outputSchema, schema),
      ) ?? null
    );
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
      if (
        (outputSchema === strategyGenerationOpenAIJsonSchemaV2) !==
        (input.strategy.mappingContractId ===
          strategyCrustdataMappingContractIdV2)
      ) {
        return strategyProviderFailure("strategy_output_invalid");
      }
      const providerInput = await promptFreeGenerationInput(
        input,
        outputSchema,
      );
      if (providerInput === null) {
        return strategyProviderFailure("strategy_output_invalid");
      }
      return invokeOpenAIStrategyResponse(sender, {
        input: providerInput,
        instructions: input.prompt.template,
        maxOutputTokens: strategyGenerationOpenAIMaxOutputTokens,
        model: input.prompt.model,
        outputSchema,
        // Leave thirty seconds of the two-minute claim for validation and settlement.
        timeoutMilliseconds: 90_000,
        schemaName:
          outputSchema === strategyGenerationOpenAIJsonSchemaV2
            ? "strategy_generation_filters_v2"
            : `strategy_generation_v${input.prompt.schemaVersion}`,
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
