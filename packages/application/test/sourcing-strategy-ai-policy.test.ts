import { describe, expect, it } from "vitest";
import {
  sourcingStrategyAiPolicyV1,
  sourcingStrategyAiRequestIsBounded,
  sourcingStrategyAiUsage,
} from "../src/sourcing-strategy-ai-policy.ts";

describe("separate versioned expansion and feedback cost bounds", () => {
  it.each([
    ["gpt-5-mini", 40],
    ["gpt-5.6-terra", 304],
  ])("reserves the full input and output for %s", (model, maximum) => {
    expect(
      sourcingStrategyAiUsage(
        model,
        sourcingStrategyAiPolicyV1.inputTokenMaximum,
        sourcingStrategyAiPolicyV1.outputTokenMaximum,
      )?.estimatedCostMilliUsd,
    ).toBe(maximum);
  });
  it.each([
    [null, 1],
    [1, undefined],
    [-1, 1],
    [1.5, 1],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  ])(
    "never turns unreported or invalid usage into zero %#",
    (input, output) => {
      expect(sourcingStrategyAiUsage("gpt-5-mini", input, output)).toBeNull();
    },
  );
  it("accounts the seeded mini prompt at mini rates and preserves measured zero", () => {
    expect(sourcingStrategyAiUsage("gpt-5-mini", 4000, 1000)).toEqual({
      inputTokens: 4000,
      outputTokens: 1000,
      estimatedCostMilliUsd: 3,
    });
    expect(
      sourcingStrategyAiUsage("gpt-5-mini", 0, 0)?.estimatedCostMilliUsd,
    ).toBe(0);
    expect(sourcingStrategyAiUsage("unreviewed-model", 100, 100)).toBeNull();
  });
  it("bounds schema, instructions and input together before invocation", () => {
    const metadata = {
      model: "gpt-5-mini",
      promptTemplate: "Reviewed instructions",
      maximumOutputTokens: 4000,
    };
    expect(
      sourcingStrategyAiRequestIsBounded(
        { source: "synthetic" },
        { schema: "x".repeat(71_000) },
        metadata,
      ),
    ).toBe(true);
    expect(
      sourcingStrategyAiRequestIsBounded(
        { source: "x".repeat(70_000) },
        { schema: "x".repeat(71_000) },
        metadata,
      ),
    ).toBe(false);
    expect(
      sourcingStrategyAiRequestIsBounded(
        {},
        {},
        { ...metadata, maximumOutputTokens: 4001 },
      ),
    ).toBe(false);
    expect(
      sourcingStrategyAiRequestIsBounded(
        {},
        {},
        { ...metadata, model: "unreviewed" },
      ),
    ).toBe(false);
  });
});
