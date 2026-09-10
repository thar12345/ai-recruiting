import "server-only";

import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  strategyAgentBusinessDataEnvelope,
  type ExactStrategyAgentInput,
  type StrategyAgent,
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
  strategyAgentOpenAIJsonSchema,
  strategyAgentOpenAIJsonSchemaV1,
  strategyAgentOpenAIJsonSchemaV2,
} from "./openai-strategy-schemas.ts";

export {
  strategyAgentOpenAIJsonSchema,
  strategyAgentOpenAIJsonSchemaV1,
  strategyAgentOpenAIJsonSchemaV2,
};

export const strategyAgentOpenAIMaxOutputTokens = 32_768 as const;

async function promptFreeAgentInput(
  input: ExactStrategyAgentInput,
  outputSchema: Record<string, unknown>,
): Promise<string | null> {
  const capabilityContext =
    outputSchema === strategyAgentOpenAIJsonSchemaV2
      ? parseStrategyCrustCapabilityContextV1(input.capabilityContext)
      : null;
  if (
    outputSchema === strategyAgentOpenAIJsonSchemaV2 &&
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
      [strategyAgentOpenAIJsonSchemaV2, strategyAgentOpenAIJsonSchemaV1].find(
        (schema) => openAIJsonSchemasEqual(input.prompt.outputSchema, schema),
      ) ?? null
    );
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
      if (
        (outputSchema === strategyAgentOpenAIJsonSchemaV2) !==
        (input.strategy.mappingContractId ===
          strategyCrustdataMappingContractIdV2)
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
          outputSchema === strategyAgentOpenAIJsonSchemaV2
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
