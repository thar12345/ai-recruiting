import { describe, expect, it, vi } from "vitest";
import { createStrategyPoolProbeRepository } from "../src/strategy-pool-probe-repository.ts";
import { createStrategyRetrievalBoundaryRepository } from "../src/strategy-retrieval-boundary-repository.ts";
import type { StrategyExecutionQueryExecutor } from "../src/strategy-execution-repository.ts";

const id = (n: number) =>
  `a5160000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = "a".repeat(64);
const request = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  strategyVersionId: id(4),
  correlationId: id(5),
};

describe("Strategy pool probe repository", () => {
  it("passes identifiers only to the worker basis read and validates its shape", async () => {
    const execute = vi.fn<StrategyExecutionQueryExecutor>().mockResolvedValue([
      {
        result: {
          outcome: "ready",
          asOfDateUtc: "2026-09-11",
          filtersSchemaVersion: 3,
          mappingContractId:
            "crust-person-search-2025-11-01.strategy-filters-v3",
          filters: { schemaVersion: 3 },
        },
      },
    ]);
    const repository = createStrategyPoolProbeRepository(execute);
    expect((await repository.loadStrategyPoolProbeBasis(request)).outcome).toBe(
      "ready",
    );
    const [sql, ...parameters] = execute.mock.calls[0]!;
    expect(sql.join("?")).toContain("private.load_strategy_pool_probe_basis");
    expect(parameters).toEqual([id(1), id(2), id(3), id(4)]);
  });

  it("admits with the exact compiled identity and parameterized values", async () => {
    const execute = vi.fn<StrategyExecutionQueryExecutor>().mockResolvedValue([
      {
        result: {
          outcome: "admitted",
          probeId: id(7),
          attemptId: id(8),
          claimToken: id(9),
          requestHash: hash,
        },
      },
    ]);
    const admission = await createStrategyPoolProbeRepository(
      execute,
    ).admitStrategyPoolProbe({
      ...request,
      asOfDateUtc: "2026-09-11",
      claimToken: id(9),
      compilerId: "strategy-crustdata-compiler-v3",
      filterHash: hash,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
      requestHash: hash,
      routeId: "core_ic",
    });
    expect(admission.outcome).toBe("admitted");
    const [sql, ...parameters] = execute.mock.calls[0]!;
    expect(sql.join("?")).toContain("private.admit_strategy_pool_probe");
    expect(parameters).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
      "core_ic",
      "2026-09-11",
      "strategy-crustdata-compiler-v3",
      "crust-person-search-2025-11-01.strategy-filters-v3",
      hash,
      hash,
      id(9),
      id(5),
    ]);
  });

  it.each([
    [[{ result: { outcome: "admitted", probeId: id(7) } }]],
    [[{ result: { outcome: "cached", totalCount: -1 } }]],
    [[{ result: { outcome: "waiting" }, extra: true }]],
    [[]],
  ])("rejects malformed admission evidence %#", async (rows) => {
    const execute = vi
      .fn<StrategyExecutionQueryExecutor>()
      .mockResolvedValue(rows);
    await expect(
      createStrategyPoolProbeRepository(execute).admitStrategyPoolProbe({
        ...request,
        asOfDateUtc: "2026-09-11",
        claimToken: id(9),
        compilerId: "strategy-crustdata-compiler-v3",
        filterHash: hash,
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
        requestHash: hash,
        routeId: null,
      }),
    ).rejects.toThrow();
  });

  it("settles only the exact fence with the bounded observation", async () => {
    const execute = vi.fn<StrategyExecutionQueryExecutor>().mockResolvedValue([
      {
        result: {
          outcome: "recorded",
          status: "succeeded",
          totalCount: 12,
          observedAt: "2026-09-11T12:00:00.000Z",
        },
      },
    ]);
    const observation = {
      providerDispatched: true,
      providerOutcome: "accepted" as const,
      totalCount: 12,
      creditsUsedMilli: 30,
      usageOutcome: "known" as const,
      providerRequestId: null,
      providerErrorCode: null,
      retryAfterMs: null,
    };
    expect(
      await createStrategyPoolProbeRepository(execute).settleStrategyPoolProbe({
        attemptId: id(8),
        claimToken: id(9),
        observation,
        probeId: id(7),
      }),
    ).toMatchObject({ outcome: "recorded", totalCount: 12 });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      id(7),
      id(8),
      id(9),
      JSON.stringify(observation),
    ]);
  });
});

describe("Strategy retrieval boundary repository", () => {
  it("reads location coverage through the active-pair protected read", async () => {
    const execute = vi.fn<StrategyExecutionQueryExecutor>().mockResolvedValue([
      {
        result: {
          outcome: "loaded",
          strategyVersionId: id(4),
          locationRuleCovered: true,
        },
      },
    ]);
    const repository = createStrategyRetrievalBoundaryRepository(execute);
    expect(
      await repository.loadStrategyLocationRuleCoverage({
        actorMemberId: id(1),
        actorAuthUserId: id(2),
        roleId: id(3),
      }),
    ).toEqual({
      outcome: "loaded",
      strategyVersionId: id(4),
      locationRuleCovered: true,
    });
    const [sql, ...parameters] = execute.mock.calls[0]!;
    expect(sql.join("?")).toContain(
      "private.load_strategy_location_rule_coverage",
    );
    expect(parameters).toEqual([id(1), id(2), id(3)]);
  });

  it("fails closed on invalid input or malformed evidence", async () => {
    const execute = vi
      .fn<StrategyExecutionQueryExecutor>()
      .mockResolvedValue([{ result: { outcome: "loaded" } }]);
    const repository = createStrategyRetrievalBoundaryRepository(execute);
    await expect(
      repository.loadStrategyLocationRuleCoverage({
        actorMemberId: id(1),
        actorAuthUserId: id(2),
        roleId: id(3),
      }),
    ).rejects.toThrow();
    await expect(
      repository.loadStrategyLocationRuleCoverage({
        actorMemberId: "invalid",
        actorAuthUserId: id(2),
        roleId: id(3),
      }),
    ).rejects.toThrow();
    expect(execute).toHaveBeenCalledOnce();
  });
});
