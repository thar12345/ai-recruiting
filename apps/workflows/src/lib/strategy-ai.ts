import type { WorkflowsConfig } from "@provena/config/workflows";
import { createOpenAIStrategyGenerator } from "@provena/integrations/strategy/openai";
import { createOpenAIStrategyAgent } from "@provena/integrations/strategy/openai-agent";
import {
  unavailableStrategyAgent,
  unavailableStrategyGenerator,
} from "@provena/integrations/strategy";

type StrategyAiConfig = Pick<
  WorkflowsConfig,
  "a4StrategyAgentAiEnabled" | "a4StrategyGenerationAiEnabled" | "openAiApiKey"
>;

export function createStrategyAiPorts(config: StrategyAiConfig) {
  const generator =
    config.a4StrategyGenerationAiEnabled && config.openAiApiKey !== undefined
      ? createOpenAIStrategyGenerator(config.openAiApiKey)
      : unavailableStrategyGenerator;
  const agent =
    config.a4StrategyAgentAiEnabled && config.openAiApiKey !== undefined
      ? createOpenAIStrategyAgent(config.openAiApiKey)
      : unavailableStrategyAgent;

  return Object.freeze({ agent, generator });
}
