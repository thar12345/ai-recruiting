import "server-only";

import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  strategyAgentBusinessDataEnvelope,
  type ExactStrategyAgentInput,
  type StrategyAgent,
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
  strategyAgentOpenAIJsonSchema,
  strategyAgentOpenAIJsonSchemaV1,
  strategyAgentOpenAIJsonSchemaV2,
  strategyAgentOpenAIJsonSchemaV3,
  strategyAgentOpenAIJsonSchemaV3CohortRoutes,
  strategyAgentOpenAIJsonSchemaV3RankedRoutes,
  strategyAgentOpenAIJsonSchemaV3Routes,
  withoutNullStrategyRoutesAt,
} from "./openai-strategy-schemas.ts";

export {
  strategyAgentOpenAIJsonSchema,
  strategyAgentOpenAIJsonSchemaV1,
  strategyAgentOpenAIJsonSchemaV2,
  strategyAgentOpenAIJsonSchemaV3,
  strategyAgentOpenAIJsonSchemaV3CohortRoutes,
  strategyAgentOpenAIJsonSchemaV3RankedRoutes,
  strategyAgentOpenAIJsonSchemaV3Routes,
};

export const strategyAgentOpenAIMaxOutputTokens = 32_768 as const;

/** Route-aware schemas answer `routes: null` for one implicit route. */
function routeAware(outputSchema: Record<string, unknown>) {
  return (
    outputSchema === strategyAgentOpenAIJsonSchemaV3Routes ||
    outputSchema === strategyAgentOpenAIJsonSchemaV3RankedRoutes ||
    outputSchema === strategyAgentOpenAIJsonSchemaV3CohortRoutes
  );
}

/** The capability context belongs to every executable-Filters prompt. */
function requiresCapabilityContext(outputSchema: Record<string, unknown>) {
  return (
    outputSchema === strategyAgentOpenAIJsonSchemaV2 ||
    outputSchema === strategyAgentOpenAIJsonSchemaV3 ||
    routeAware(outputSchema)
  );
}

async function promptFreeAgentInput(
  input: ExactStrategyAgentInput,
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
      ...strategyAgentBusinessDataEnvelope(input),
      ...(capabilityContext === null
        ? {}
        : {
            capabilityContext,
            capabilityContextChecksum: input.capabilityContextChecksum,
          }),
    });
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
    input.prompt.template.length > 0
  )
    return (
      [
        strategyAgentOpenAIJsonSchemaV3CohortRoutes,
        strategyAgentOpenAIJsonSchemaV3RankedRoutes,
        strategyAgentOpenAIJsonSchemaV3Routes,
        strategyAgentOpenAIJsonSchemaV3,
        strategyAgentOpenAIJsonSchemaV2,
        strategyAgentOpenAIJsonSchemaV1,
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
    outputSchema === strategyAgentOpenAIJsonSchemaV3 ||
    routeAware(outputSchema)
  )
    return mappingContractId === strategyCrustdataMappingContractIdV3;
  if (outputSchema === strategyAgentOpenAIJsonSchemaV2)
    return mappingContractId === strategyCrustdataMappingContractIdV2;
  return (
    mappingContractId !== strategyCrustdataMappingContractIdV2 &&
    mappingContractId !== strategyCrustdataMappingContractIdV3
  );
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
      if (
        !schemaMatchesMapping(outputSchema, input.strategy.mappingContractId)
      ) {
        return strategyProviderFailure("strategy_output_invalid");
      }
      const providerInput = await promptFreeAgentInput(input, outputSchema);
      if (providerInput === null) {
        return strategyProviderFailure("strategy_output_invalid");
      }
      const response = await invokeOpenAIStrategyResponse(sender, {
        input: providerInput,
        instructions: input.prompt.template,
        maxOutputTokens: strategyAgentOpenAIMaxOutputTokens,
        model: input.prompt.model,
        outputSchema,
        timeoutMilliseconds: 30_000,
        schemaName:
          outputSchema === strategyAgentOpenAIJsonSchemaV3CohortRoutes
            ? "strategy_agent_response_filters_v3_cohort_routes"
            : outputSchema === strategyAgentOpenAIJsonSchemaV3RankedRoutes
              ? "strategy_agent_response_filters_v3_ranked_routes"
              : outputSchema === strategyAgentOpenAIJsonSchemaV3Routes
                ? "strategy_agent_response_filters_v3_routes"
                : outputSchema === strategyAgentOpenAIJsonSchemaV3
                  ? "strategy_agent_response_filters_v3"
                  : outputSchema === strategyAgentOpenAIJsonSchemaV2
                    ? "strategy_agent_response_filters_v2"
                    : `strategy_agent_response_v${input.prompt.schemaVersion}`,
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
        output: routeAware(outputSchema)
          ? withoutNullStrategyRoutesAt(response.output.result, [
              "proposal",
              "filters",
            ])
          : response.output.result,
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
