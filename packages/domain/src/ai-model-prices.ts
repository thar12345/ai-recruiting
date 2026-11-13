/**
 * The one dated table of model list prices. The Responses API and the AI SDK
 * report token counts, never a cost, so every recorded amount is quantity
 * (provider usage) times a rate from this table. Prices are list prices, not a
 * billing record, and a model with no entry in force is never priced as a
 * neighbour: it is `unpriced`.
 *
 * Rates are integer nano-USD per token ($0.2 per million tokens is 200), so a
 * call's cost is exact integer arithmetic. A call is rounded up once, to
 * micro-USD, and `ai_runs.cost_minor` rounds that up again to whole cents, so a
 * recorded amount never understates what the table says.
 */

export type ModelUsage = Readonly<{
  /** Every input token, cached ones included. */
  inputTokens: number;
  /** The part of `inputTokens` served from the provider's prompt cache. */
  cachedInputTokens: number;
  /** Every output token, reasoning tokens included. */
  outputTokens: number;
  /**
   * The part of `outputTokens` spent reasoning. Reasoning tokens are billed at
   * the output rate and are already inside `outputTokens`; this is information
   * only and is never added a second time.
   */
  reasoningTokens: number;
  /** Hosted web search calls the response made. Each one is billed. */
  webSearchCalls: number;
}>;

export type AiRunCost =
  | Readonly<{ costMicroUsd: number; status: "calculated" }>
  /** The model has no price in force: no amount, never a nearest match. */
  | Readonly<{ status: "unpriced" }>
  /** The provider reported no usable usage, or the call has none to price. */
  | Readonly<{ status: "unknown" }>;

export type AiCostCalculationStatus = AiRunCost["status"];

type TokenRates = Readonly<{
  /** Charged at `input` when absent: dated evidence of a discount is required. */
  cachedInput?: number;
  input: number;
  output: number;
}>;

export type AiModelPrice = Readonly<{
  effectiveFrom: string;
  /** The tier a call falls into once its input passes `thresholdInputTokens`. */
  longContext?: TokenRates & Readonly<{ thresholdInputTokens: number }>;
  model: string;
  /** The date the rates were last read from the source, not a billing date. */
  observedOn: string;
  provider: string;
  rates: TokenRates & Readonly<{ webSearchCallNanoUsd: number }>;
  sourceUrl: string;
}>;

const pricingPageUrl = "https://developers.openai.com/api/docs/pricing";
const webSearchCallNanoUsd = 10_000_000;

export const aiModelPrices: readonly AiModelPrice[] = Object.freeze([
  {
    effectiveFrom: "2026-10-19",
    longContext: {
      input: 400,
      output: 1_800,
      thresholdInputTokens: 272_000,
    },
    model: "gpt-5.6-luna",
    observedOn: "2026-10-19",
    provider: "openai",
    rates: { input: 200, output: 1_200, webSearchCallNanoUsd },
    sourceUrl: "https://developers.openai.com/api/docs/models/gpt-5.6-luna",
  },
  {
    effectiveFrom: "2026-10-19",
    longContext: {
      input: 4_000,
      output: 18_000,
      thresholdInputTokens: 272_000,
    },
    model: "gpt-5.6-terra",
    observedOn: "2026-10-19",
    provider: "openai",
    rates: { input: 2_000, output: 12_000, webSearchCallNanoUsd },
    sourceUrl: "https://developers.openai.com/api/docs/models/gpt-5.6-terra",
  },
  {
    effectiveFrom: "2026-09-25",
    model: "gpt-6-astra",
    observedOn: "2026-09-25",
    provider: "openai",
    rates: { input: 10_000, output: 50_000, webSearchCallNanoUsd },
    sourceUrl: pricingPageUrl,
  },
  {
    effectiveFrom: "2026-09-25",
    model: "gpt-6-luna",
    observedOn: "2026-09-25",
    provider: "openai",
    rates: { input: 100, output: 500, webSearchCallNanoUsd },
    sourceUrl: pricingPageUrl,
  },
  {
    effectiveFrom: "2026-09-25",
    model: "gpt-6-sol",
    observedOn: "2026-09-25",
    provider: "openai",
    rates: { input: 2_000, output: 10_000, webSearchCallNanoUsd },
    sourceUrl: pricingPageUrl,
  },
] satisfies readonly AiModelPrice[]);

const nanoUsdPerMicroUsd = 1_000;
const microUsdPerCent = 10_000;

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** True for usage whose counts are consistent: every count a safe non-negative
 * integer, with cached inside input and reasoning inside output. */
export function isModelUsage(value: unknown): value is ModelUsage {
  if (typeof value !== "object" || value === null) return false;
  const usage = value as Partial<Record<keyof ModelUsage, unknown>>;
  return (
    isCount(usage.inputTokens) &&
    isCount(usage.cachedInputTokens) &&
    isCount(usage.outputTokens) &&
    isCount(usage.reasoningTokens) &&
    isCount(usage.webSearchCalls) &&
    usage.cachedInputTokens <= usage.inputTokens &&
    usage.reasoningTokens <= usage.outputTokens
  );
}

/** The price in force for the model at `at`: the latest entry whose
 * `effectiveFrom` is not after the call, or null when there is none. */
export function modelPriceAt(
  provider: string,
  model: string,
  at: Date,
): AiModelPrice | null {
  const day = at.toISOString().slice(0, 10);
  let found: AiModelPrice | null = null;
  for (const entry of aiModelPrices) {
    if (
      entry.provider === provider &&
      entry.model === model &&
      entry.effectiveFrom <= day &&
      (found === null || entry.effectiveFrom > found.effectiveFrom)
    )
      found = entry;
  }
  return found;
}

/** The newest entry for the model, for a forward-looking estimate such as a
 * spend reservation; never for a recorded cost, which uses the call's date. */
export function latestModelPrice(
  provider: string,
  model: string,
): AiModelPrice | null {
  let found: AiModelPrice | null = null;
  for (const entry of aiModelPrices) {
    if (
      entry.provider === provider &&
      entry.model === model &&
      (found === null || entry.effectiveFrom > found.effectiveFrom)
    )
      found = entry;
  }
  return found;
}

/** The exact cost of `usage` at `price` in nano-USD, or null when the usage is
 * inconsistent or the amount is not a safe integer. The long-context tier
 * applies to the whole call once its input passes the threshold. */
export function modelUsageNanoUsd(
  price: AiModelPrice,
  usage: ModelUsage,
): number | null {
  if (!isModelUsage(usage)) return null;
  const tier: TokenRates =
    price.longContext !== undefined &&
    usage.inputTokens > price.longContext.thresholdInputTokens
      ? price.longContext
      : price.rates;
  const uncachedInput = usage.inputTokens - usage.cachedInputTokens;
  const nanoUsd =
    uncachedInput * tier.input +
    usage.cachedInputTokens * (tier.cachedInput ?? tier.input) +
    usage.outputTokens * tier.output +
    usage.webSearchCalls * price.rates.webSearchCallNanoUsd;
  return Number.isSafeInteger(nanoUsd) ? nanoUsd : null;
}

/**
 * What one model call cost. No usage, or usage that does not add up, is
 * `unknown`; a model with no price in force is `unpriced`; otherwise the amount
 * is rounded up to micro-USD. Zero tokens on a priced model is a calculated 0.
 */
export function priceModelUsage(
  provider: string,
  model: string,
  usage: ModelUsage | null,
  at: Date,
): AiRunCost {
  if (usage === null || !isModelUsage(usage)) return { status: "unknown" };
  const price = modelPriceAt(provider, model, at);
  if (price === null) return { status: "unpriced" };
  const nanoUsd = modelUsageNanoUsd(price, usage);
  if (nanoUsd === null) return { status: "unknown" };
  return {
    costMicroUsd: Math.ceil(nanoUsd / nanoUsdPerMicroUsd),
    status: "calculated",
  };
}

/** Whole US cents, rounded up, for `ai_runs.cost_minor`. */
export function aiRunCostMinor(costMicroUsd: number): number {
  return Math.ceil(costMicroUsd / microUsdPerCent);
}

/**
 * A forward-looking USD estimate for the local evaluation and canary scripts,
 * at the newest price for the model; null when the model has none. Cached
 * tokens count at the full input rate and reasoning is inside the output.
 */
export function estimateModelUsageUsd(
  provider: string,
  model: string,
  usage: Readonly<{
    inputTokens: number;
    outputTokens: number;
    webSearchCalls?: number;
  }>,
): number | null {
  const price = latestModelPrice(provider, model);
  if (price === null) return null;
  const nanoUsd = modelUsageNanoUsd(price, {
    cachedInputTokens: 0,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    reasoningTokens: 0,
    webSearchCalls: usage.webSearchCalls ?? 0,
  });
  return nanoUsd === null ? null : nanoUsd / 1_000_000_000;
}
