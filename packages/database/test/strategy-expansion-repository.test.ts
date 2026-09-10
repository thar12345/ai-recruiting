import { describe, expect, it, vi } from "vitest";

import {
  createStrategyExpansionRepository,
  type StrategyExpansionQueryExecutor,
} from "../src/strategy-expansion-repository.js";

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
