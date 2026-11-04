import { describe, expect, it, vi } from "vitest";

import {
  createSourcingStatusRepository,
  type SourcingStatusQueryExecutor,
} from "../src/sourcing-status-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  roleId: "33333333-3333-4333-8333-333333333333",
  strategyId: "44444444-4444-4444-8444-444444444444",
  runId: "55555555-5555-4555-8555-555555555555",
  activeRunId: "66666666-6666-4666-8666-666666666666",
  turnId: "77777777-7777-4777-8777-777777777777",
  versionId: "88888888-8888-4888-8888-888888888888",
  jobId: "99999999-9999-4999-8999-999999999999",
};
const safeError = "The sourcing status is unavailable.";
const actor = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
});
const query = Object.freeze({
  roleId: ids.roleId,
  runId: ids.runId,
  strategyId: ids.strategyId,
});
const bareQuery = Object.freeze({
  roleId: ids.roleId,
  runId: null,
  strategyId: null,
});
const updatedAt = new Date("2026-10-14T12:00:00.000Z");
const completedAt = new Date("2026-10-14T11:00:00.000Z");

function repository(rows: unknown) {
  const execute = vi.fn<SourcingStatusQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingStatusRepository(execute, () => new Error(safeError)),
  };
}

const emptyRow = {
  activeRunId: null,
  activeRunSource: null,
  activeRunStatus: null,
  otherThreadTurnActive: null,
  outcome: "actor_forbidden",
  runCompletedAt: null,
  runEligibleCount: null,
  runEvaluationJobId: null,
  runHiddenCount: null,
  runId: null,
  runMatchCount: null,
  runNearMissCount: null,
  runPendingJudgementCount: null,
  runPersistedRescoreBatches: null,
  runScoredCount: null,
  runStatus: null,
  threadRunCostCapMicroUsd: null,
  threadRunCostMicroUsd: null,
  threadRunId: null,
  threadRunMatchCount: null,
  threadRunNearMissCount: null,
  threadRunNotRecheckedCount: null,
  threadRunPendingJudgementCount: null,
  threadRunPersistedPages: null,
  threadRunPoolTotalCount: null,
  threadRunProvider: null,
  threadRunQueryVariantCap: null,
  threadRunRecheckedCount: null,
  threadRunScannedCount: null,
  threadRunSource: null,
  threadRunStatus: null,
  viewedThreadCurrentVersionId: null,
  viewedTurnId: null,
  viewedTurnProgressDetail: null,
  viewedTurnProgressLabel: null,
  viewedTurnStatus: null,
  viewedTurnUpdatedAt: null,
};
const loadedRow = {
  ...emptyRow,
  activeRunId: ids.activeRunId,
  activeRunSource: "exa_search",
  activeRunStatus: "running",
  otherThreadTurnActive: true,
  outcome: "loaded",
  runCompletedAt: completedAt,
  runEligibleCount: 10,
  runEvaluationJobId: ids.jobId,
  runHiddenCount: 2,
  runId: ids.runId,
  runMatchCount: 5,
  runNearMissCount: 3,
  runPendingJudgementCount: 3,
  runPersistedRescoreBatches: 1,
  runScoredCount: 7,
  runStatus: "evaluating",
  threadRunCostCapMicroUsd: 2_500_000n,
  threadRunCostMicroUsd: 97_000n,
  threadRunId: ids.activeRunId,
  threadRunMatchCount: 7,
  threadRunNearMissCount: 3,
  threadRunNotRecheckedCount: null,
  threadRunPendingJudgementCount: 0,
  threadRunPersistedPages: 2,
  threadRunPoolTotalCount: 900,
  threadRunProvider: "exa_search",
  threadRunQueryVariantCap: 3,
  threadRunRecheckedCount: null,
  threadRunScannedCount: 40,
  threadRunSource: "exa_search",
  threadRunStatus: "running",
  viewedThreadCurrentVersionId: ids.versionId,
  viewedTurnId: ids.turnId,
  viewedTurnProgressDetail: "ramp",
  viewedTurnProgressLabel: "looking_up",
  viewedTurnStatus: "processing",
  viewedTurnUpdatedAt: updatedAt,
};
const bareLoadedRow = {
  ...emptyRow,
  otherThreadTurnActive: false,
  outcome: "loaded",
};

describe("sourcing status repository", () => {
  it("reads one loaded row with the thread and run it was asked for", async () => {
    const { execute, port } = repository([loadedRow]);

    await expect(port.loadSourcingStatus(actor, query)).resolves.toEqual({
      outcome: "loaded",
      status: {
        activeRun: {
          id: ids.activeRunId,
          source: "exa_search",
          status: "running",
        },
        otherThreadTurnActive: true,
        run: {
          completedAt,
          evaluationJobId: ids.jobId,
          id: ids.runId,
          pendingJudgementCount: 3,
          persistedRescoreBatches: 1,
          scoring: {
            eligibleCount: 10,
            hiddenCount: 2,
            matchCount: 5,
            nearMissCount: 3,
            scoredCount: 7,
          },
          status: "evaluating",
        },
        threadRun: {
          costCapMicroUsd: 2_500_000,
          costMicroUsd: 97_000,
          id: ids.activeRunId,
          matchCount: 7,
          nearMissCount: 3,
          notRecheckedCount: null,
          pendingJudgementCount: 0,
          persistedPages: 2,
          poolTotalCount: 900,
          recheckedCount: null,
          scannedCount: 40,
          source: "exa_search",
          status: "running",
        },
        viewedThreadCurrentVersionId: ids.versionId,
        viewedTurn: {
          id: ids.turnId,
          progressDetail: "ramp",
          progressLabel: "looking_up",
          status: "processing",
          updatedAt,
        },
      },
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      ids.strategyId,
      ids.runId,
    ]);
  });

  it("reads the v2 door, not the v1 one", async () => {
    const { execute, port } = repository([loadedRow]);
    await port.loadSourcingStatus(actor, query);
    const sql = execute.mock.calls[0]![0].join("?");
    expect(sql).toContain("private.load_sourcing_status_v2(");
    expect(sql).not.toContain("private.load_sourcing_status(");
  });

  it("reads a bare row when no thread or run was named", async () => {
    const { execute, port } = repository([bareLoadedRow]);

    await expect(port.loadSourcingStatus(actor, bareQuery)).resolves.toEqual({
      outcome: "loaded",
      status: {
        activeRun: null,
        otherThreadTurnActive: false,
        run: null,
        threadRun: null,
        viewedThreadCurrentVersionId: null,
        viewedTurn: null,
      },
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      null,
      null,
    ]);
  });

  it("reads the v2 door and reports a Crust search's cost as zero with no cap", async () => {
    const { execute, port } = repository([
      {
        ...bareLoadedRow,
        threadRunCostCapMicroUsd: null,
        threadRunCostMicroUsd: 0,
        threadRunId: ids.activeRunId,
        threadRunMatchCount: 1,
        threadRunNearMissCount: 1,
        threadRunPendingJudgementCount: 0,
        threadRunPersistedPages: 1,
        threadRunProvider: "crust_search",
        threadRunScannedCount: 100,
        threadRunSource: "crust_search",
        threadRunStatus: "running",
        viewedThreadCurrentVersionId: ids.versionId,
      },
    ]);
    const result = await port.loadSourcingStatus(actor, {
      ...bareQuery,
      strategyId: ids.strategyId,
    });
    expect(result).toMatchObject({
      status: {
        threadRun: {
          costCapMicroUsd: null,
          costMicroUsd: 0,
          source: "crust_search",
        },
      },
    });
    expect(
      String((execute.mock.calls[0]![0] as readonly string[]).join("?")),
    ).toContain("private.load_sourcing_status_v2(");
  });

  it("keeps a run without a completion time or job", async () => {
    const { port } = repository([
      {
        ...bareLoadedRow,
        runCompletedAt: null,
        runEvaluationJobId: null,
        runId: ids.runId,
        runPendingJudgementCount: 0,
        runPersistedRescoreBatches: 0,
        runStatus: "running",
      },
    ]);

    const result = await port.loadSourcingStatus(actor, {
      ...bareQuery,
      runId: ids.runId,
    });

    expect(result).toMatchObject({
      outcome: "loaded",
      status: {
        run: { completedAt: null, evaluationJobId: null, status: "running" },
      },
    });
  });

  it("keeps a rescore's rechecked people and a scan's null pool", async () => {
    const { port } = repository([
      {
        ...bareLoadedRow,
        threadRunCostCapMicroUsd: null,
        threadRunCostMicroUsd: 0n,
        threadRunId: ids.activeRunId,
        threadRunMatchCount: 1,
        threadRunNearMissCount: 1,
        threadRunNotRecheckedCount: 4,
        threadRunPendingJudgementCount: 0,
        threadRunPersistedPages: 0,
        threadRunPoolTotalCount: null,
        threadRunProvider: "crust_search",
        threadRunQueryVariantCap: null,
        threadRunRecheckedCount: 6,
        threadRunScannedCount: null,
        threadRunSource: "crust_search",
        threadRunStatus: "running",
        viewedThreadCurrentVersionId: ids.versionId,
      },
    ]);

    const result = await port.loadSourcingStatus(actor, {
      ...bareQuery,
      strategyId: ids.strategyId,
    });

    expect(result).toMatchObject({
      status: {
        threadRun: {
          notRecheckedCount: 4,
          poolTotalCount: null,
          recheckedCount: 6,
          scannedCount: null,
          costCapMicroUsd: null,
          costMicroUsd: 0,
          source: "crust_search",
        },
      },
    });
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "thread_not_found",
    "run_not_found",
  ])("returns the %s refusal and nothing else", async (outcome) => {
    const { port } = repository([{ ...emptyRow, outcome }]);

    await expect(port.loadSourcingStatus(actor, query)).resolves.toEqual({
      outcome,
    });
  });

  it("answers an identifier that is not a UUID without a query", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.loadSourcingStatus(actor, { ...query, roleId: "nope" }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    await expect(
      port.loadSourcingStatus(actor, { ...query, strategyId: "nope" }),
    ).resolves.toEqual({ outcome: "thread_not_found" });
    await expect(
      port.loadSourcingStatus(actor, { ...query, runId: "nope" }),
    ).resolves.toEqual({ outcome: "run_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a malformed actor without a query", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.loadSourcingStatus({ ...actor, actorMemberId: "" }, query),
    ).rejects.toThrow(safeError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["two rows", [loadedRow, loadedRow]],
    ["a non-array result", { rows: [loadedRow] }],
    ["an unknown outcome", [{ ...loadedRow, outcome: "stale" }]],
    ["a missing key", [{ ...loadedRow, runId: undefined }]],
    ["an extra key", [{ ...loadedRow, personName: "Pat" }]],
    ["a refusal that carries data", [{ ...emptyRow, runStatus: "running" }]],
    ["a bad active run identifier", [{ ...loadedRow, activeRunId: "x" }]],
    [
      "an active run without a status",
      [{ ...loadedRow, activeRunStatus: null }],
    ],
    ["a status without an active run", [{ ...loadedRow, activeRunId: null }]],
    ["a non-boolean flag", [{ ...loadedRow, otherThreadTurnActive: "yes" }]],
    ["an unknown turn status", [{ ...loadedRow, viewedTurnStatus: "failed" }]],
    ["a turn field without a turn", [{ ...loadedRow, viewedTurnId: null }]],
    [
      "a turn time that is not a date",
      [{ ...loadedRow, viewedTurnUpdatedAt: "now" }],
    ],
    ["a negative count", [{ ...loadedRow, runPendingJudgementCount: -1 }]],
    ["a fractional count", [{ ...loadedRow, runPersistedRescoreBatches: 1.5 }]],
    ["a run field without a run", [{ ...loadedRow, runId: null }]],
    ["a search field without a search", [{ ...loadedRow, threadRunId: null }]],
    [
      "a cost without a search",
      [{ ...bareLoadedRow, threadRunCostMicroUsd: 5 }],
    ],
    [
      "a search with an unknown source",
      [{ ...loadedRow, threadRunSource: "x" }],
    ],
    [
      "a search with a negative cost",
      [{ ...loadedRow, threadRunCostMicroUsd: -1 }],
    ],
    ["a search without its status", [{ ...loadedRow, threadRunStatus: null }]],
    ["a search without its source", [{ ...loadedRow, threadRunSource: null }]],
    [
      "a search whose provider is not its source",
      [{ ...loadedRow, threadRunProvider: "crust_search" }],
    ],
    ["a cost without a search", [{ ...loadedRow, threadRunId: null }]],
    [
      "an active run without its source",
      [{ ...loadedRow, activeRunSource: null }],
    ],
    [
      "a source for an active run that does not exist",
      [{ ...loadedRow, activeRunId: null, activeRunStatus: null }],
    ],
    [
      "an active run source outside the search set",
      [{ ...loadedRow, activeRunSource: "linkedin_url_import" }],
    ],
    ["a negative search count", [{ ...loadedRow, threadRunScannedCount: -1 }]],
    [
      "scoring figures on a run that is not evaluating",
      [{ ...loadedRow, runStatus: "completed" }],
    ],
    [
      "an evaluating run without its scoring figures",
      [
        {
          ...loadedRow,
          runEligibleCount: null,
          runHiddenCount: null,
          runMatchCount: null,
          runNearMissCount: null,
          runScoredCount: null,
        },
      ],
    ],
    ["partial scoring figures", [{ ...loadedRow, runHiddenCount: null }]],
    [
      "a run other than the one asked for",
      [{ ...loadedRow, runId: ids.activeRunId }],
    ],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.loadSourcingStatus(actor, query)).rejects.toThrow(
      safeError,
    );
  });

  it("fails closed when a run came back that was not asked for", async () => {
    const { port } = repository([loadedRow]);

    await expect(
      port.loadSourcingStatus(actor, { ...query, runId: null }),
    ).rejects.toThrow(safeError);
  });

  it("fails closed when a search came back for no thread", async () => {
    const { port } = repository([
      {
        ...bareLoadedRow,
        threadRunCostCapMicroUsd: null,
        threadRunCostMicroUsd: 0n,
        threadRunId: ids.activeRunId,
        threadRunPendingJudgementCount: 0,
        threadRunPersistedPages: 0,
        threadRunProvider: "exa_search",
        threadRunSource: "exa_search",
        threadRunStatus: "running",
      },
    ]);

    await expect(port.loadSourcingStatus(actor, bareQuery)).rejects.toThrow(
      safeError,
    );
  });

  it("fails closed when a thread came back that was not asked for", async () => {
    const { port } = repository([
      { ...bareLoadedRow, viewedThreadCurrentVersionId: ids.versionId },
    ]);

    await expect(port.loadSourcingStatus(actor, bareQuery)).rejects.toThrow(
      safeError,
    );
  });

  it("maps a database failure to the safe error without its message", async () => {
    const execute = vi
      .fn<SourcingStatusQueryExecutor>()
      .mockRejectedValue(new Error("connection reset by 10.0.0.1"));
    const port = createSourcingStatusRepository(
      execute,
      () => new Error(safeError),
    );

    await expect(port.loadSourcingStatus(actor, query)).rejects.toThrow(
      safeError,
    );
  });
});
