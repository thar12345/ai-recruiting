import { strategyPromptTemplateMaximumCodePoints } from "@provena/application";
import { describe, expect, it, vi } from "vitest";

import {
  createStrategyExpansionRepository,
  type StrategyExpansionQueryExecutor,
} from "../src/strategy-expansion-repository.js";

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

describe("Strategy expansion claim", () => {
  it("hands a Filters V3 base to the agent instead of failing the claim", async () => {
    const execute = vi.fn<StrategyExpansionQueryExecutor>().mockResolvedValue([
      {
        result: {
          claimToken: "00000000-0000-4000-8000-000000000201",
          generation: 1,
          input: {
            aggregates: {
              eligibleCount: 3,
              excludedDuplicateCount: 0,
              excludedIdentityConflictCount: 0,
              excludedRecentContactCount: 0,
              excludedSuppressedCount: 0,
              medianEvidenceCoverage: 0.75,
              qualifiedCount: 2,
              returnedCount: 3,
              tier1Count: 1,
              tier2Count: 1,
              tier3Count: 1,
            },
            baseContent: filtersV3BaseContent,
            companyBrain: {},
            completionRevisionId: "00000000-0000-4000-8000-000000000202",
            countsChecksum: "a".repeat(64),
            proposalId: "00000000-0000-4000-8000-000000000203",
            roleBrain: {},
            roleId: "00000000-0000-4000-8000-000000000204",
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
    const claim = await createStrategyExpansionRepository(
      execute,
    ).claimStrategyExpansion({
      claimToken: "00000000-0000-4000-8000-000000000201",
      correlationId: "00000000-0000-4000-8000-000000000207",
      leaseSeconds: 120,
      outboxEventId: "00000000-0000-4000-8000-000000000208",
      proposalId: "00000000-0000-4000-8000-000000000203",
      workflowRunId: "synthetic-run",
    });
    expect(claim.outcome).toBe("claimed");
    if (claim.outcome !== "claimed") return;
    expect(claim.input.baseContent.filters.schemaVersion).toBe(3);
    expect(claim.metadata).toMatchObject({
      maximumOutputTokens: 16000,
      timeoutMilliseconds: 150000,
    });

    // A claim without the pinned deadline, or with a template the loader
    // refuses, fails its claim with a closed cause, never a silently assumed
    // limit or an error that holds the lease.
    const [row] = await execute.mock.results[0]!.value;
    const claimAgain = (claimed: unknown) => {
      execute.mockResolvedValueOnce([claimed] as never);
      return createStrategyExpansionRepository(execute).claimStrategyExpansion({
        claimToken: "00000000-0000-4000-8000-000000000201",
        correlationId: "00000000-0000-4000-8000-000000000207",
        leaseSeconds: 240,
        outboxEventId: "00000000-0000-4000-8000-000000000208",
        proposalId: "00000000-0000-4000-8000-000000000203",
        workflowRunId: "synthetic-run",
      });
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

    const unclaimable = structuredClone(row) as {
      result: Record<string, unknown>;
    };
    unclaimable.result.claimToken = "not-a-claim-token";
    await expect(claimAgain(unclaimable)).rejects.toThrow();
  });
});

describe("Strategy expansion usage settlement", () => {
  it.each([
    { usage: null, expected: [null, null, null] },
    {
      usage: { inputTokens: 100, outputTokens: 50, estimatedCostMilliUsd: 7 },
      expected: [100, 50, 7],
    },
  ])(
    "preserves reported or unknown provider usage",
    async ({ usage, expected }) => {
      const execute = vi
        .fn<StrategyExpansionQueryExecutor>()
        .mockResolvedValue([
          { result: { schemaVersion: 1, outcome: "failed" } },
        ]);
      await createStrategyExpansionRepository(execute).settleStrategyExpansion({
        claimToken: "00000000-0000-4000-8000-000000000101",
        correlationId: "00000000-0000-4000-8000-000000000102",
        errorCode: "provider_timeout",
        generation: 1,
        output: null,
        proposalId: "00000000-0000-4000-8000-000000000103",
        usage,
      });
      expect(execute.mock.calls[0]?.slice(6, 9)).toEqual(expected);
    },
  );
});
