import "server-only";

import {
  unavailableStrategyExpansionAgent,
  type StrategyExpansionAgent,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createOpenAIStrategyExpansionAgent } from "@provena/integrations/strategy/openai-expansion";

type StrategyExpansionAiConfig = Pick<
  WorkflowsConfig,
  "a5StrategyExpansionAiEnabled" | "openAiApiKey"
>;

/** Exact capability gate and shared key are both required. */
export function createStrategyExpansionAiPort(
  config: StrategyExpansionAiConfig,
): StrategyExpansionAgent {
  return config.a5StrategyExpansionAiEnabled &&
    config.openAiApiKey !== undefined
    ? createOpenAIStrategyExpansionAgent(config.openAiApiKey)
    : unavailableStrategyExpansionAgent;
}
