import { canonicalStrategyJson } from "@provena/domain";

/** Versioned standard text rates, verified against OpenAI on 2026-09-10. */
export const sourcingStrategyAiPolicyV1 = Object.freeze({
  inputMaximumUtf8Bytes: 128_000,
  inputTokenMaximum: 128_000,
  outputTokenMaximum: 4_000,
  requestTimeoutMilliseconds: 30_000,
  schemaVersion: 1,
  wireOverheadUtf8Bytes: 4_096,
});

/**
 * The PRO-195 proposal limits pinned by
 * `app.sourcing_strategy_ai_invocation_policies` for the compact v6 prompts.
 * On a String AI-sized synthetic Strategy with fifty feedback events the
 * compact output took at most 58 seconds and 5,520 output tokens, so the
 * deadline and cap keep more than twice that headroom for larger Strategies.
 */
export const sourcingStrategyAiPolicyV2 = Object.freeze({
  inputMaximumUtf8Bytes: 128_000,
  inputTokenMaximum: 128_000,
  outputTokenMaximum: 16_000,
  requestTimeoutMilliseconds: 150_000,
  schemaVersion: 2,
  wireOverheadUtf8Bytes: 4_096,
});

/**
 * A proposal claim outlives the longest reviewed deadline plus validation and
 * settlement, so a result that arrives inside its deadline still settles under
 * its own claim. An expired claim is reclaimed and fails closed as
 * `provider_call_ambiguous`.
 */
export const strategyProposalClaimLeaseSeconds = 240 as const;
export const strategyProposalSettlementMarginMilliseconds = 60_000 as const;

const reviewedInvocationLimits = Object.freeze(
  [sourcingStrategyAiPolicyV1, sourcingStrategyAiPolicyV2].map((policy) =>
    Object.freeze({
      maximumOutputTokens: policy.outputTokenMaximum,
      timeoutMilliseconds: policy.requestTimeoutMilliseconds,
    }),
  ),
);

export type SourcingStrategyAiInvocationLimits = Readonly<{
  maximumOutputTokens: number;
  timeoutMilliseconds: number;
}>;

/** Only an exact reviewed output cap and deadline pair may reach a provider. */
export function sourcingStrategyAiInvocationIsReviewed(
  limits: SourcingStrategyAiInvocationLimits,
): boolean {
  return reviewedInvocationLimits.some(
    (reviewed) =>
      reviewed.maximumOutputTokens === limits.maximumOutputTokens &&
      reviewed.timeoutMilliseconds === limits.timeoutMilliseconds,
  );
}

export function strategyProposalInvocationFitsClaim(
  timeoutMilliseconds: number,
  leaseSeconds: number = strategyProposalClaimLeaseSeconds,
): boolean {
  return (
    Number.isSafeInteger(timeoutMilliseconds) &&
    timeoutMilliseconds > 0 &&
    timeoutMilliseconds + strategyProposalSettlementMarginMilliseconds <=
      leaseSeconds * 1_000
  );
}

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
  }> &
    SourcingStrategyAiInvocationLimits,
): boolean {
  return (
    (metadata.model === "gpt-5-mini" || metadata.model === "gpt-5.6-terra") &&
    sourcingStrategyAiInvocationIsReviewed(metadata) &&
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
