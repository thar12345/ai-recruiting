import "server-only";

import {
  unavailableStrategyFeedbackReviewAgent,
  type StrategyFeedbackReviewAgent,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createOpenAIStrategyFeedbackReviewAgent } from "@provena/integrations/strategy/openai-feedback-review";

type StrategyFeedbackReviewAiConfig = Pick<
  WorkflowsConfig,
  "a5StrategyFeedbackReviewAiEnabled" | "openAiApiKey"
>;

/** The exact capability flag and shared workflows key are both required. */
export function createStrategyFeedbackReviewAiPort(
  config: StrategyFeedbackReviewAiConfig,
): StrategyFeedbackReviewAgent {
  return config.a5StrategyFeedbackReviewAiEnabled &&
    config.openAiApiKey !== undefined
    ? createOpenAIStrategyFeedbackReviewAgent(config.openAiApiKey)
    : unavailableStrategyFeedbackReviewAgent;
}
