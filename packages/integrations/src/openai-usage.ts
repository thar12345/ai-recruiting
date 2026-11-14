import { isModelUsage, type ModelUsage } from "@provena/domain";

/**
 * Adapters report what a Responses API call used and never what it cost: the
 * application prices usage from the dated table in `@provena/domain`.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An absent detail counts as 0; a present one that is not a count is kept as
 * NaN so the whole reading is refused rather than guessed. */
function optionalCount(details: unknown, key: string): number {
  if (!isRecord(details) || details[key] === undefined || details[key] === null)
    return 0;
  const value = details[key];
  return typeof value === "number" ? value : Number.NaN;
}

/**
 * The usage of one Responses API response, or null when the response reports
 * none or reports figures that are not safe non-negative integers. Every
 * `web_search_call` item is counted as a billed call, completed or not, so a
 * search the provider did not finish can only overstate spend.
 */
export function readResponsesUsage(
  response: Readonly<{ output?: unknown; usage?: unknown }>,
): ModelUsage | null {
  const { usage } = response;
  if (!isRecord(usage)) return null;
  const reading = {
    cachedInputTokens: optionalCount(
      usage["input_tokens_details"],
      "cached_tokens",
    ),
    inputTokens:
      typeof usage["input_tokens"] === "number"
        ? usage["input_tokens"]
        : Number.NaN,
    outputTokens:
      typeof usage["output_tokens"] === "number"
        ? usage["output_tokens"]
        : Number.NaN,
    reasoningTokens: optionalCount(
      usage["output_tokens_details"],
      "reasoning_tokens",
    ),
    webSearchCalls: Array.isArray(response.output)
      ? response.output.filter(
          (item) => isRecord(item) && item["type"] === "web_search_call",
        ).length
      : 0,
  };
  return isModelUsage(reading) ? Object.freeze(reading) : null;
}

/**
 * The usage of several calls that make up one run, or null when any call
 * reported none: a total with a missing part is not a measurement.
 */
export function sumModelUsage(
  parts: readonly (ModelUsage | null)[],
): ModelUsage | null {
  let total: ModelUsage = {
    cachedInputTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    webSearchCalls: 0,
  };
  for (const part of parts) {
    if (part === null) return null;
    total = {
      cachedInputTokens: total.cachedInputTokens + part.cachedInputTokens,
      inputTokens: total.inputTokens + part.inputTokens,
      outputTokens: total.outputTokens + part.outputTokens,
      reasoningTokens: total.reasoningTokens + part.reasoningTokens,
      webSearchCalls: total.webSearchCalls + part.webSearchCalls,
    };
  }
  return isModelUsage(total) ? Object.freeze(total) : null;
}
