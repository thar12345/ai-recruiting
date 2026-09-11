import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  strategyFeedbackReviewOpenAIJsonSchema,
  strategyFeedbackReviewOpenAIJsonSchemaV3,
} from "../../src/strategy/openai-strategy-schemas.ts";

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
      usage: { estimatedCostMilliUsd: 1, inputTokens: 31, outputTokens: 47 },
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
            schema: strategyFeedbackReviewOpenAIJsonSchema,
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

  it("selects the Filters V3 schema for a V3 base and refuses a version change", async () => {
    const baseV3 = {
      ...baseContent,
      filters: { ...baseContent.filters, schemaVersion: 3 as const },
    };
    const inputV3 = { ...input, baseContent: baseV3 };
    const outputV3 = { ...output, afterState: baseV3 };
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse(outputV3)),
    };
    await expect(
      createOpenAIStrategyFeedbackReviewAgentFromSender(sender).generate(
        inputV3,
        metadata,
      ),
    ).resolves.toMatchObject({ output: outputV3, status: "succeeded" });
    expect(sender.create.mock.calls[0]![0].text?.format).toEqual({
      name: "strategy_feedback_review_filters_v3",
      schema: strategyFeedbackReviewOpenAIJsonSchemaV3,
      strict: true,
      type: "json_schema",
    });
    for (const [base, returned] of [
      [inputV3, output],
      [input, outputV3],
    ] as const) {
      await expect(
        createOpenAIStrategyFeedbackReviewAgentFromSender({
          create: vi.fn().mockResolvedValue(openAIResponse(returned)),
        }).generate(base, metadata),
      ).resolves.toMatchObject({
        errorCode: "invalid_output",
        status: "failed",
      });
    }
  });

  it("maps malformed output and private provider detail to closed failures", async () => {
    await expect(
      createOpenAIStrategyFeedbackReviewAgentFromSender({
        create: vi
          .fn()
          .mockResolvedValue(openAIResponse({ changedBlocks: [] })),
      }).generate(input, metadata),
    ).resolves.toEqual({
      errorCode: "invalid_output",
      status: "failed",
      usage: { estimatedCostMilliUsd: 1, inputTokens: 31, outputTokens: 47 },
    });
    const result = await createOpenAIStrategyFeedbackReviewAgentFromSender({
      create: vi.fn().mockRejectedValue("private provider detail"),
    }).generate(input, metadata);
    expect(result).toEqual({
      errorCode: "unknown_provider_failure",
      status: "failed",
      usage: null,
    });
    expect(JSON.stringify(result)).not.toContain("private provider detail");
  });
  it("preserves unknown usage on valid output and billed usage on a refusal", async () => {
    const settings = {
      maximumOutputTokens: 4000,
      model: "gpt-5-mini",
      promptTemplate: "Return one grounded bounded result.",
      timeoutMilliseconds: 30000,
    };
    const missing = await createOpenAIStrategyFeedbackReviewAgentFromSender({
      create: vi
        .fn()
        .mockResolvedValue(openAIResponse(output, { usage: undefined })),
    }).generate(input, settings);
    expect(missing).toMatchObject({ status: "succeeded", usage: null });
    const refused = await createOpenAIStrategyFeedbackReviewAgentFromSender({
      create: vi
        .fn()
        .mockResolvedValue(openAIResponse(output, { status: "incomplete" })),
    }).generate(input, settings);
    expect(refused).toMatchObject({
      status: "failed",
      usage: { inputTokens: 31, outputTokens: 47, estimatedCostMilliUsd: 1 },
    });
  });
  it("refuses an unbounded envelope or changed output limit before a provider call", async () => {
    const create = vi.fn();
    const adapter = createOpenAIStrategyFeedbackReviewAgentFromSender({
      create,
    });
    await expect(
      adapter.generate(input, {
        maximumOutputTokens: 4001,
        model: "gpt-5-mini",
        promptTemplate: "Bounded result",
        timeoutMilliseconds: 30000,
      }),
    ).resolves.toMatchObject({
      status: "failed",
      errorCode: "configuration_unavailable",
    });
    await expect(
      adapter.generate(input, {
        maximumOutputTokens: 4000,
        model: "gpt-5-mini",
        promptTemplate: "x".repeat(128000),
        timeoutMilliseconds: 30000,
      }),
    ).resolves.toMatchObject({
      status: "failed",
      errorCode: "configuration_unavailable",
    });
    expect(create).not.toHaveBeenCalled();
  });
});
