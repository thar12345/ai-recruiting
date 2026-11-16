import { describe, expect, it, vi } from "vitest";

import { createAgentSourcingBriefRepository } from "../src/agent-sourcing-brief-repository.ts";
import type { AgentSourcingBriefQueryExecutor } from "../src/agent-sourcing-brief-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const at = "2026-11-14T10:00:00.123456+00:00";

function setup(result: unknown) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: AgentSourcingBriefQueryExecutor = vi.fn(
    async (sql, ...parameters) => {
      statements.push(sql.join("?"));
      values.push(parameters);
      return result;
    },
  );
  return {
    port: createAgentSourcingBriefRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    statements,
    values,
  };
}

const briefJson = { items: {}, schemaVersion: 1 };
const loadedRow = {
  briefId: id(5),
  briefJson,
  createdAt: at,
  outcome: "loaded",
  source: "agent",
  versionNumber: 3,
};
const emptyLoadRow = {
  briefId: null,
  briefJson: null,
  createdAt: null,
  outcome: "none",
  source: null,
  versionNumber: null,
};

describe("the brief load door", () => {
  const query = { ...actor, conversationId: id(3), roleId: id(4) };

  it("passes every argument and reads the newest version", async () => {
    const fixture = setup([loadedRow]);
    await expect(fixture.port.loadAgentSourcingBrief(query)).resolves.toEqual({
      outcome: "loaded",
      record: {
        briefId: id(5),
        briefJson,
        createdAt: new Date(at),
        source: "agent",
        versionNumber: 3,
      },
    });
    expect(fixture.statements[0]).toContain(
      "private.load_agent_sourcing_brief(",
    );
    expect(fixture.values[0]).toEqual([id(1), id(2), id(3), id(4)]);
  });

  it("reads none and every refusal with empty fields", async () => {
    for (const outcome of [
      "none",
      "not_found",
      "actor_forbidden",
      "invalid_request",
    ]) {
      const fixture = setup([{ ...emptyLoadRow, outcome }]);
      await expect(fixture.port.loadAgentSourcingBrief(query)).resolves.toEqual(
        { outcome },
      );
    }
  });

  it("refuses a row that does not match what the door returns", async () => {
    for (const bad of [
      [],
      [loadedRow, loadedRow],
      [{ ...loadedRow, extra: 1 }],
      [{ ...loadedRow, briefJson: [] }],
      [{ ...loadedRow, briefJson: null }],
      [{ ...loadedRow, briefId: "not-a-uuid" }],
      [{ ...loadedRow, source: "system" }],
      [{ ...loadedRow, versionNumber: 0 }],
      [{ ...loadedRow, createdAt: "never" }],
      [{ ...emptyLoadRow, outcome: "weird" }],
      [{ ...emptyLoadRow, briefId: id(5) }],
    ]) {
      await expect(
        setup(bad).port.loadAgentSourcingBrief(query),
      ).rejects.toThrow("runtime database error");
    }
  });

  it("raises the runtime error when the query fails", async () => {
    const port = createAgentSourcingBriefRepository(
      () => Promise.reject(new Error("secret detail")),
      () => new Error("runtime database error"),
    );
    await expect(port.loadAgentSourcingBrief(query)).rejects.toThrow(
      "runtime database error",
    );
  });
});

describe("the brief save door", () => {
  const command = {
    ...actor,
    briefJson: briefJson as never,
    conversationId: id(3),
    correlationId: id(7),
    expectedVersion: 2,
    roleId: id(4),
    source: "agent" as const,
    toolCallId: id(6),
  };

  it("passes every argument, the brief as JSON text, and reads a saved version", async () => {
    const fixture = setup([
      { briefId: id(5), outcome: "saved", versionNumber: 3 },
    ]);
    await expect(fixture.port.saveAgentSourcingBrief(command)).resolves.toEqual(
      { briefId: id(5), outcome: "saved", versionNumber: 3 },
    );
    expect(fixture.statements[0]).toContain(
      "private.save_agent_sourcing_brief(",
    );
    expect(fixture.values[0]).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
      2,
      JSON.stringify(briefJson),
      "agent",
      id(6),
      id(7),
    ]);
  });

  it("reads unchanged, a conflict with or without a latest id, and ungrounded companies", async () => {
    await expect(
      setup([
        { briefId: id(5), outcome: "unchanged", versionNumber: 2 },
      ]).port.saveAgentSourcingBrief(command),
    ).resolves.toEqual({
      briefId: id(5),
      outcome: "unchanged",
      versionNumber: 2,
    });
    for (const briefId of [id(5), null]) {
      await expect(
        setup([
          {
            briefId,
            outcome: "conflict",
            versionNumber: briefId === null ? 0 : 4,
          },
        ]).port.saveAgentSourcingBrief(command),
      ).resolves.toEqual({
        currentVersion: briefId === null ? 0 : 4,
        outcome: "conflict",
      });
    }
    await expect(
      setup([
        { briefId: null, outcome: "company_ungrounded", versionNumber: 2 },
      ]).port.saveAgentSourcingBrief(command),
    ).resolves.toEqual({ currentVersion: 2, outcome: "company_ungrounded" });
  });

  it("reads every refusal and demands empty fields", async () => {
    for (const outcome of [
      "actor_forbidden",
      "not_found",
      "conversation_archived",
      "role_not_in_focus",
      "role_archived",
      "turn_running",
      "invalid_request",
    ]) {
      await expect(
        setup([
          { briefId: null, outcome, versionNumber: null },
        ]).port.saveAgentSourcingBrief(command),
      ).resolves.toEqual({ outcome });
    }
  });

  it("refuses a row that does not match what the door returns", async () => {
    for (const bad of [
      [],
      [{ briefId: id(5), outcome: "saved" }],
      [{ briefId: null, outcome: "saved", versionNumber: 1 }],
      [{ briefId: id(5), outcome: "saved", versionNumber: 0 }],
      [{ briefId: id(5), outcome: "unchanged", versionNumber: 1.5 }],
      [{ briefId: id(5), outcome: "company_ungrounded", versionNumber: 1 }],
      [{ briefId: id(5), outcome: "turn_running", versionNumber: null }],
      [{ briefId: null, outcome: "turn_running", versionNumber: 1 }],
      [{ briefId: null, outcome: "weird", versionNumber: null }],
    ]) {
      await expect(
        setup(bad).port.saveAgentSourcingBrief(command),
      ).rejects.toThrow("runtime database error");
    }
  });

  it("sends a member write without a tool call as null", async () => {
    const fixture = setup([
      { briefId: id(5), outcome: "saved", versionNumber: 1 },
    ]);
    await fixture.port.saveAgentSourcingBrief({
      ...command,
      expectedVersion: 0,
      source: "member",
      toolCallId: null,
    });
    expect(fixture.values[0]?.slice(4)).toEqual([
      0,
      JSON.stringify(briefJson),
      "member",
      null,
      id(7),
    ]);
  });
});

describe("the grounded companies door", () => {
  const query = { ...actor, conversationId: id(3) };

  it("reads the companies in order", async () => {
    const fixture = setup([
      {
        companiesJson: [
          { name: "Acme", providerCompanyId: "exa-1" },
          { name: "Globex", providerCompanyId: "exa-2" },
        ],
        outcome: "loaded",
      },
    ]);
    await expect(
      fixture.port.loadAgentConversationGroundedCompanies(query),
    ).resolves.toEqual({
      companies: [
        { name: "Acme", providerCompanyId: "exa-1" },
        { name: "Globex", providerCompanyId: "exa-2" },
      ],
      outcome: "loaded",
    });
    expect(fixture.statements[0]).toContain(
      "private.load_agent_conversation_grounded_companies(",
    );
    expect(fixture.values[0]).toEqual([id(1), id(2), id(3)]);
  });

  it("reads every refusal and refuses malformed rows", async () => {
    for (const outcome of ["actor_forbidden", "invalid_request", "not_found"]) {
      await expect(
        setup([
          { companiesJson: null, outcome },
        ]).port.loadAgentConversationGroundedCompanies(query),
      ).resolves.toEqual({ outcome });
    }
    for (const bad of [
      [{ companiesJson: {}, outcome: "loaded" }],
      [{ companiesJson: [{ providerCompanyId: "x" }], outcome: "loaded" }],
      [
        {
          companiesJson: [{ extra: 1, name: "A", providerCompanyId: "x" }],
          outcome: "loaded",
        },
      ],
      [{ companiesJson: [], outcome: "not_found" }],
      [{ companiesJson: [], outcome: "weird" }],
    ]) {
      await expect(
        setup(bad).port.loadAgentConversationGroundedCompanies(query),
      ).rejects.toThrow("runtime database error");
    }
  });
});
