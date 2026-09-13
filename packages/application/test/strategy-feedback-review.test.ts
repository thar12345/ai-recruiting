import { describe, expect, it, vi } from "vitest";

import {
  generateStrategyFeedbackReview,
  type StrategyFeedbackReviewAgent,
  type StrategyFeedbackReviewWorkerStore,
} from "../src/strategy-feedback-review.ts";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const baseContent = {
  criteria: {
    items: [
      {
        description: "Has led developer platform work.",
        effect: "positive" as const,
        hardConstraintFilterIds: [],
        id: "platform",
        label: "Platform leadership",
        magnitude: 3 as const,
        ordinal: 0,
        weightLabel: "high" as const,
      },
    ],
    schemaVersion: 1 as const,
  },
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          field: "current_title" as const,
          id: "title",
          kind: "text" as const,
          match: "phrase" as const,
          polarity: "include" as const,
          value: "Engineering leader",
        },
      ],
      id: "root",
      kind: "all" as const,
    },
    schemaVersion: 2 as const,
  },
};

describe("generateStrategyFeedbackReview", () => {
  it("settles a claimed input the loader refuses without a provider call", async () => {
    const generate = vi.fn<StrategyFeedbackReviewAgent["generate"]>();
    const settle = vi
      .fn<StrategyFeedbackReviewWorkerStore["settleStrategyFeedbackReview"]>()
      .mockResolvedValue({ outcome: "failed" });
    await expect(
      generateStrategyFeedbackReview(
        {
          agent: { generate },
          store: {
            claimStrategyFeedbackReview: vi
              .fn<
                StrategyFeedbackReviewWorkerStore["claimStrategyFeedbackReview"]
              >()
              .mockResolvedValue({
                claimToken: id(2),
                generation: 1,
                outcome: "input_invalid",
              }),
            deadLetterStrategyFeedbackReview: vi.fn(),
            settleStrategyFeedbackReview: settle,
          },
        },
        {
          correlationId: id(8),
          outboxEventId: id(9),
          reviewId: id(4),
          workflowRunId: "workflow-1",
        },
        { claimToken: () => id(2) },
      ),
    ).resolves.toEqual({ outcome: "failed" });
    expect(generate).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledExactlyOnceWith({
      claimToken: id(2),
      correlationId: id(8),
      errorCode: "input_invalid",
      generation: 1,
      output: null,
      reviewId: id(4),
      usage: null,
    });
  });

  it("reloads the bounded corpus inside one claimed operation and settles validation", async () => {
    const feedbackInputs = [
      {
        feedbackEventId: id(1),
        kind: "client_pass" as const,
        occurredAt: "2026-09-09T12:00:00.000Z",
        reasonCode: "experience_gap",
        reasonText: "Prefer deeper platform experience.",
        structuredFeedback: null,
      },
    ];
    const claim = vi
      .fn<StrategyFeedbackReviewWorkerStore["claimStrategyFeedbackReview"]>()
      .mockResolvedValue({
        claimToken: id(2),
        generation: 1,
        input: {
          baseContent,
          completionRevisionId: id(3),
          feedbackInputs,
          reviewId: id(4),
          roleId: id(5),
          sourcingRunId: id(6),
          strategyVersionId: id(7),
        },
        metadata: {
          maximumOutputTokens: 4_000,
          model: "gpt-5-mini",
          promptSchemaHash: "c".repeat(64),
          promptTemplate: "Use only the exact feedback corpus.",
          timeoutMilliseconds: 30_000,
        },
        outcome: "claimed",
      });
    const generate = vi
      .fn<StrategyFeedbackReviewAgent["generate"]>()
      .mockResolvedValue({
        output: {
          afterState: baseContent,
          changedBlocks: [],
          reason: "Keep the reviewed Strategy unchanged.",
          schemaVersion: 1,
          sourceFeedbackEventIds: [id(1)],
          warnings: [],
        },
        status: "succeeded",
        usage: { estimatedCostMilliUsd: 0, inputTokens: 10, outputTokens: 5 },
      });
    const settle = vi
      .fn<StrategyFeedbackReviewWorkerStore["settleStrategyFeedbackReview"]>()
      .mockResolvedValue({ outcome: "no_change" });
    await expect(
      generateStrategyFeedbackReview(
        {
          agent: { generate },
          store: {
            claimStrategyFeedbackReview: claim,
            deadLetterStrategyFeedbackReview: vi.fn(),
            settleStrategyFeedbackReview: settle,
          },
        },
        {
          correlationId: id(8),
          outboxEventId: id(9),
          reviewId: id(4),
          workflowRunId: "workflow-1",
        },
        { claimToken: () => id(2) },
      ),
    ).resolves.toEqual({ outcome: "no_change" });
    expect(generate).toHaveBeenCalledOnce();
    expect(claim).toHaveBeenCalledWith(
      expect.objectContaining({ leaseSeconds: 240 }),
    );
    expect(generate.mock.calls[0]?.[1]).toMatchObject({
      maximumOutputTokens: 4_000,
      timeoutMilliseconds: 30_000,
    });
    expect(settle).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: null, reviewId: id(4) }),
    );

    // A pinned deadline the claim cannot outlive fails closed before a call.
    generate.mockClear();
    settle.mockClear();
    settle.mockResolvedValueOnce({ outcome: "failed" });
    const claimed = await claim.getMockImplementation()!({} as never);
    claim.mockResolvedValueOnce({
      ...claimed,
      metadata: {
        ...(claimed as { metadata: object }).metadata,
        maximumOutputTokens: 16_000,
        timeoutMilliseconds: 240_000,
      },
    } as never);
    await expect(
      generateStrategyFeedbackReview(
        {
          agent: { generate },
          store: {
            claimStrategyFeedbackReview: claim,
            deadLetterStrategyFeedbackReview: vi.fn(),
            settleStrategyFeedbackReview: settle,
          },
        },
        {
          correlationId: id(8),
          outboxEventId: id(9),
          reviewId: id(4),
          workflowRunId: "workflow-1",
        },
        { claimToken: () => id(2) },
      ),
    ).resolves.toEqual({ outcome: "failed" });
    expect(generate).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "configuration_unavailable",
        output: null,
        usage: null,
      }),
    );
  });
});
