import { describe, expect, it, vi } from "vitest";

import {
  createStrategyFeedbackReviewRepository,
  type StrategyFeedbackReviewQueryExecutor,
} from "../src/strategy-feedback-review-repository.js";

describe("Strategy feedback review usage settlement", () => {
  it("keeps unavailable provider usage unknown instead of reporting zero", async () => {
    const execute = vi
      .fn<StrategyFeedbackReviewQueryExecutor>()
      .mockResolvedValue([{ result: { schemaVersion: 1, outcome: "failed" } }]);
    await createStrategyFeedbackReviewRepository(
      execute,
    ).settleStrategyFeedbackReview({
      claimToken: "00000000-0000-4000-8000-000000000101",
      correlationId: "00000000-0000-4000-8000-000000000102",
      errorCode: "provider_timeout",
      generation: 1,
      output: null,
      reviewId: "00000000-0000-4000-8000-000000000103",
      usage: null,
    });
    expect(execute.mock.calls[0]?.slice(6, 9)).toEqual([null, null, null]);
  });
});
