import "server-only";

import {
  unavailableCandidateScorer,
  type CandidateScorer,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createOpenAICandidateScorer } from "@provena/integrations/sourcing/openai";

type SourcingAiConfig = Pick<
  WorkflowsConfig,
  "a5CandidateScoringAiEnabled" | "openAiApiKey"
>;

/** The A5 scorer is unavailable unless both the exact gate and shared key exist. */
export function createSourcingAiPorts(
  config: SourcingAiConfig,
): Readonly<{ scorer: CandidateScorer }> {
  const scorer =
    config.a5CandidateScoringAiEnabled && config.openAiApiKey !== undefined
      ? createOpenAICandidateScorer(config.openAiApiKey)
      : unavailableCandidateScorer;
  return Object.freeze({ scorer });
}
