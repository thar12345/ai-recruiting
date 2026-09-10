import { canonicalStrategyJson } from "@provena/domain";

/** Versioned standard text rates, verified against OpenAI on 2026-09-10. */
export const sourcingStrategyAiPolicyV1 = Object.freeze({
  inputMaximumUtf8Bytes: 128_000,
  inputTokenMaximum: 128_000,
  outputTokenMaximum: 4_000,
  schemaVersion: 1,
  wireOverheadUtf8Bytes: 4_096,
});

export type SourcingStrategyAiUsage = Readonly<{
  estimatedCostMilliUsd: number;
  inputTokens: number;
  outputTokens: number;
}>;

export function sourcingStrategyAiUsage(
  model: string,
  inputTokens: unknown,
  outputTokens: unknown,
): SourcingStrategyAiUsage | null {
  if (
    typeof inputTokens !== "number" ||
    !Number.isSafeInteger(inputTokens) ||
    inputTokens < 0 ||
    typeof outputTokens !== "number" ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0
  )
    return null;
  const quarterMicroUsd =
    model === "gpt-5-mini"
      ? inputTokens + outputTokens * 8
      : model === "gpt-5.6-terra"
        ? inputTokens * 8 + outputTokens * 48
        : null;
  if (quarterMicroUsd === null || !Number.isSafeInteger(quarterMicroUsd))
    return null;
  return Object.freeze({
    estimatedCostMilliUsd: Math.ceil(quarterMicroUsd / 4_000),
    inputTokens,
    outputTokens,
  });
}

export function sourcingStrategyAiRequestIsBounded(
  input: unknown,
  outputSchema: unknown,
  metadata: Readonly<{
    model: string;
    promptTemplate: string;
    maximumOutputTokens: number;
  }>,
): boolean {
  return (
    (metadata.model === "gpt-5-mini" || metadata.model === "gpt-5.6-terra") &&
    metadata.maximumOutputTokens ===
      sourcingStrategyAiPolicyV1.outputTokenMaximum &&
    metadata.promptTemplate.length > 0 &&
    metadata.promptTemplate ===
      metadata.promptTemplate.trim().normalize("NFC") &&
    new TextEncoder().encode(
      metadata.promptTemplate +
        canonicalStrategyJson(input) +
        canonicalStrategyJson(outputSchema),
    ).length +
      sourcingStrategyAiPolicyV1.wireOverheadUtf8Bytes <=
      sourcingStrategyAiPolicyV1.inputMaximumUtf8Bytes
  );
}
