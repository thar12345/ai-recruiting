import type { MarketNewsResearchInput } from "@provena/contracts";
import type { ModelUsage } from "@provena/domain";

/**
 * PRO-656. The port between the market news research and the provider that runs it: one model
 * call with hosted web search the model must use, for one subject, answering with dated events.
 * The adapter reports what the provider returned and measured and never what it cost: the
 * command that records the run prices the usage.
 */

/** The stored prompt version a worker door loaded: nothing here is a constant. */
export type MarketNewsResearchPrompt = Readonly<{
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  /** The stored prompt's effort; the adapter falls back to medium when it is null. */
  reasoningEffort: string | null;
}>;

export type MarketNewsResearchRequest = MarketNewsResearchPrompt &
  Readonly<{ input: MarketNewsResearchInput }>;

/**
 * Every code an attempt may fail with. The provider codes are the triage classifier's taxonomy,
 * so one OpenAI failure mapping serves every adapter.
 *
 * - `provider_incomplete`: a response the provider cut off.
 * - `market_news_search_missing`: an answer without a completed web search.
 * - `market_news_sources_invalid`: a response whose search results cannot be read.
 * - `market_news_output_invalid`: an answer that is not JSON, or whose refusal items are unreadable.
 *
 * All four were paid for and none decided anything.
 */
export const marketNewsResearchFailureCodes = Object.freeze([
  "configuration_unavailable",
  "market_news_output_invalid",
  "market_news_search_missing",
  "market_news_sources_invalid",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_incomplete",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
] as const);

export type MarketNewsResearchFailureCode =
  (typeof marketNewsResearchFailureCodes)[number];

/** What a response that reached us measured, so its cost is never lost. */
export type MarketNewsResearchMeasured = Readonly<{
  inputTokenCount: number;
  outputTokenCount: number;
  providerResponseId: string | null;
  /** Every web search item the response holds, finished or not: each is billed. */
  toolCallCount: number;
  /** What the provider reported; the caller prices it. Null when none. */
  usage: ModelUsage | null;
}>;

/**
 * `output` is unknown because the adapter is not trusted to have validated it: the caller reads
 * it against the contract, and a rejection is invalid output, never repaired.
 * `returnedSourceUrls` are the addresses the search itself returned, the only pages an event may
 * cite.
 */
export type MarketNewsResearchOutcome =
  | (MarketNewsResearchMeasured &
      Readonly<{
        outcome: "succeeded";
        output: unknown;
        returnedSourceUrls: readonly string[];
      }>)
  | (Partial<MarketNewsResearchMeasured> &
      Readonly<{
        errorCode: MarketNewsResearchFailureCode;
        outcome: "failed";
        retryable: boolean;
      }>);

export interface MarketNewsResearchPort {
  readonly research: (
    request: MarketNewsResearchRequest,
  ) => Promise<MarketNewsResearchOutcome>;
}
