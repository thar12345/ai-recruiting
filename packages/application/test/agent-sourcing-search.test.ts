import { sourcingChecklistSpecV2Schema } from "@provena/contracts";
import { describe, expect, it, vi } from "vitest";

import {
  agentSourcingSearchRefusals,
  saveAgentSourcingSearch,
  type AgentSourcingSearchPort,
  type SaveAgentSourcingSearchCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const spec = sourcingChecklistSpecV2Schema.parse({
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
});

const command: SaveAgentSourcingSearchCommand = {
  actorAuthUserId: id(1),
  actorMemberId: id(2),
  briefId: id(3),
  briefVersionNumber: 2,
  conversationId: id(4),
  correlationId: id(5),
  promptText: "Synthetic account executives.",
  roleId: id(6),
  spec,
  toolCallId: id(7),
};

function port(
  outcome: Awaited<
    ReturnType<AgentSourcingSearchPort["saveAgentSourcingSearch"]>
  >,
) {
  return {
    saveAgentSourcingSearch: vi
      .fn<AgentSourcingSearchPort["saveAgentSourcingSearch"]>()
      .mockResolvedValue(outcome),
  };
}

describe("saveAgentSourcingSearch", () => {
  it("hands the database the spec with its two stored texts and returns what it wrote", async () => {
    const database = port({
      lockVersion: BigInt(3),
      outcome: "saved",
      strategyId: id(8),
      versionId: id(9),
      versionNumber: 3,
    });
    const result = await saveAgentSourcingSearch(database, command);
    expect(result).toEqual({
      lockVersion: BigInt(3),
      ok: true,
      replayed: false,
      strategyId: id(8),
      versionId: id(9),
      versionNumber: 3,
    });
    const sent = database.saveAgentSourcingSearch.mock.calls[0]![0];
    expect(sent.filtersDisplayText).toBe(
      "1 search variant, up to 40 results each",
    );
    expect(sent.criteriaDisplayText).toContain("Requirements:");
    expect(sent.briefId).toBe(id(3));
    expect(sent.briefVersionNumber).toBe(2);
  });

  it("reports a replay", async () => {
    const result = await saveAgentSourcingSearch(
      port({
        lockVersion: BigInt(1),
        outcome: "replayed",
        strategyId: id(8),
        versionId: id(9),
        versionNumber: 1,
      }),
      command,
    );
    expect(result).toMatchObject({ ok: true, replayed: true });
  });

  it.each(agentSourcingSearchRefusals)(
    "passes the %s refusal on",
    async (outcome) => {
      expect(await saveAgentSourcingSearch(port({ outcome }), command)).toEqual(
        { error: outcome, ok: false },
      );
    },
  );

  it.each([
    ["an actor", { actorMemberId: "nope" }],
    ["a conversation", { conversationId: "nope" }],
    ["a Role", { roleId: "nope" }],
    ["a brief", { briefId: "nope" }],
    ["a call", { toolCallId: "nope" }],
    ["a correlation", { correlationId: "nope" }],
    ["brief version 0", { briefVersionNumber: 0 }],
    ["a blank persona text", { promptText: "  " }],
    ["a long persona text", { promptText: "x".repeat(1501) }],
    [
      "a spec that is not valid",
      { spec: { ...spec, requirements: "no" } as never },
    ],
  ])("refuses %s before the database is called", async (_name, change) => {
    const database = port({ outcome: "not_found" });
    expect(
      await saveAgentSourcingSearch(database, { ...command, ...change }),
    ).toEqual({ error: "invalid_request", ok: false });
    expect(database.saveAgentSourcingSearch).not.toHaveBeenCalled();
  });
});
