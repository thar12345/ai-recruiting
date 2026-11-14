import {
  priceModelUsage,
  type AiRunCost,
  type ModelUsage,
} from "@provena/domain";

/**
 * Where a model call's cost is decided. Adapters report the usage the provider
 * returned and never a price; the command that settles the run prices it here,
 * at the time of settlement, from the dated table in `@provena/domain`.
 */
export type AiRunClock = Readonly<{ now: () => Date }>;

export const systemAiRunClock: AiRunClock = Object.freeze({
  now: () => new Date(),
});

/** The cost of one OpenAI call. A run that has no reported usage, or ran on a
 * model with no price in force, is never given an amount. */
export function priceOpenAiRun(
  model: string,
  usage: ModelUsage | null,
  clock: AiRunClock,
): AiRunCost {
  return priceModelUsage("openai", model, usage, clock.now());
}
