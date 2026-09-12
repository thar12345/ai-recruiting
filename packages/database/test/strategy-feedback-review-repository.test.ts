import { describe, expect, it, vi } from "vitest";

import {
  createStrategyFeedbackReviewRepository,
  type StrategyFeedbackReviewQueryExecutor,
} from "../src/strategy-feedback-review-repository.js";

const filtersV3BaseContent = {
  criteria: {
    items: [
      {
        description: "Has led developer platform work.",
        effect: "positive",
        hardConstraintFilterIds: [],
        id: "platform",
        label: "Platform leadership",
        magnitude: 3,
        ordinal: 0,
        weightLabel: "high",
      },
    ],
    schemaVersion: 1,
  },
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          comparison: "gte",
          field: "years_of_experience",
          id: "experience_floor",
          kind: "integer_bound",
          value: 8,
        },
        {
          field: "current_title",
          id: "title",
          kind: "text",
          match: "phrase",
          polarity: "include",
          value: "Engineering leader",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 3,
  },
};

describe("Strategy feedback review claim", () => {
  it("hands a Filters V3 base to the agent instead of failing the claim", async () => {
    const execute = vi
      .fn<StrategyFeedbackReviewQueryExecutor>()
      .mockResolvedValue([
        {
          result: {
            claimToken: "00000000-0000-4000-8000-000000000201",
            generation: 1,
            input: {
              baseContent: filtersV3BaseContent,
              completionRevisionId: "00000000-0000-4000-8000-000000000202",
              feedbackInputs: [],
              reviewId: "00000000-0000-4000-8000-000000000203",
              roleId: "00000000-0000-4000-8000-000000000204",
              sourcingRunId: "00000000-0000-4000-8000-000000000205",
              strategyVersionId: "00000000-0000-4000-8000-000000000206",
            },
            metadata: {
              maximumOutputTokens: 4000,
              model: "synthetic-model",
              promptSchemaHash: "c".repeat(64),
              promptTemplate: "Synthetic template.",
            },
            outcome: "claimed",
            schemaVersion: 1,
          },
        },
      ]);
    const claim = await createStrategyFeedbackReviewRepository(
      execute,
    ).claimStrategyFeedbackReview({
      claimToken: "00000000-0000-4000-8000-000000000201",
      correlationId: "00000000-0000-4000-8000-000000000207",
      leaseSeconds: 120,
      outboxEventId: "00000000-0000-4000-8000-000000000208",
      reviewId: "00000000-0000-4000-8000-000000000203",
      workflowRunId: "synthetic-run",
    });
    expect(claim.outcome).toBe("claimed");
    if (claim.outcome !== "claimed") return;
    expect(claim.input.baseContent.filters.schemaVersion).toBe(3);
  });
});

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
