// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import { unavailableStrategyExpansionAgent } from "@provena/application";

vi.mock("server-only", () => ({}));

import { createStrategyExpansionAiPort } from "./strategy-expansion-ai";

describe("A5 Strategy expansion production selection", () => {
  it("defaults unavailable even with the shared key", () => {
    expect(
      createStrategyExpansionAiPort({
        a5StrategyExpansionAiEnabled: false,
        openAiApiKey: "synthetic-not-used",
      }),
    ).toBe(unavailableStrategyExpansionAgent);
  });

  it("remains unavailable with the gate on but no key", () => {
    expect(
      createStrategyExpansionAiPort({ a5StrategyExpansionAiEnabled: true }),
    ).toBe(unavailableStrategyExpansionAgent);
  });

  it("selects the adapter only with the exact gate and key", () => {
    expect(
      createStrategyExpansionAiPort({
        a5StrategyExpansionAiEnabled: true,
        openAiApiKey: "synthetic-not-used",
      }),
    ).not.toBe(unavailableStrategyExpansionAgent);
  });
});
