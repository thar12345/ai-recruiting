import type { ModelUsage } from "@provena/domain";

/** Synthetic provider usage for a fake adapter: no cached or reasoning tokens. */
export function syntheticModelUsage(
  inputTokens: number,
  outputTokens: number,
  webSearchCalls = 0,
): ModelUsage {
  return Object.freeze({
    cachedInputTokens: 0,
    inputTokens,
    outputTokens,
    reasoningTokens: 0,
    webSearchCalls,
  });
}
