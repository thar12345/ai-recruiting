import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { strategyFeedbackReviewProviderOutputJsonSchema } from "@provena/contracts";

import { createOpenAIStrategyFeedbackReviewAgentFromSender } from "../../src/strategy/openai-strategy-feedback-review.ts";
import { openAIResponse } from "./openai-support.ts";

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
          value: "VP Engineering",
        },
      ],
      id: "root",
      kind: "all" as const,
    },
    schemaVersion: 2 as const,
  },
};
const input = {
  baseContent,
  completionRevisionId: id(1),
  feedbackInputs: [
    {
      feedbackEventId: id(2),
      kind: "cpl_rejection" as const,
      occurredAt: "2026-09-09T12:00:00.000Z",
      reasonCode: null,
      reasonText: "Broaden the equivalent-title route.",
      structuredFeedback: null,
    },
  ],
  reviewId: id(3),
  roleId: id(4),
  sourcingRunId: id(5),
  strategyVersionId: id(6),
};
const output = {
  afterState: baseContent,
  changedBlocks: [],
  reason: "Keep the exact reviewed Strategy unchanged.",
  schemaVersion: 1 as const,
  sourceFeedbackEventIds: [id(2)],
  warnings: [],
};
const metadata = {
  maximumOutputTokens: 4_000,
  model: "gpt-5.6-terra",
  promptTemplate: "Return one complete bounded after-state.",
  timeoutMilliseconds: 30_000,
};

describe("OpenAI Strategy feedback review adapter", () => {
  it("sends one strict tool-free request with no storage or SDK retries", async () => {
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse(output)),
    };
    await expect(
      createOpenAIStrategyFeedbackReviewAgentFromSender(sender).generate(
        input,
        metadata,
      ),
    ).resolves.toEqual({
      output,
      status: "succeeded",
      usage: { estimatedCostMilliUsd: 0, inputTokens: 31, outputTokens: 47 },
    });
    expect(sender.create).toHaveBeenCalledWith(
      expect.objectContaining({
        background: false,
        input: expect.any(String),
        store: false,
        stream: false,
        text: {
          format: {
            name: "strategy_feedback_review_v1",
            schema: strategyFeedbackReviewProviderOutputJsonSchema,
            strict: true,
            type: "json_schema",
          },
        },
        tool_choice: "none",
        tools: [],
      }),
      { maxRetries: 0, signal: expect.any(AbortSignal), timeout: 30_000 },
    );
    expect(JSON.parse(sender.create.mock.calls[0]![0].input)).toEqual(input);
  });

  it("maps malformed output and private provider detail to closed failures", async () => {
    await expect(
      createOpenAIStrategyFeedbackReviewAgentFromSender({
        create: vi
          .fn()
          .mockResolvedValue(openAIResponse({ changedBlocks: [] })),
      }).generate(input, metadata),
    ).resolves.toEqual({ errorCode: "invalid_output", status: "failed" });
    const result = await createOpenAIStrategyFeedbackReviewAgentFromSender({
      create: vi.fn().mockRejectedValue("private provider detail"),
    }).generate(input, metadata);
    expect(result).toEqual({
      errorCode: "unknown_provider_failure",
      status: "failed",
    });
    expect(JSON.stringify(result)).not.toContain("private provider detail");
  });
});
