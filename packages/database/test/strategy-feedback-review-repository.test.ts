import { strategyPromptTemplateMaximumCodePoints } from "@provena/application";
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
              maximumOutputTokens: 16000,
              model: "synthetic-model",
              promptSchemaHash: "c".repeat(64),
              promptTemplate: "Synthetic template.",
              timeoutMilliseconds: 150000,
            },
            outcome: "claimed",
            schemaVersion: 1,
          },
        },
      ]);
    const claimCommand = {
      claimToken: "00000000-0000-4000-8000-000000000201",
      correlationId: "00000000-0000-4000-8000-000000000207",
      leaseSeconds: 240,
      outboxEventId: "00000000-0000-4000-8000-000000000208",
      reviewId: "00000000-0000-4000-8000-000000000203",
      workflowRunId: "synthetic-run",
    };
    const claim =
      await createStrategyFeedbackReviewRepository(
        execute,
      ).claimStrategyFeedbackReview(claimCommand);
    expect(claim.outcome).toBe("claimed");
    if (claim.outcome !== "claimed") return;
    expect(claim.input.baseContent.filters.schemaVersion).toBe(3);
    expect(claim.metadata).toMatchObject({
      maximumOutputTokens: 16000,
      timeoutMilliseconds: 150000,
    });

    // A claim without the pinned deadline, with a template the loader refuses
    // or with a malformed feedback input fails its claim with a closed cause,
    // never a silently assumed limit or an error that holds the lease.
    const [row] = await execute.mock.results[0]!.value;
    const claimAgain = (claimed: unknown) => {
      execute.mockResolvedValueOnce([claimed] as never);
      return createStrategyFeedbackReviewRepository(
        execute,
      ).claimStrategyFeedbackReview(claimCommand);
    };
    const inputInvalid = {
      claimToken: "00000000-0000-4000-8000-000000000201",
      generation: 1,
      outcome: "input_invalid",
    };
    const withoutDeadline = structuredClone(row) as {
      result: { metadata: Record<string, unknown> };
    };
    delete withoutDeadline.result.metadata.timeoutMilliseconds;
    await expect(claimAgain(withoutDeadline)).resolves.toEqual(inputInvalid);

    const withTemplate = (template: string) => {
      const claimed = structuredClone(row) as {
        result: { metadata: Record<string, unknown> };
      };
      claimed.result.metadata.promptTemplate = template;
      return claimAgain(claimed);
    };
    await expect(
      withTemplate("r".repeat(strategyPromptTemplateMaximumCodePoints)),
    ).resolves.toMatchObject({ outcome: "claimed" });
    await expect(
      withTemplate("r".repeat(strategyPromptTemplateMaximumCodePoints + 1)),
    ).resolves.toEqual(inputInvalid);

    const withMalformedFeedback = structuredClone(row) as {
      result: { input: Record<string, unknown> };
    };
    withMalformedFeedback.result.input.feedbackInputs = [{ kind: "unknown" }];
    await expect(claimAgain(withMalformedFeedback)).resolves.toEqual(
      inputInvalid,
    );

    const unclaimable = structuredClone(row) as {
      result: Record<string, unknown>;
    };
    unclaimable.result.claimToken = "not-a-claim-token";
    await expect(claimAgain(unclaimable)).rejects.toThrow();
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
