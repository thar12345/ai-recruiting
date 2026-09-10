import { describe, expect, it, vi } from "vitest";
import { createStrategyIndexedPreflightRepository } from "../src/strategy-indexed-preflight-repository.ts";
import type { StrategyExecutionQueryExecutor } from "../src/strategy-execution-repository.ts";
const id = (n: number) =>
  `a5150000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const input = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  strategyVersionId: id(4),
  claimToken: id(5),
  correlationId: id(6),
};
describe("private indexed preflight repository", () => {
  it("uses the protected worker admission with parameterized Member pair and exact version", async () => {
    const execute = vi.fn<StrategyExecutionQueryExecutor>().mockResolvedValue([
      {
        result: {
          outcome: "admitted",
          checkId: id(7),
          claimToken: id(5),
          field: "current_company_type",
          requestedValue: "public",
        },
      },
    ]);
    expect(
      (
        await createStrategyIndexedPreflightRepository(
          execute,
        ).admitStrategyIndexedPreflight(input)
      ).outcome,
    ).toBe("admitted");
    const [sql, ...parameters] = execute.mock.calls[0]!;
    expect(sql.join("?")).toContain("private.admit_strategy_indexed_preflight");
    expect(parameters).toEqual([id(1), id(2), id(3), id(4), id(5), id(6)]);
  });
  it.each([
    [{ result: { outcome: "admitted", field: "invented" } }],
    [{ result: { outcome: "complete" }, extra: "private" }],
    [],
  ])("rejects malformed database evidence", async (rows) => {
    const execute = vi
      .fn<StrategyExecutionQueryExecutor>()
      .mockResolvedValue(rows);
    await expect(
      createStrategyIndexedPreflightRepository(
        execute,
      ).admitStrategyIndexedPreflight(input),
    ).rejects.toThrow();
  });
  it("settles only the exact private claim and bounded observation", async () => {
    const execute = vi
      .fn<StrategyExecutionQueryExecutor>()
      .mockResolvedValue([{ result: "recorded" }]);
    const observation = {
      outcome: "unverified" as const,
      suggestions: [],
      creditsUsedMilli: null,
      retryAfterMs: null,
    };
    expect(
      await createStrategyIndexedPreflightRepository(
        execute,
      ).settleStrategyIndexedPreflight({
        checkId: id(7),
        claimToken: id(5),
        observation,
      }),
    ).toBe("recorded");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      id(7),
      id(5),
      JSON.stringify(observation),
    ]);
  });
});
