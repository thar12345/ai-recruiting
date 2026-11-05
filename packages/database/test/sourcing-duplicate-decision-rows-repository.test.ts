import { describe, expect, it, vi } from "vitest";

import {
  createSourcingDuplicateDecisionRowsRepository,
  type SourcingDuplicateDecisionRowsQueryExecutor,
} from "../src/sourcing-duplicate-decision-rows-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  roleId: "33333333-3333-4333-8333-333333333333",
  runId: "44444444-4444-4444-8444-444444444444",
  earlierRunId: "44444444-4444-4444-8444-444444444445",
  resultOne: "55555555-5555-4555-8555-555555555551",
  resultTwo: "55555555-5555-4555-8555-555555555552",
  earlierResult: "66666666-6666-4666-8666-666666666661",
};
const safeError = "The duplicate decision rows are unavailable.";
const command = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  resultIds: Object.freeze([ids.resultOne, ids.resultTwo]),
  roleId: ids.roleId,
  runId: ids.runId,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<SourcingDuplicateDecisionRowsQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingDuplicateDecisionRowsRepository(
      execute,
      () => new Error(safeError),
    ),
  };
}

function named(overrides: Record<string, unknown> = {}) {
  return {
    decisionResultId: ids.earlierResult,
    decisionRunId: ids.earlierRunId,
    resultId: ids.resultOne,
    ...overrides,
  };
}

function envelope(rows: readonly Record<string, unknown>[] = [named()]) {
  return [
    { outcome: "loaded", rowJson: null },
    ...rows.map((row) => ({ outcome: "loaded", rowJson: row })),
  ];
}

describe("createSourcingDuplicateDecisionRowsRepository", () => {
  it("maps each named row and passes the exact id array", async () => {
    const { port, execute } = repository(envelope());
    const result = await port.loadSourcingDuplicateDecisionRows(command);
    expect(result).toEqual({
      outcome: "loaded",
      rows: [
        {
          decisionResultId: ids.earlierResult,
          decisionRunId: ids.earlierRunId,
          resultId: ids.resultOne,
        },
      ],
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    const [query, ...values] = execute.mock.calls[0]!;
    expect(query.join("?")).toContain(
      "private.load_sourcing_duplicate_decision_rows",
    );
    expect(values).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      ids.runId,
      [ids.resultOne, ids.resultTwo],
    ]);
  });

  it("reads a lone marker as a page with no undecided duplicate", async () => {
    const { port } = repository(envelope([]));
    await expect(
      port.loadSourcingDuplicateDecisionRows(command),
    ).resolves.toEqual({ outcome: "loaded", rows: [] });
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "run_not_found",
    "invalid_request",
  ])("returns the %s refusal", async (outcome) => {
    const { port } = repository([{ outcome, rowJson: null }]);
    await expect(
      port.loadSourcingDuplicateDecisionRows(command),
    ).resolves.toEqual({ outcome });
  });

  it("refuses a malformed command without querying", async () => {
    const { port, execute } = repository(envelope());
    await expect(
      port.loadSourcingDuplicateDecisionRows({ ...command, runId: "run" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      port.loadSourcingDuplicateDecisionRows({
        ...command,
        resultIds: Array.from({ length: 101 }, () => ids.resultOne),
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty result", []],
    ["an unknown outcome", [{ outcome: "maybe", rowJson: null }]],
    ["a refusal with rows", [{ outcome: "run_not_found", rowJson: named() }]],
    ["a marker that carries a row", [{ outcome: "loaded", rowJson: named() }]],
    ["an extra query column", [{ outcome: "loaded", rowJson: null, extra: 1 }]],
    ["an extra row key", envelope([{ ...named(), extra: true }])],
    ["a missing row key", envelope([{ resultId: ids.resultOne }])],
    ["a non-uuid id", envelope([named({ decisionResultId: "result" })])],
    [
      "a result that was not asked for",
      envelope([named({ resultId: ids.earlierResult })]),
    ],
    ["a row on the same run", envelope([named({ decisionRunId: ids.runId })])],
    [
      "a row decided on itself",
      envelope([named({ decisionResultId: ids.resultOne })]),
    ],
    ["the same result twice", envelope([named(), named()])],
  ])("throws the safe error on %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(
      port.loadSourcingDuplicateDecisionRows(command),
    ).rejects.toThrow(safeError);
  });

  it("throws the safe error when the query fails", async () => {
    const execute = vi
      .fn<SourcingDuplicateDecisionRowsQueryExecutor>()
      .mockRejectedValue(new Error("connection reset with secrets"));
    const port = createSourcingDuplicateDecisionRowsRepository(
      execute,
      () => new Error(safeError),
    );
    await expect(
      port.loadSourcingDuplicateDecisionRows(command),
    ).rejects.toThrow(safeError);
  });
});
