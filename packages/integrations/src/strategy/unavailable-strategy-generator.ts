import "server-only";

import type {
  StrategyAgent,
  StrategyAgentInvocationMetadata,
  StrategyGenerationInvocationMetadata,
  StrategyGenerator,
} from "@provena/application";

const unknownUsage = Object.freeze({
  inputTokenCount: 0,
  outputTokenCount: 0,
  providerResponseId: null,
  usageMeasurementStatus: "unknown",
} as const satisfies StrategyGenerationInvocationMetadata);

/** Production-safe default. It performs no provider call and never fabricates content. */
export const unavailableStrategyGenerator: StrategyGenerator = Object.freeze({
  generate: async () =>
    Object.freeze({
      ...unknownUsage,
      errorCode: "provider_not_configured" as const,
      outcome: "failed" as const,
    }),
});

const unknownAgentUsage =
  unknownUsage satisfies StrategyAgentInvocationMetadata;

/** Production-safe default for chat. It performs no provider call. */
export const unavailableStrategyAgent: StrategyAgent = Object.freeze({
  respond: async () =>
    Object.freeze({
      ...unknownAgentUsage,
      errorCode: "provider_not_configured" as const,
      outcome: "failed" as const,
    }),
});
