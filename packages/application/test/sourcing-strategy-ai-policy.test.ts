import { describe, expect, it } from "vitest";
import {
  sourcingStrategyAiInvocationIsReviewed,
  sourcingStrategyAiPolicyV1,
  sourcingStrategyAiPolicyV2,
  sourcingStrategyAiRequestIsBounded,
  sourcingStrategyAiUsage,
  strategyProposalClaimLeaseSeconds,
  strategyProposalInvocationFitsClaim,
  strategyProposalSettlementMarginMilliseconds,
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
  it("reserves 64 milli-USD for the compact mini proposal policy", () => {
    // The immutable V2 policy rows pin this ceiling for the v6 prompts.
    expect(
      sourcingStrategyAiUsage(
        "gpt-5-mini",
        sourcingStrategyAiPolicyV2.inputTokenMaximum,
        sourcingStrategyAiPolicyV2.outputTokenMaximum,
      )?.estimatedCostMilliUsd,
    ).toBe(64);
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
      maximumOutputTokens: 4000,
      model: "gpt-5-mini",
      promptTemplate: "Reviewed instructions",
      timeoutMilliseconds: 30_000,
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

describe("reviewed proposal deadlines, output caps and claim lease", () => {
  it("admits exactly the V1 and V2 cap and deadline pairs", () => {
    expect(
      sourcingStrategyAiInvocationIsReviewed({
        maximumOutputTokens: 4_000,
        timeoutMilliseconds: 30_000,
      }),
    ).toBe(true);
    expect(
      sourcingStrategyAiInvocationIsReviewed({
        maximumOutputTokens: 16_000,
        timeoutMilliseconds: 150_000,
      }),
    ).toBe(true);
    for (const limits of [
      { maximumOutputTokens: 16_000, timeoutMilliseconds: 30_000 },
      { maximumOutputTokens: 4_000, timeoutMilliseconds: 150_000 },
      { maximumOutputTokens: 32_000, timeoutMilliseconds: 150_000 },
      { maximumOutputTokens: 16_000, timeoutMilliseconds: 240_000 },
    ]) {
      expect(sourcingStrategyAiInvocationIsReviewed(limits)).toBe(false);
    }
  });

  it("keeps every reviewed deadline plus settlement inside the claim lease", () => {
    for (const policy of [
      sourcingStrategyAiPolicyV1,
      sourcingStrategyAiPolicyV2,
    ]) {
      expect(
        strategyProposalInvocationFitsClaim(policy.requestTimeoutMilliseconds),
      ).toBe(true);
    }
    expect(
      sourcingStrategyAiPolicyV2.requestTimeoutMilliseconds +
        strategyProposalSettlementMarginMilliseconds,
    ).toBeLessThanOrEqual(strategyProposalClaimLeaseSeconds * 1_000);
    // The database claim accepts at most a 300-second lease.
    expect(strategyProposalClaimLeaseSeconds).toBeLessThanOrEqual(300);
  });

  it("refuses a deadline the lease cannot outlive or a malformed deadline", () => {
    expect(strategyProposalInvocationFitsClaim(150_000, 120)).toBe(false);
    expect(strategyProposalInvocationFitsClaim(180_001)).toBe(false);
    expect(strategyProposalInvocationFitsClaim(0)).toBe(false);
    expect(strategyProposalInvocationFitsClaim(1.5)).toBe(false);
  });
});
