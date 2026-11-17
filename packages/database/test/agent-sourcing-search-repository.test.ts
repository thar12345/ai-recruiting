import {
  agentSourcingSearchRefusals,
  type SaveAgentSourcingSearchPortCommand,
} from "@provena/application";
import { describe, expect, it, vi } from "vitest";

import {
  createAgentSourcingSearchRepository,
  type AgentSourcingSearchQueryExecutor,
} from "../src/agent-sourcing-search-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const spec: SaveAgentSourcingSearchPortCommand["spec"] = {
  definitions: [],
  kind: "checklist",
  notes: { answers: [], assumptions: [] },
  queryPlan: {
    schemaVersion: 1,
    variants: [{ numResults: 40, query: "synthetic account executives" }],
  },
  ranking: [],
  requirements: [],
  schemaVersion: 2,
};

const command = {
  actorAuthUserId: id(2),
  actorMemberId: id(1),
  briefId: id(7),
  briefVersionNumber: 3,
  conversationId: id(3),
  correlationId: id(6),
  criteriaDisplayText: "criteria",
  filtersDisplayText: "filters",
  promptText: "Synthetic account executives.",
  roleId: id(4),
  spec,
  toolCallId: id(5),
};

function setup(result: unknown, fail = false) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: AgentSourcingSearchQueryExecutor = vi.fn(
    async (sql, ...parameters) => {
      statements.push(sql.join("?"));
      values.push(parameters);
      if (fail) throw new Error("secret database detail");
      return result;
    },
  );
  return {
    port: createAgentSourcingSearchRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    statements,
    values,
  };
}

const savedRow = {
  lockVersion: "4",
  outcome: "saved",
  strategyId: id(8),
  versionId: id(9),
  versionNumber: 2,
};
const emptyRow = {
  lockVersion: null,
  strategyId: null,
  versionId: null,
  versionNumber: null,
};

describe("the search save door", () => {
  it("passes every argument in order and reads what it wrote", async () => {
    const fixture = setup([savedRow]);
    await expect(
      fixture.port.saveAgentSourcingSearch(command),
    ).resolves.toEqual({
      lockVersion: BigInt(4),
      outcome: "saved",
      strategyId: id(8),
      versionId: id(9),
      versionNumber: 2,
    });
    expect(fixture.statements[0]).toContain(
      "private.save_agent_sourcing_search(",
    );
    expect(fixture.values[0]).toEqual([
      id(1),
      id(2),
      id(3),
      id(5),
      id(4),
      id(7),
      3,
      JSON.stringify(spec),
      "Synthetic account executives.",
      "filters",
      "criteria",
      id(6),
    ]);
  });

  it("reads a replay, and a lock version that arrives as a number or a bigint", async () => {
    for (const lockVersion of [4, BigInt(4)]) {
      const fixture = setup([
        { ...savedRow, lockVersion, outcome: "replayed" },
      ]);
      await expect(
        fixture.port.saveAgentSourcingSearch(command),
      ).resolves.toMatchObject({ lockVersion: BigInt(4), outcome: "replayed" });
    }
  });

  it.each(agentSourcingSearchRefusals)(
    "reads the %s refusal",
    async (outcome) => {
      const fixture = setup([{ ...emptyRow, outcome }]);
      await expect(
        fixture.port.saveAgentSourcingSearch(command),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    ["no row", []],
    ["two rows", [savedRow, savedRow]],
    ["not an array", savedRow],
    ["an unknown outcome", [{ ...emptyRow, outcome: "approved" }]],
    [
      "a refusal with a version",
      [{ ...emptyRow, outcome: "stale", versionNumber: 1 }],
    ],
    ["an extra field", [{ ...savedRow, extra: 1 }]],
    ["a missing field", [{ outcome: "saved" }]],
    ["a bad id", [{ ...savedRow, versionId: "nope" }]],
    ["version 0", [{ ...savedRow, versionNumber: 0 }]],
    ["a negative lock", [{ ...savedRow, lockVersion: -1 }]],
    ["a fractional lock", [{ ...savedRow, lockVersion: "1.5" }]],
  ])("refuses %s", async (_name, result) => {
    const fixture = setup(result);
    await expect(fixture.port.saveAgentSourcingSearch(command)).rejects.toThrow(
      "runtime database error",
    );
  });

  it("hides the database's own error", async () => {
    const fixture = setup(null, true);
    await expect(fixture.port.saveAgentSourcingSearch(command)).rejects.toThrow(
      "runtime database error",
    );
  });
});
