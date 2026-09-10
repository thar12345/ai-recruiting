// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import { unavailableStrategyFeedbackReviewAgent } from "@provena/application";

vi.mock("server-only", () => ({}));

import { createStrategyFeedbackReviewAiPort } from "./strategy-feedback-review-ai";

describe("A5 Strategy feedback-review production selection", () => {
  it("defaults unavailable even with the shared key", () => {
    expect(
      createStrategyFeedbackReviewAiPort({
        a5StrategyFeedbackReviewAiEnabled: false,
        openAiApiKey: "synthetic-not-used",
      }),
    ).toBe(unavailableStrategyFeedbackReviewAgent);
  });

  it("remains unavailable with the gate on but no key", () => {
    expect(
      createStrategyFeedbackReviewAiPort({
        a5StrategyFeedbackReviewAiEnabled: true,
      }),
    ).toBe(unavailableStrategyFeedbackReviewAgent);
  });

  it("selects the adapter only with the exact gate and key", () => {
    expect(
      createStrategyFeedbackReviewAiPort({
        a5StrategyFeedbackReviewAiEnabled: true,
        openAiApiKey: "synthetic-not-used",
      }),
    ).not.toBe(unavailableStrategyFeedbackReviewAgent);
  });
});
