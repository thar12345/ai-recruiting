import { describe, expect, it, vi } from "vitest";

import { createSourcingRunHardExclusionRepository } from "../src/sourcing-hard-exclusion-repository.js";
import type { StrategyExecutionQueryExecutor } from "../src/strategy-execution-repository.js";

const command = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000901",
  actorMemberId: "00000000-0000-4000-8000-000000000902",
  roleId: "00000000-0000-4000-8000-000000000903",
  sourcingRunId: "00000000-0000-4000-8000-000000000904",
});

const ready = Object.freeze({
  enforcement: "not_checked",
  hardExclusions: [
    {
      description: "Only manages people rather than building.",
      id: "management_only_exclusion",
      label: "Management only",
    },
  ],
  outcome: "ready",
  runId: command.sourcingRunId,
  schemaVersion: 1,
  strategyVersionId: "00000000-0000-4000-8000-000000000905",
});

describe("Sourcing Run hard-exclusion repository", () => {
  it("reads the exact Member-pair-checked Run through the protected function", async () => {
    const execute = vi
      .fn<StrategyExecutionQueryExecutor>()
      .mockResolvedValue([{ result: ready }]);
    await expect(
      createSourcingRunHardExclusionRepository(
        execute,
      ).loadSourcingRunHardExclusions(command),
    ).resolves.toEqual(ready);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_sourcing_run_hard_exclusions(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      command.actorMemberId,
      command.actorAuthUserId,
      command.roleId,
      command.sourcingRunId,
    ]);
  });

  it.each([
    ["an unknown enforcement", { ...ready, enforcement: "scored" }],
    [
      "an invalid exclusion id",
      { ...ready, hardExclusions: [{ ...ready.hardExclusions[0], id: "X" }] },
    ],
    ["an unexpected field", { ...ready, weight: 3 }],
  ])("fails closed on %s", async (_name, result) => {
    const error = new Error("unavailable");
    await expect(
      createSourcingRunHardExclusionRepository(
        vi.fn<StrategyExecutionQueryExecutor>().mockResolvedValue([{ result }]),
        () => error,
      ).loadSourcingRunHardExclusions(command),
    ).rejects.toBe(error);
  });

  it("never queries for a malformed identifier", async () => {
    const execute = vi.fn<StrategyExecutionQueryExecutor>();
    await expect(
      createSourcingRunHardExclusionRepository(
        execute,
      ).loadSourcingRunHardExclusions({ ...command, sourcingRunId: "run" }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
});
