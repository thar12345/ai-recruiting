import { describe, expect, it, vi } from "vitest";

import { createStrategyGenerationRefinementRepository } from "../src/strategy-generation-refinement-repository.ts";
import type { StrategyGenerationQueryExecutor } from "../src/strategy-generation-repository.ts";

const id = (n: number) =>
  `a5220000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = "c".repeat(64);

function executor(result: unknown) {
  return vi
    .fn<StrategyGenerationQueryExecutor>()
    .mockResolvedValue([{ result }]);
}

describe("Strategy generation refinement repository", () => {
  it("reads the content-free refinement position", async () => {
    const execute = executor({
      outcome: "current",
      refinementCycle: 1,
      iteration: 1,
      executionAttemptNumber: 2,
      aiRunId: id(3),
      aiRunStatus: "processing",
      candidateId: null,
      candidateStatus: null,
    });
    const state = await createStrategyGenerationRefinementRepository(
      execute,
    ).loadStrategyGenerationRefinement({ claimToken: id(2), jobId: id(1) });
    expect(state).toEqual({
      aiRunId: id(3),
      aiRunStatus: "processing",
      candidateId: null,
      candidateStatus: null,
      executionAttemptNumber: 2,
      iteration: 1,
      outcome: "current",
      refinementCycle: 1,
    });
    const [sql, ...parameters] = execute.mock.calls[0]!;
    expect(sql.join("?")).toContain(
      "private.load_strategy_generation_refinement",
    );
    expect(parameters).toEqual([id(1), id(2)]);
  });

  it("refuses a position whose candidate and status disagree", async () => {
    const repository = createStrategyGenerationRefinementRepository(
      executor({
        outcome: "current",
        refinementCycle: 1,
        iteration: 0,
        executionAttemptNumber: 1,
        aiRunId: id(3),
        aiRunStatus: "processing",
        candidateId: id(4),
        candidateStatus: null,
      }),
    );
    await expect(
      repository.loadStrategyGenerationRefinement({
        claimToken: id(2),
        jobId: id(1),
      }),
    ).rejects.toThrow();
  });

  it("records a valid candidate with parameterized content and usage", async () => {
    const execute = executor({
      outcome: "recorded",
      candidateId: id(5),
      iteration: 0,
      refinementCycle: 1,
    });
    const recorded = await createStrategyGenerationRefinementRepository(
      execute,
    ).recordStrategyGenerationCandidate({
      aiRunId: id(3),
      claimToken: id(2),
      contentChecksum: hash,
      errorCode: null,
      groundingChecksum: hash,
      inputTokenCount: 10,
      iteration: 0,
      jobId: id(1),
      output: { schemaVersion: 1 },
      outputTokenCount: 5,
      providerResponseId: "response",
      status: "valid",
      usageMeasurementStatus: "reported",
      validationErrorCode: null,
    });
    expect(recorded).toEqual({
      candidateId: id(5),
      iteration: 0,
      outcome: "recorded",
    });
    const [sql, ...parameters] = execute.mock.calls[0]!;
    expect(sql.join("?")).toContain(
      "private.record_strategy_generation_candidate",
    );
    expect(parameters).toEqual([
      id(1),
      id(2),
      id(3),
      0,
      "valid",
      '{"schemaVersion":1}',
      hash,
      hash,
      10,
      5,
      "reported",
      "response",
      null,
      null,
    ]);
  });

  it("passes a failed regeneration without content", async () => {
    const execute = executor({ outcome: "claim_lost" });
    await expect(
      createStrategyGenerationRefinementRepository(
        execute,
      ).recordStrategyGenerationCandidate({
        aiRunId: id(3),
        claimToken: id(2),
        contentChecksum: null,
        errorCode: "provider_call_ambiguous",
        groundingChecksum: null,
        inputTokenCount: 0,
        iteration: 1,
        jobId: id(1),
        output: null,
        outputTokenCount: 0,
        providerResponseId: null,
        status: "failed",
        usageMeasurementStatus: "unknown",
        validationErrorCode: null,
      }),
    ).resolves.toEqual({ outcome: "claim_lost" });
    expect(execute.mock.calls[0]![6]).toBeNull();
  });

  it("parses an advance into a new execution attempt", async () => {
    const repository = createStrategyGenerationRefinementRepository(
      executor({
        outcome: "advanced",
        aiRunId: id(6),
        executionAttemptNumber: 2,
        iteration: 1,
        refinementCycle: 1,
      }),
    );
    await expect(
      repository.advanceStrategyGenerationRefinement({
        claimToken: id(2),
        correlationId: id(7),
        jobId: id(1),
      }),
    ).resolves.toEqual({
      aiRunId: id(6),
      executionAttemptNumber: 2,
      iteration: 1,
      outcome: "advanced",
    });
    await expect(
      createStrategyGenerationRefinementRepository(
        executor({ outcome: "advanced", aiRunId: id(6) }),
      ).advanceStrategyGenerationRefinement({
        claimToken: id(2),
        correlationId: id(7),
        jobId: id(1),
      }),
    ).rejects.toThrow();
  });

  it("loads a valid candidate and refuses content on a failed one", async () => {
    const valid = {
      outcome: "loaded",
      candidateId: id(5),
      aiRunId: id(3),
      iteration: 0,
      status: "valid",
      output: { schemaVersion: 1 },
      contentChecksum: hash,
      groundingChecksum: hash,
      routeCount: 2,
      inputTokenCount: 10,
      outputTokenCount: 5,
      usageMeasurementStatus: "reported",
      providerResponseId: null,
    };
    const loaded = await createStrategyGenerationRefinementRepository(
      executor(valid),
    ).loadStrategyGenerationCandidate({
      candidateId: id(5),
      claimToken: id(2),
      jobId: id(1),
    });
    expect(loaded).toMatchObject({
      candidate: { routeCount: 2, status: "valid" },
      outcome: "loaded",
    });
    await expect(
      createStrategyGenerationRefinementRepository(
        executor({ ...valid, status: "failed" }),
      ).loadStrategyGenerationCandidate({
        candidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
      }),
    ).rejects.toThrow();
  });

  it("admits a candidate route probe with exact identifiers", async () => {
    const execute = executor({
      outcome: "admitted",
      probeId: id(8),
      attemptId: id(9),
      claimToken: id(10),
      requestHash: hash,
    });
    const admission = await createStrategyGenerationRefinementRepository(
      execute,
    ).admitStrategyCandidatePoolProbe({
      asOfDateUtc: "2026-09-12",
      candidateId: id(5),
      claimToken: id(10),
      compilerId: "strategy-crustdata-compiler-v3",
      correlationId: id(7),
      filterHash: hash,
      jobClaimToken: id(2),
      jobId: id(1),
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
      requestHash: hash,
      routeId: "core_ic",
    });
    expect(admission.outcome).toBe("admitted");
    const [sql, ...parameters] = execute.mock.calls[0]!;
    expect(sql.join("?")).toContain(
      "private.admit_strategy_candidate_pool_probe",
    );
    expect(parameters).toEqual([
      id(1),
      id(2),
      id(5),
      "core_ic",
      "2026-09-12",
      "strategy-crustdata-compiler-v3",
      "crust-person-search-2025-11-01.strategy-filters-v3",
      hash,
      hash,
      id(10),
      id(7),
    ]);
  });

  it("returns route evidence only in the requested route order", async () => {
    const routes = [
      { requestHash: hash, routeId: "core_ic" },
      { requestHash: "d".repeat(64), routeId: "movers" },
    ];
    const repository = createStrategyGenerationRefinementRepository(
      executor({
        outcome: "loaded",
        routes: [
          { routeId: "core_ic", totalCount: 60_001 },
          { routeId: "movers", totalCount: null },
        ],
      }),
    );
    await expect(
      repository.loadStrategyCandidatePoolEvidence({
        candidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
        routes,
      }),
    ).resolves.toEqual({
      outcome: "loaded",
      routes: [
        { routeId: "core_ic", totalCount: 60_001 },
        { routeId: "movers", totalCount: null },
      ],
    });
    await expect(
      createStrategyGenerationRefinementRepository(
        executor({
          outcome: "loaded",
          routes: [
            { routeId: "movers", totalCount: 1 },
            { routeId: "core_ic", totalCount: 1 },
          ],
        }),
      ).loadStrategyCandidatePoolEvidence({
        candidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
        routes,
      }),
    ).rejects.toThrow();
  });

  it("records route pool states from exact request identities", async () => {
    const routes = [
      { requestHash: hash, routeId: "new_york" },
      { requestHash: "d".repeat(64), routeId: "connecticut" },
    ];
    const execute = executor({
      outcome: "recorded",
      routes: [
        { poolState: "measured", routeId: "new_york", totalCount: 56_643 },
        { poolState: "unmeasured", routeId: "connecticut", totalCount: null },
      ],
    });
    await expect(
      createStrategyGenerationRefinementRepository(
        execute,
      ).recordStrategyGenerationRoutePools({
        candidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
        routes,
      }),
    ).resolves.toEqual({
      outcome: "recorded",
      routes: [
        { poolState: "measured", routeId: "new_york", totalCount: 56_643 },
        { poolState: "unmeasured", routeId: "connecticut", totalCount: null },
      ],
    });
    const [sql, ...parameters] = execute.mock.calls[0]!;
    expect(sql.join("?")).toContain(
      "private.record_strategy_generation_route_pools",
    );
    expect(parameters).toEqual([id(1), id(2), id(5), JSON.stringify(routes)]);
  });

  it.each([
    [
      "a measured route without a count",
      [
        { poolState: "measured", routeId: "new_york", totalCount: null },
        { poolState: "unmeasured", routeId: "connecticut", totalCount: null },
      ],
    ],
    [
      "an unmeasured route with a count",
      [
        { poolState: "measured", routeId: "new_york", totalCount: 1 },
        { poolState: "unmeasured", routeId: "connecticut", totalCount: 3 },
      ],
    ],
    [
      "routes out of order",
      [
        { poolState: "unmeasured", routeId: "connecticut", totalCount: null },
        { poolState: "measured", routeId: "new_york", totalCount: 1 },
      ],
    ],
  ])("refuses recorded route pools with %s", async (_label, recorded) => {
    await expect(
      createStrategyGenerationRefinementRepository(
        executor({ outcome: "recorded", routes: recorded }),
      ).recordStrategyGenerationRoutePools({
        candidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
        routes: [
          { requestHash: hash, routeId: "new_york" },
          { requestHash: "d".repeat(64), routeId: "connecticut" },
        ],
      }),
    ).rejects.toThrow();
  });

  it("passes closed route pool refusals and refuses a malformed request before SQL", async () => {
    await expect(
      createStrategyGenerationRefinementRepository(
        executor({ outcome: "claim_lost" }),
      ).recordStrategyGenerationRoutePools({
        candidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
        routes: [{ requestHash: hash, routeId: null }],
      }),
    ).resolves.toEqual({ outcome: "claim_lost" });
    const execute = executor({ outcome: "not_found" });
    await expect(
      createStrategyGenerationRefinementRepository(
        execute,
      ).recordStrategyGenerationRoutePools({
        candidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
        routes: [{ requestHash: "not-a-hash", routeId: null }],
      }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it("parses supersession counts and closed refusals", async () => {
    await expect(
      createStrategyGenerationRefinementRepository(
        executor({ outcome: "superseded", supersededCount: 2 }),
      ).supersedeStrategyGenerationCandidates({
        acceptedCandidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
      }),
    ).resolves.toEqual({ outcome: "superseded", supersededCount: 2 });
    await expect(
      createStrategyGenerationRefinementRepository(
        executor({ outcome: "not_found", extra: true }),
      ).supersedeStrategyGenerationCandidates({
        acceptedCandidateId: id(5),
        claimToken: id(2),
        jobId: id(1),
      }),
    ).rejects.toThrow();
  });
});
