/**
 * OpenAI list prices for the three models the smart sourcing search
 * compares, USD per 1M tokens at short-context pricing (every sourcing
 * request here is well under any long-context threshold). Dated evidence
 * from `docs/plans/smart-sourcing-search.md` section 12, observed
 * 2026-09-25; a local canary or recorder makes no pricing call to confirm
 * them, so they are conservative planning figures, never a billing record.
 * Shared by the canary's reservation and cost estimate and by the
 * model-comparison scorer so the two can never price the same model twice.
 */

export interface OpenAiModelPrice {
  readonly input: number;
  readonly output: number;
}

export const openAiModelPrices = Object.freeze({
  "gpt-6-astra": Object.freeze({ input: 10, output: 50 }),
  "gpt-6-luna": Object.freeze({ input: 0.1, output: 0.5 }),
  "gpt-6-sol": Object.freeze({ input: 2, output: 10 }),
} as const satisfies Record<string, OpenAiModelPrice>);

export type PricedOpenAiModel = keyof typeof openAiModelPrices;

/** USD charged per hosted `web_search` call: a documented conservative
 * figure shared with the canary's own reservation arithmetic. */
export const openAiWebSearchCallUsd = 0.01;

export function openAiModelPrice(model: string): OpenAiModelPrice | null {
  return Object.hasOwn(openAiModelPrices, model)
    ? openAiModelPrices[model as PricedOpenAiModel]
    : null;
}

/** The USD cost of one usage figure at the model's price, or null when the
 * model is not one this repository has a dated price for -- an unknown model
 * is never silently priced as a known one. */
export function openAiUsageUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  webSearches = 0,
): number | null {
  const price = openAiModelPrice(model);
  if (price === null) return null;
  return (
    (inputTokens * price.input + outputTokens * price.output) / 1_000_000 +
    webSearches * openAiWebSearchCallUsd
  );
}
