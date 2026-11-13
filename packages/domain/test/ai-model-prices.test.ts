import { describe, expect, it } from "vitest";

import {
  aiModelPrices,
  aiRunCostMinor,
  estimateModelUsageUsd,
  isModelUsage,
  latestModelPrice,
  modelPriceAt,
  modelUsageNanoUsd,
  priceModelUsage,
  type AiModelPrice,
  type ModelUsage,
} from "../src/index.js";

const now = new Date("2026-11-13T12:00:00.000Z");

function usage(overrides: Partial<ModelUsage> = {}): ModelUsage {
  return {
    cachedInputTokens: 0,
    inputTokens: 1_000,
    outputTokens: 200,
    reasoningTokens: 0,
    webSearchCalls: 0,
    ...overrides,
  };
}

describe("priceModelUsage", () => {
  it("prices gpt-6-sol at its dated rates and rounds the cent up", () => {
    const cost = priceModelUsage("openai", "gpt-6-sol", usage(), now);
    expect(cost).toEqual({ costMicroUsd: 4_000, status: "calculated" });
    expect(aiRunCostMinor(4_000)).toBe(1);
  });

  it("prices the default models of the cheaper capabilities", () => {
    expect(priceModelUsage("openai", "gpt-5.6-luna", usage(), now)).toEqual({
      costMicroUsd: 440,
      status: "calculated",
    });
    expect(priceModelUsage("openai", "gpt-6-luna", usage(), now)).toEqual({
      costMicroUsd: 200,
      status: "calculated",
    });
    expect(priceModelUsage("openai", "gpt-6-astra", usage(), now)).toEqual({
      costMicroUsd: 20_000,
      status: "calculated",
    });
    expect(priceModelUsage("openai", "gpt-5.6-terra", usage(), now)).toEqual({
      costMicroUsd: 4_400,
      status: "calculated",
    });
  });

  it("charges cached tokens at the full input rate while no cached rate is dated", () => {
    const cached = usage({ cachedInputTokens: 600 });
    expect(priceModelUsage("openai", "gpt-6-sol", cached, now)).toEqual(
      priceModelUsage("openai", "gpt-6-sol", usage(), now),
    );
  });

  it("applies a dated cached rate to the cached part only", () => {
    const price: AiModelPrice = {
      effectiveFrom: "2026-01-01",
      model: "synthetic",
      observedOn: "2026-01-01",
      provider: "synthetic",
      rates: {
        cachedInput: 50,
        input: 1_000,
        output: 2_000,
        webSearchCallNanoUsd: 0,
      },
      sourceUrl: "https://example.test/pricing",
    };
    // 400 uncached at 1000, 600 cached at 50, 200 output at 2000.
    expect(modelUsageNanoUsd(price, usage({ cachedInputTokens: 600 }))).toBe(
      400 * 1_000 + 600 * 50 + 200 * 2_000,
    );
  });

  it("applies the long-context tier to the whole call past the threshold", () => {
    const shortCall = usage({ inputTokens: 272_000, outputTokens: 1_000 });
    const longCall = usage({ inputTokens: 272_001, outputTokens: 1_000 });
    expect(priceModelUsage("openai", "gpt-5.6-luna", shortCall, now)).toEqual({
      costMicroUsd: Math.ceil((272_000 * 200 + 1_000 * 1_200) / 1_000),
      status: "calculated",
    });
    expect(priceModelUsage("openai", "gpt-5.6-luna", longCall, now)).toEqual({
      costMicroUsd: Math.ceil((272_001 * 400 + 1_000 * 1_800) / 1_000),
      status: "calculated",
    });
  });

  it("prices each hosted web search call", () => {
    expect(
      priceModelUsage(
        "openai",
        "gpt-6-sol",
        usage({ inputTokens: 0, outputTokens: 0, webSearchCalls: 3 }),
        now,
      ),
    ).toEqual({ costMicroUsd: 30_000, status: "calculated" });
  });

  it("does not charge reasoning tokens a second time", () => {
    expect(
      priceModelUsage(
        "openai",
        "gpt-6-sol",
        usage({ reasoningTokens: 150 }),
        now,
      ),
    ).toEqual(priceModelUsage("openai", "gpt-6-sol", usage(), now));
  });

  it("records zero tokens on a priced model as a calculated zero", () => {
    expect(
      priceModelUsage(
        "openai",
        "gpt-6-sol",
        usage({ inputTokens: 0, outputTokens: 0 }),
        now,
      ),
    ).toEqual({ costMicroUsd: 0, status: "calculated" });
  });

  it("never prices an unknown model as a known one", () => {
    expect(priceModelUsage("openai", "gpt-7-unpriced", usage(), now)).toEqual({
      status: "unpriced",
    });
    expect(priceModelUsage("other", "gpt-6-sol", usage(), now)).toEqual({
      status: "unpriced",
    });
  });

  it("is unknown when the provider reported no usage or an impossible one", () => {
    expect(priceModelUsage("openai", "gpt-6-sol", null, now)).toEqual({
      status: "unknown",
    });
    expect(
      priceModelUsage(
        "openai",
        "gpt-6-sol",
        usage({ cachedInputTokens: 2_000 }),
        now,
      ),
    ).toEqual({ status: "unknown" });
    expect(
      priceModelUsage("openai", "gpt-6-sol", usage({ inputTokens: -1 }), now),
    ).toEqual({ status: "unknown" });
    expect(
      priceModelUsage(
        "openai",
        "gpt-6-sol",
        usage({ inputTokens: Number.MAX_SAFE_INTEGER }),
        now,
      ),
    ).toEqual({ status: "unknown" });
  });

  it("puts a call in the entry in force on its day", () => {
    expect(
      priceModelUsage(
        "openai",
        "gpt-6-sol",
        usage(),
        new Date("2026-09-24T23:59:59.999Z"),
      ),
    ).toEqual({ status: "unpriced" });
    expect(
      priceModelUsage(
        "openai",
        "gpt-6-sol",
        usage(),
        new Date("2026-09-25T00:00:00.000Z"),
      ),
    ).toEqual({ costMicroUsd: 4_000, status: "calculated" });
  });
});

describe("aiRunCostMinor", () => {
  it("rounds up to whole cents and never understates", () => {
    expect(aiRunCostMinor(0)).toBe(0);
    expect(aiRunCostMinor(1)).toBe(1);
    expect(aiRunCostMinor(10_000)).toBe(1);
    expect(aiRunCostMinor(10_001)).toBe(2);
  });
});

describe("the price table", () => {
  it("holds safe integer rates and strictly ordered dated entries", () => {
    const seen = new Set<string>();
    for (const entry of aiModelPrices) {
      const rates = [
        entry.rates.input,
        entry.rates.output,
        entry.rates.webSearchCallNanoUsd,
        entry.rates.cachedInput ?? 0,
        entry.longContext?.input ?? 0,
        entry.longContext?.output ?? 0,
        entry.longContext?.cachedInput ?? 0,
        entry.longContext?.thresholdInputTokens ?? 0,
      ];
      for (const rate of rates) {
        expect(Number.isSafeInteger(rate)).toBe(true);
        expect(rate).toBeGreaterThanOrEqual(0);
      }
      expect(entry.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.observedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.observedOn >= entry.effectiveFrom).toBe(true);
      expect(entry.sourceUrl).toMatch(/^https:\/\//);
      const key = `${entry.provider}/${entry.model}/${entry.effectiveFrom}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    const keys = aiModelPrices.map(
      (entry) => `${entry.provider}/${entry.model}/${entry.effectiveFrom}`,
    );
    expect(keys).toEqual([...keys].sort());
  });

  it("prices every default model a capability ships with", () => {
    for (const model of [
      "gpt-6-astra",
      "gpt-6-luna",
      "gpt-6-sol",
      "gpt-5.6-luna",
      "gpt-5.6-terra",
    ])
      expect(modelPriceAt("openai", model, now)).not.toBeNull();
  });

  it("estimates forward-looking USD at the newest price", () => {
    expect(
      estimateModelUsageUsd("openai", "gpt-6-sol", {
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        webSearchCalls: 2,
      }),
    ).toBeCloseTo(2 + 1 + 0.02, 10);
    expect(
      estimateModelUsageUsd("openai", "gpt-7-unpriced", {
        inputTokens: 1,
        outputTokens: 1,
      }),
    ).toBeNull();
    expect(latestModelPrice("openai", "gpt-6-sol")?.effectiveFrom).toBe(
      "2026-09-25",
    );
  });

  it("checks the shape of usage", () => {
    expect(isModelUsage(usage())).toBe(true);
    expect(isModelUsage({ ...usage(), webSearchCalls: 1.5 })).toBe(false);
    expect(isModelUsage({ ...usage(), reasoningTokens: 201 })).toBe(false);
    expect(isModelUsage(null)).toBe(false);
  });
});
