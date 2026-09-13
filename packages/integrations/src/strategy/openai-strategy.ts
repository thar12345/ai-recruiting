import "server-only";

import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  type ExactStrategyGenerationInput,
  type StrategyGenerator,
} from "@provena/application";
import {
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
} from "@provena/contracts";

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
  strategyGenerationOpenAIJsonSchemaV3,
  strategyGenerationOpenAIJsonSchemaV3CohortRoutes,
  strategyGenerationOpenAIJsonSchemaV3RankedRoutes,
  strategyGenerationOpenAIJsonSchemaV3Routes,
  withoutNullStrategyRoutesAt,
} from "./openai-strategy-schemas.ts";

export {
  strategyGenerationOpenAIJsonSchema,
  strategyGenerationOpenAIJsonSchemaV1,
  strategyGenerationOpenAIJsonSchemaV2,
  strategyGenerationOpenAIJsonSchemaV3,
  strategyGenerationOpenAIJsonSchemaV3CohortRoutes,
  strategyGenerationOpenAIJsonSchemaV3RankedRoutes,
  strategyGenerationOpenAIJsonSchemaV3Routes,
};

export const strategyGenerationOpenAIMaxOutputTokens = 65_536 as const;

/** Route-aware schemas answer `routes: null` for one implicit route. */
function routeAware(outputSchema: Record<string, unknown>) {
  return (
    outputSchema === strategyGenerationOpenAIJsonSchemaV3Routes ||
    outputSchema === strategyGenerationOpenAIJsonSchemaV3RankedRoutes ||
    outputSchema === strategyGenerationOpenAIJsonSchemaV3CohortRoutes
  );
}

/** The capability context belongs to every executable-Filters prompt. */
function requiresCapabilityContext(outputSchema: Record<string, unknown>) {
  return (
    outputSchema === strategyGenerationOpenAIJsonSchemaV2 ||
    outputSchema === strategyGenerationOpenAIJsonSchemaV3 ||
    routeAware(outputSchema)
  );
}

async function promptFreeGenerationInput(
  input: ExactStrategyGenerationInput,
  outputSchema: Record<string, unknown>,
): Promise<string | null> {
  const capabilityContext = requiresCapabilityContext(outputSchema)
    ? parseStrategyCrustCapabilityContextV1(input.capabilityContext)
    : null;
  if (
    requiresCapabilityContext(outputSchema) &&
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
      ...(input.poolEvidence === undefined
        ? {}
        : { poolEvidence: input.poolEvidence }),
      ...(input.previousRefusal === undefined
        ? {}
        : { previousRefusal: input.previousRefusal }),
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
        strategyGenerationOpenAIJsonSchemaV3CohortRoutes,
        strategyGenerationOpenAIJsonSchemaV3RankedRoutes,
        strategyGenerationOpenAIJsonSchemaV3Routes,
        strategyGenerationOpenAIJsonSchemaV3,
        strategyGenerationOpenAIJsonSchemaV2,
        strategyGenerationOpenAIJsonSchemaV1,
      ].find((schema) =>
        openAIJsonSchemasEqual(input.prompt.outputSchema, schema),
      ) ?? null
    );
  return null;
}

/** Each reviewed schema targets exactly one mapping contract. */
function schemaMatchesMapping(
  outputSchema: Record<string, unknown>,
  mappingContractId: string,
): boolean {
  if (
    outputSchema === strategyGenerationOpenAIJsonSchemaV3 ||
    routeAware(outputSchema)
  )
    return mappingContractId === strategyCrustdataMappingContractIdV3;
  if (outputSchema === strategyGenerationOpenAIJsonSchemaV2)
    return mappingContractId === strategyCrustdataMappingContractIdV2;
  return (
    mappingContractId !== strategyCrustdataMappingContractIdV2 &&
    mappingContractId !== strategyCrustdataMappingContractIdV3
  );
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
        !schemaMatchesMapping(outputSchema, input.strategy.mappingContractId)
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
      const response = await invokeOpenAIStrategyResponse(sender, {
        input: providerInput,
        instructions: input.prompt.template,
        maxOutputTokens: strategyGenerationOpenAIMaxOutputTokens,
        model: input.prompt.model,
        outputSchema,
        // Leave thirty seconds of the two-minute claim for validation and settlement.
        timeoutMilliseconds: 90_000,
        schemaName:
          outputSchema === strategyGenerationOpenAIJsonSchemaV3CohortRoutes
            ? "strategy_generation_filters_v3_cohort_routes"
            : outputSchema === strategyGenerationOpenAIJsonSchemaV3RankedRoutes
              ? "strategy_generation_filters_v3_ranked_routes"
              : outputSchema === strategyGenerationOpenAIJsonSchemaV3Routes
                ? "strategy_generation_filters_v3_routes"
                : outputSchema === strategyGenerationOpenAIJsonSchemaV3
                  ? "strategy_generation_filters_v3"
                  : outputSchema === strategyGenerationOpenAIJsonSchemaV2
                    ? "strategy_generation_filters_v2"
                    : `strategy_generation_v${input.prompt.schemaVersion}`,
      });
      return response.outcome === "succeeded" && routeAware(outputSchema)
        ? Object.freeze({
            ...response,
            output: withoutNullStrategyRoutesAt(response.output, [
              "content",
              "filters",
            ]),
          })
        : response;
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
