import { describe, expect, it, vi } from "vitest";

import { createAgentProposedActionRepository } from "../src/agent-proposed-action-repository.ts";
import type { AgentProposedActionQueryExecutor } from "../src/agent-proposed-action-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const sha = "b".repeat(64);
const at = new Date("2026-11-13T10:00:00.000Z");

function setup(result: unknown) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: AgentProposedActionQueryExecutor = vi.fn(
    async (sql, ...parameters) => {
      statements.push(sql.join("?"));
      values.push(parameters);
      return result;
    },
  );
  return {
    port: createAgentProposedActionRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    statements,
    values,
  };
}

const create = {
  ...actor,
  bindingsJson: [{ resourceId: id(9), resourceType: "strategy_version" }],
  displayJson: { title: "Run" },
  payloadJson: { roleId: id(8) },
  runnerToken: id(4),
  tier: "spend",
  toolCallId: id(5),
  turnId: id(3),
} as const;

const begin = {
  ...actor,
  confirmKey: id(6),
  excludedItemKeys: ["a"],
  expectedPayloadSha256: sha,
  proposalId: id(7),
};

const settle = {
  ...actor,
  confirmKey: id(6),
  correlationId: id(10),
  outcomeCode: "run_requested",
  proposalId: id(7),
  result: { runId: id(11) },
  status: "executed",
} as const;

const emptyBegin = {
  confirmedAt: null,
  outcome: "not_found",
  outcomeCode: null,
  payloadJson: null,
  resultJson: null,
  status: null,
  toolName: null,
  toolVersion: null,
};

describe("the create door", () => {
  it("passes every argument and reads a created proposal", async () => {
    const fixture = setup([
      {
        expiresAt: at,
        outcome: "created",
        payloadSha256: sha,
        proposalId: id(20),
      },
    ]);
    await expect(
      fixture.port.createAgentProposedAction(create),
    ).resolves.toEqual({
      expiresAt: at,
      outcome: "created",
      payloadSha256: sha,
      proposalId: id(20),
    });
    expect(fixture.statements[0]).toContain(
      "private.create_agent_proposed_action(",
    );
    expect(fixture.values[0]).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
      id(5),
      "spend",
      JSON.stringify(create.payloadJson),
      JSON.stringify(create.displayJson),
      JSON.stringify(create.bindingsJson),
    ]);
  });

  it.each([
    "actor_forbidden",
    "idempotency_conflict",
    "invalid_request",
    "not_found",
    "stale",
  ])("reads a %s refusal", async (outcome) => {
    const fixture = setup([
      { expiresAt: null, outcome, payloadSha256: null, proposalId: null },
    ]);
    await expect(
      fixture.port.createAgentProposedAction(create),
    ).resolves.toEqual({ outcome });
  });

  it("refuses an unknown outcome, a missing key and a malformed hash", async () => {
    for (const row of [
      {
        expiresAt: null,
        outcome: "other",
        payloadSha256: null,
        proposalId: null,
      },
      { outcome: "created", payloadSha256: sha, proposalId: id(20) },
      {
        expiresAt: at,
        outcome: "created",
        payloadSha256: "ABC",
        proposalId: id(20),
      },
      {
        expiresAt: at,
        outcome: "stale",
        payloadSha256: sha,
        proposalId: null,
      },
    ])
      await expect(
        setup([row]).port.createAgentProposedAction(create),
      ).rejects.toThrow("runtime database error");
    await expect(
      setup([]).port.createAgentProposedAction(create),
    ).rejects.toThrow("runtime database error");
  });
});

describe("the begin door", () => {
  it("passes every argument and reads what to execute", async () => {
    const fixture = setup([
      {
        ...emptyBegin,
        confirmedAt: at,
        outcome: "begun",
        payloadJson: { roleId: id(8), items: [{ key: "b" }] },
        status: "confirming",
        toolName: "sourcing_run_search",
        toolVersion: 1,
      },
    ]);
    await expect(fixture.port.beginAgentProposedAction(begin)).resolves.toEqual(
      {
        confirmedAt: at,
        outcome: "begun",
        payload: { items: [{ key: "b" }], roleId: id(8) },
        toolName: "sourcing_run_search",
        toolVersion: 1,
      },
    );
    expect(fixture.statements[0]).toContain(
      "private.begin_agent_proposed_action(",
    );
    expect(fixture.values[0]).toEqual([id(1), id(2), id(7), sha, ["a"], id(6)]);
  });

  it.each(["replayed", "already_settled"])(
    "reads how a settled proposal ended for %s",
    async (outcome) => {
      const fixture = setup([
        {
          ...emptyBegin,
          confirmedAt: at,
          outcome,
          outcomeCode: "run_requested",
          resultJson: { runId: id(11) },
          status: "executed",
          toolName: "sourcing_run_search",
          toolVersion: 1,
        },
      ]);
      await expect(
        fixture.port.beginAgentProposedAction(begin),
      ).resolves.toEqual({
        confirmedAt: at,
        outcome,
        outcomeCode: "run_requested",
        result: { runId: id(11) },
        status: "executed",
      });
    },
  );

  it("reads a dismissed proposal, which has no outcome code or result", async () => {
    const fixture = setup([
      {
        ...emptyBegin,
        outcome: "already_settled",
        status: "dismissed",
        toolName: "sourcing_run_search",
        toolVersion: 1,
      },
    ]);
    await expect(fixture.port.beginAgentProposedAction(begin)).resolves.toEqual(
      {
        confirmedAt: null,
        outcome: "already_settled",
        outcomeCode: null,
        result: null,
        status: "dismissed",
      },
    );
  });

  it.each([
    ["in_progress", "confirming"],
    ["stale", "pending"],
    ["expired", "expired"],
    ["conversation_archived", "pending"],
    ["stale", null],
  ])("reads a %s answer with status %s", async (outcome, status) => {
    const fixture = setup([
      {
        ...emptyBegin,
        outcome,
        status,
        toolName: "sourcing_run_search",
        toolVersion: 1,
      },
    ]);
    await expect(fixture.port.beginAgentProposedAction(begin)).resolves.toEqual(
      { outcome, status },
    );
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "reads a %s refusal",
    async (outcome) => {
      const fixture = setup([{ ...emptyBegin, outcome }]);
      await expect(
        fixture.port.beginAgentProposedAction(begin),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses rows the adapter was not written for", async () => {
    for (const row of [
      { ...emptyBegin, outcome: "other" },
      { ...emptyBegin, outcome: "not_found", toolName: "x" },
      {
        ...emptyBegin,
        confirmedAt: at,
        outcome: "begun",
        payloadJson: {},
        status: "pending",
        toolName: "t",
        toolVersion: 1,
      },
      {
        ...emptyBegin,
        confirmedAt: at,
        outcome: "begun",
        payloadJson: [],
        status: "confirming",
        toolName: "t",
        toolVersion: 1,
      },
      { ...emptyBegin, outcome: "replayed", status: "unknown" },
      { ...emptyBegin, outcome: "in_progress", payloadJson: {} },
      { outcome: "not_found" },
    ])
      await expect(
        setup([row]).port.beginAgentProposedAction(begin),
      ).rejects.toThrow("runtime database error");
  });
});

describe("the settle door", () => {
  it("passes every argument and reads the end state", async () => {
    const fixture = setup([{ outcome: "settled", status: "executed" }]);
    await expect(
      fixture.port.settleAgentProposedAction(settle),
    ).resolves.toEqual({ outcome: "settled", status: "executed" });
    expect(fixture.values[0]).toEqual([
      id(1),
      id(2),
      id(7),
      id(6),
      "executed",
      "run_requested",
      JSON.stringify(settle.result),
      id(10),
    ]);
  });

  it("sends a missing result as null", async () => {
    const fixture = setup([{ outcome: "settled", status: "failed" }]);
    await fixture.port.settleAgentProposedAction({
      ...settle,
      result: null,
      status: "failed",
    });
    expect(fixture.values[0]?.[6]).toBeNull();
  });

  it("reads a lost fence and the refusals", async () => {
    await expect(
      setup([
        { outcome: "stale", status: "confirming" },
      ]).port.settleAgentProposedAction(settle),
    ).resolves.toEqual({ outcome: "stale", status: "confirming" });
    for (const outcome of ["actor_forbidden", "invalid_request", "not_found"])
      await expect(
        setup([{ outcome, status: null }]).port.settleAgentProposedAction(
          settle,
        ),
      ).resolves.toEqual({ outcome });
  });

  it("refuses a settled row with a status the door cannot write", async () => {
    for (const row of [
      { outcome: "settled", status: "pending" },
      { outcome: "settled", status: "dismissed" },
      { outcome: "other", status: null },
      { outcome: "not_found", status: "executed" },
    ])
      await expect(
        setup([row]).port.settleAgentProposedAction(settle),
      ).rejects.toThrow("runtime database error");
  });
});

describe("the dismiss door", () => {
  const dismiss = {
    ...actor,
    correlationId: id(10),
    expectedLockVersion: "3",
    proposalId: id(7),
  };

  it("passes every argument and reads each outcome", async () => {
    const fixture = setup([
      { lockVersion: "4", outcome: "dismissed", status: "dismissed" },
    ]);
    await expect(
      fixture.port.dismissAgentProposedAction(dismiss),
    ).resolves.toEqual({
      lockVersion: "4",
      outcome: "dismissed",
      status: "dismissed",
    });
    expect(fixture.values[0]).toEqual([id(1), id(2), id(7), "3", id(10)]);
    for (const [outcome, status] of [
      ["conflict", "pending"],
      ["in_progress", "confirming"],
      ["already_settled", "executed"],
      ["expired", "expired"],
    ] as const)
      await expect(
        setup([
          { lockVersion: "9", outcome, status },
        ]).port.dismissAgentProposedAction(dismiss),
      ).resolves.toEqual({ lockVersion: "9", outcome, status });
    for (const outcome of ["actor_forbidden", "invalid_request", "not_found"])
      await expect(
        setup([
          { lockVersion: null, outcome, status: null },
        ]).port.dismissAgentProposedAction(dismiss),
      ).resolves.toEqual({ outcome });
  });

  it("refuses an unknown outcome and a malformed version", async () => {
    for (const row of [
      { lockVersion: "1", outcome: "other", status: "pending" },
      { lockVersion: "-1", outcome: "dismissed", status: "dismissed" },
      { lockVersion: null, outcome: "dismissed", status: "dismissed" },
      { lockVersion: "1", outcome: "not_found", status: null },
    ])
      await expect(
        setup([row]).port.dismissAgentProposedAction(dismiss),
      ).rejects.toThrow("runtime database error");
  });
});

describe("the load door", () => {
  const state = {
    canConfirm: true,
    conversationId: id(30),
    excludedItemKeys: ["b"],
    expiresAt: "2026-11-13T10:30:00.123456+00:00",
    items: [{ key: "a" }, { key: "b" }],
    lockVersion: "2",
    outcomeCode: null,
    payloadSha256: sha,
    proposalId: id(7),
    result: null,
    serverNow: "2026-11-13T10:00:00.5+00:00",
    status: "pending",
    tier: "spend",
    toolName: "sourcing_run_search",
    toolVersion: 1,
  };

  it("passes the ids and reads the card's state", async () => {
    const fixture = setup([{ outcome: "loaded", proposalJson: state }]);
    const loaded = await fixture.port.loadAgentProposedAction({
      ...actor,
      proposalId: id(7),
    });
    expect(loaded).toEqual({
      outcome: "loaded",
      proposal: {
        ...state,
        expiresAt: new Date("2026-11-13T10:30:00.123Z"),
        serverNow: new Date("2026-11-13T10:00:00.500Z"),
      },
    });
    expect(fixture.values[0]).toEqual([id(1), id(2), id(7)]);
  });

  it("reads the result of a settled proposal", async () => {
    const fixture = setup([
      {
        outcome: "loaded",
        proposalJson: {
          ...state,
          outcomeCode: "run_requested",
          result: { runId: id(11) },
          status: "executed",
        },
      },
    ]);
    await expect(
      fixture.port.loadAgentProposedAction({ ...actor, proposalId: id(7) }),
    ).resolves.toMatchObject({
      proposal: { outcomeCode: "run_requested", result: { runId: id(11) } },
    });
  });

  it("reads the refusals", async () => {
    for (const outcome of ["actor_forbidden", "invalid_request", "not_found"])
      await expect(
        setup([{ outcome, proposalJson: null }]).port.loadAgentProposedAction({
          ...actor,
          proposalId: id(7),
        }),
      ).resolves.toEqual({ outcome });
  });

  it("refuses a state with an extra key, a missing key or a bad value", async () => {
    const missing = Object.fromEntries(
      Object.entries(state).filter(([key]) => key !== "toolName"),
    );
    for (const proposalJson of [
      { ...state, payload: {} },
      missing,
      { ...state, status: "unknown" },
      { ...state, tier: "read" },
      { ...state, payloadSha256: "x" },
      { ...state, lockVersion: "-1" },
      { ...state, items: [{ key: "A" }] },
      { ...state, items: [{ key: "a", label: "x" }] },
      { ...state, excludedItemKeys: ["A"] },
      { ...state, canConfirm: "yes" },
      { ...state, expiresAt: "not a date" },
      { ...state, result: [] },
    ])
      await expect(
        setup([
          { outcome: "loaded", proposalJson },
        ]).port.loadAgentProposedAction({ ...actor, proposalId: id(7) }),
      ).rejects.toThrow("runtime database error");
  });
});

describe("the origin door", () => {
  const origin = {
    conversationId: id(30),
    toolCallId: id(31),
    turnId: id(32),
  };

  it("passes the ids and reads the conversation, turn and tool call", async () => {
    const fixture = setup([{ outcome: "loaded", originJson: origin }]);
    await expect(
      fixture.port.loadAgentProposedActionOrigin({
        ...actor,
        proposalId: id(7),
      }),
    ).resolves.toEqual({ origin, outcome: "loaded" });
    expect(fixture.statements[0]).toContain(
      "private.load_agent_proposed_action_origin(",
    );
    expect(fixture.values[0]).toEqual([id(1), id(2), id(7)]);
  });

  it("reads the refusals", async () => {
    for (const outcome of ["actor_forbidden", "invalid_request", "not_found"])
      await expect(
        setup([
          { outcome, originJson: null },
        ]).port.loadAgentProposedActionOrigin({ ...actor, proposalId: id(7) }),
      ).resolves.toEqual({ outcome });
  });

  it("refuses an origin with an extra key, a missing key or a bad value", async () => {
    const without = (name: string) =>
      Object.fromEntries(
        Object.entries(origin).filter(([key]) => key !== name),
      );
    for (const originJson of [
      { ...origin, payload: {} },
      without("conversationId"),
      without("turnId"),
      without("toolCallId"),
      { ...origin, turnId: null },
      { ...origin, turnId: "turn" },
      { ...origin, toolCallId: 7 },
      { ...origin, toolCallId: "call" },
      { ...origin, conversationId: "chat" },
      null,
      [],
    ])
      await expect(
        setup([
          { outcome: "loaded", originJson },
        ]).port.loadAgentProposedActionOrigin({ ...actor, proposalId: id(7) }),
      ).rejects.toThrow("runtime database error");
  });

  it("refuses a refusal that still carries an origin and an unknown outcome", async () => {
    for (const row of [
      { outcome: "not_found", originJson: origin },
      { outcome: "denied", originJson: null },
    ])
      await expect(
        setup([row]).port.loadAgentProposedActionOrigin({
          ...actor,
          proposalId: id(7),
        }),
      ).rejects.toThrow("runtime database error");
  });
});
