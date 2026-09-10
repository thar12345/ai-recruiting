import { describe, expect, it } from "vitest";

import {
  requestStrategyFeedbackReviewSchema,
  strategyFeedbackReviewProviderOutputSchema,
} from "../src/strategy-feedback-review.ts";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const content = {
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
    schemaVersion: 2,
  },
};

describe("Strategy feedback review contracts", () => {
  it("accepts exact identifiers and refuses extra provider-output keys", () => {
    const output = {
      afterState: content,
      changedBlocks: [],
      reason: "Keep the exact reviewed Strategy unchanged.",
      schemaVersion: 1,
      sourceFeedbackEventIds: [id(1)],
      warnings: [],
    };
    expect(
      strategyFeedbackReviewProviderOutputSchema.safeParse(output).success,
    ).toBe(true);
    expect(
      strategyFeedbackReviewProviderOutputSchema.safeParse({
        ...output,
        feedbackText: "private",
      }).success,
    ).toBe(false);
    expect(
      requestStrategyFeedbackReviewSchema.safeParse({
        baseStrategyVersionId: id(2),
        completionRevisionId: id(3),
        correlationId: id(4),
        countsChecksum: "a".repeat(64),
        idempotencyKey: id(5),
        roleId: id(6),
        sourcingRunId: id(7),
        strategyRootLockVersion: 2,
      }).success,
    ).toBe(true);
  });
});
