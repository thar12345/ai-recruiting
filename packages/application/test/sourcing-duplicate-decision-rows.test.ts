import { describe, expect, it, vi } from "vitest";
import {
  loadSourcingDuplicateDecisionRows,
  type SourcingDuplicateDecisionRowsCommand,
  type SourcingDuplicateDecisionRowsOutcome,
  type SourcingDuplicateDecisionRowsPort,
} from "../src/sourcing-duplicate-decision-rows.ts";

const command: SourcingDuplicateDecisionRowsCommand = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  resultIds: Object.freeze(["00000000-0000-4000-8000-000000000005"]),
  roleId: "00000000-0000-4000-8000-000000000003",
  runId: "00000000-0000-4000-8000-000000000004",
});

function portReturning(outcome: SourcingDuplicateDecisionRowsOutcome) {
  const load = vi
    .fn<
      SourcingDuplicateDecisionRowsPort["loadSourcingDuplicateDecisionRows"]
    >()
    .mockResolvedValue(outcome);
  return {
    load,
    port: {
      loadSourcingDuplicateDecisionRows: load,
    } satisfies SourcingDuplicateDecisionRowsPort,
  };
}

describe("loadSourcingDuplicateDecisionRows", () => {
  it("passes the exact command to the port and returns a loaded outcome unchanged", async () => {
    const loaded: SourcingDuplicateDecisionRowsOutcome = Object.freeze({
      outcome: "loaded",
      rows: Object.freeze([
        Object.freeze({
          decisionResultId: "00000000-0000-4000-8000-000000000007",
          decisionRunId: "00000000-0000-4000-8000-000000000006",
          resultId: command.resultIds[0] ?? "",
        }),
      ]),
    });
    const { load, port } = portReturning(loaded);
    await expect(
      loadSourcingDuplicateDecisionRows(port, command),
    ).resolves.toBe(loaded);
    expect(load).toHaveBeenCalledWith(command);
  });

  it("returns a refusal unchanged", async () => {
    const refused: SourcingDuplicateDecisionRowsOutcome = Object.freeze({
      outcome: "run_not_found",
    });
    const { port } = portReturning(refused);
    await expect(
      loadSourcingDuplicateDecisionRows(port, command),
    ).resolves.toBe(refused);
  });
});
