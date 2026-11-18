import { describe, expect, it, vi } from "vitest";

import type {
  AgentProposalCardPort,
  AgentProposedActionState,
  LoadAgentProposedActionResult,
} from "@provena/application";
import type {
  AgentProposalConfirmationPort,
  AgentProposedActionOrigin,
  BeginAgentProposedActionResult,
  LoadAgentProposedActionOriginResult,
  SettleAgentProposedActionResult,
} from "@provena/application/agent-proposal-confirmation";

import {
  executeProposedAction,
  proposalExecutors,
  type ExecuteProposedActionInput,
  type ProposalExecution,
  type ProposalExecutor,
  type ProposalExecutorPorts,
} from "../src/confirmation/index.ts";
import { ids, recordingAuditContext } from "./support.ts";

const proposalId = "00000000-0000-4000-8000-0000000000e1";
const confirmKey = "00000000-0000-4000-8000-0000000000e2";
const confirmedAt = new Date("2026-11-13T10:00:00.000Z");
const sha = "d".repeat(64);

const state: AgentProposedActionState = {
  canConfirm: true,
  conversationId: "00000000-0000-4000-8000-0000000000e3",
  excludedItemKeys: [],
  expiresAt: new Date("2026-11-13T10:30:00.000Z"),
  items: [],
  lockVersion: "0",
  outcomeCode: null,
  payloadSha256: sha,
  proposalId,
  result: null,
  serverNow: confirmedAt,
  status: "pending",
  tier: "spend",
  toolName: "sourcing_propose_search",
  toolVersion: 1,
};

const origin: AgentProposedActionOrigin = {
  conversationId: state.conversationId,
  toolCallId: "00000000-0000-4000-8000-0000000000e5",
  turnId: "00000000-0000-4000-8000-0000000000e6",
};

const input: ExecuteProposedActionInput = {
  actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
  confirmKey,
  correlationId: "00000000-0000-4000-8000-0000000000e4",
  excludedItemKeys: [],
  expectedPayloadSha256: sha,
  openGates: ["exa_search"],
  proposalId,
};

const payload = { note: "CANARY-PAYLOAD", roleId: ids.roleA };
const begun: BeginAgentProposedActionResult = {
  confirmedAt,
  outcome: "begun",
  payload,
  toolName: "sourcing_propose_search",
  toolVersion: 1,
};
const executed: ProposalExecution = {
  outboxEventId: "outbox-1",
  outcomeCode: "run_requested",
  result: { runId: "run-1" },
  status: "executed",
};

function setup(
  options: Readonly<{
    begin?: BeginAgentProposedActionResult;
    execution?: ProposalExecution | Error;
    load?: LoadAgentProposedActionResult;
    origin?: LoadAgentProposedActionOriginResult | Error;
    settle?: SettleAgentProposedActionResult | Error;
    toolVersion?: number;
    /** The version the executor is registered at, and the older ones it still runs. */
    executorVersion?: number;
    previousVersions?: readonly number[];
  }> = {},
) {
  const order: string[] = [];
  const audit = recordingAuditContext();
  // Which audit context was active as each step ran, parallel to `order`.
  const activeAt: unknown[] = [];
  const load = vi.fn(async () => {
    order.push("load");
    activeAt.push(audit.active());
    return (
      options.load ??
      ({
        outcome: "loaded",
        proposal: {
          ...state,
          toolVersion: options.toolVersion ?? state.toolVersion,
        },
      } satisfies LoadAgentProposedActionResult)
    );
  });
  const loadOrigin = vi.fn(async () => {
    order.push("origin");
    activeAt.push(audit.active());
    if (options.origin instanceof Error) throw options.origin;
    return options.origin ?? ({ origin, outcome: "loaded" } as const);
  });
  const begin = vi.fn(async () => {
    order.push("begin");
    activeAt.push(audit.active());
    return options.begin ?? begun;
  });
  const settle = vi.fn(async () => {
    order.push("settle");
    activeAt.push(audit.active());
    if (options.settle instanceof Error) throw options.settle;
    return (
      options.settle ?? ({ outcome: "settled", status: "executed" } as const)
    );
  });
  const execute = vi.fn(async () => {
    order.push("execute");
    activeAt.push(audit.active());
    if (options.execution instanceof Error) throw options.execution;
    return options.execution ?? executed;
  });
  const executor: ProposalExecutor = {
    execute,
    gates: ["exa_search"],
    name: "sourcing_propose_search",
    previousVersions: options.previousVersions ?? [],
    version: options.executorVersion ?? 1,
  };
  const ports = Object.freeze({}) as unknown as ProposalExecutorPorts;
  const dependencies = {
    auditContext: audit.port,
    card: { loadAgentProposedAction: load } as Pick<
      AgentProposalCardPort,
      "loadAgentProposedAction"
    >,
    confirmation: {
      beginAgentProposedAction: begin,
      loadAgentProposedActionOrigin: loadOrigin,
      settleAgentProposedAction: settle,
    } satisfies AgentProposalConfirmationPort,
    executors: { sourcing_propose_search: executor },
    ports,
  };
  return {
    activeAt,
    audit,
    begin,
    dependencies,
    execute,
    load,
    loadOrigin,
    order,
    ports,
    settle,
  };
}

describe("executeProposedAction", () => {
  it("loads, reads the origin, begins, executes and settles in that order, and reports the run's wake", async () => {
    const fixture = setup();

    const result = await executeProposedAction(fixture.dependencies, input);

    expect(fixture.order).toEqual([
      "load",
      "origin",
      "begin",
      "execute",
      "settle",
    ]);
    expect(result).toEqual({
      outboxEventId: "outbox-1",
      outcome: "executed",
      outcomeCode: "run_requested",
      result: { runId: "run-1" },
    });
    expect(fixture.begin).toHaveBeenCalledWith({
      ...input.actor,
      confirmKey,
      excludedItemKeys: [],
      expectedPayloadSha256: sha,
      proposalId,
    });
    expect(fixture.settle).toHaveBeenCalledWith({
      ...input.actor,
      confirmKey,
      correlationId: input.correlationId,
      outcomeCode: "run_requested",
      proposalId,
      result: { runId: "run-1" },
      status: "executed",
    });
  });

  it("hands the executor the chat, turn and tool call the proposal row was written under", async () => {
    const fixture = setup();
    await executeProposedAction(fixture.dependencies, input);

    expect(fixture.execute).toHaveBeenCalledOnce();
    const [context] = fixture.execute.mock.calls[0] as unknown as [
      { proposal: unknown },
    ];
    expect(context.proposal).toEqual(origin);
    expect(fixture.loadOrigin).toHaveBeenCalledWith({
      ...input.actor,
      proposalId,
    });
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"] as const)(
    "passes a %s from the origin read through, without beginning",
    async (outcome) => {
      const fixture = setup({ origin: { outcome } });
      expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
        outcome,
      });
      expect(fixture.begin).not.toHaveBeenCalled();
      expect(fixture.execute).not.toHaveBeenCalled();
      expect(fixture.settle).not.toHaveBeenCalled();
    },
  );

  it("answers unavailable, without beginning, when the origin cannot be read", async () => {
    const fixture = setup({ origin: new Error("database down") });
    expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
      outcome: "unavailable",
    });
    expect(fixture.begin).not.toHaveBeenCalled();
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(fixture.settle).not.toHaveBeenCalled();
  });

  it("opens the proposal's context for the executor only, never for load, begin or settle", async () => {
    const fixture = setup();
    await executeProposedAction(fixture.dependencies, input);

    expect(fixture.order).toEqual([
      "load",
      "origin",
      "begin",
      "execute",
      "settle",
    ]);
    expect(fixture.activeAt).toEqual([
      null,
      null,
      null,
      { confirmKey, kind: "proposal", proposedActionId: proposalId },
      null,
    ]);
    expect(fixture.audit.opened).toEqual([
      { confirmKey, kind: "proposal", proposedActionId: proposalId },
    ]);
  });

  it("does not strand a proposal when the ids arrive in capitals", async () => {
    const fixture = setup();
    // The database's context accepts lowercase uuids only, and it opens after
    // begin has taken the proposal.
    const lowercaseOnly = {
      withAgentContext: (async (context, run) => {
        const ids = Object.values(context).filter(
          (value) => value !== context.kind,
        );
        if (ids.some((id) => id !== id.toLowerCase()))
          throw new Error("context refused");
        return fixture.audit.port.withAgentContext(context, run);
      }) satisfies typeof fixture.audit.port.withAgentContext,
    };

    const result = await executeProposedAction(
      { ...fixture.dependencies, auditContext: lowercaseOnly },
      {
        ...input,
        confirmKey: confirmKey.toUpperCase(),
        proposalId: proposalId.toUpperCase(),
      },
    );

    expect(result).toMatchObject({ outcome: "executed" });
    expect(fixture.order).toEqual([
      "load",
      "origin",
      "begin",
      "execute",
      "settle",
    ]);
    expect(fixture.begin).toHaveBeenCalledWith(
      expect.objectContaining({ confirmKey, proposalId }),
    );
    expect(fixture.settle).toHaveBeenCalledWith(
      expect.objectContaining({ confirmKey, proposalId }),
    );
    expect(fixture.audit.opened).toEqual([
      { confirmKey, kind: "proposal", proposedActionId: proposalId },
    ]);
  });

  it("opens no context for a proposal it never executes", async () => {
    for (const fixture of [
      setup({ load: { outcome: "not_found" } }),
      setup({ begin: { outcome: "in_progress", status: "confirming" } }),
    ]) {
      await executeProposedAction(fixture.dependencies, input);
      expect(fixture.audit.opened).toEqual([]);
      expect(fixture.execute).not.toHaveBeenCalled();
    }
    const closed = setup();
    await executeProposedAction(closed.dependencies, {
      ...input,
      openGates: [],
    });
    expect(closed.audit.opened).toEqual([]);
  });

  it("answers unavailable, runs no executor and settles nothing when the context is refused", async () => {
    const fixture = setup();
    fixture.audit.state.failWith = new Error("context refused");

    expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
      outcome: "unavailable",
    });
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(fixture.settle).not.toHaveBeenCalled();
  });

  it("hands the executor the begun payload, the proposal id as its key and the first confirmation's clock", async () => {
    const fixture = setup();
    await executeProposedAction(fixture.dependencies, input);

    const [context, executedPayload] = (fixture.execute.mock.calls[0] ??
      []) as unknown as [
      { clock: { now: () => Date }; idempotencyKey: string; ports: unknown },
      unknown,
    ];
    expect(executedPayload).toBe(payload);
    expect(context.idempotencyKey).toBe(proposalId);
    expect(context.clock.now()).toEqual(confirmedAt);
    expect(context.ports).toBe(fixture.ports);
  });

  it("returns a gate_closed answer before it takes the proposal", async () => {
    const fixture = setup();

    expect(
      await executeProposedAction(fixture.dependencies, {
        ...input,
        openGates: [],
      }),
    ).toEqual({ gate: "exa_search", outcome: "gate_closed" });
    expect(fixture.begin).not.toHaveBeenCalled();
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(fixture.settle).not.toHaveBeenCalled();
  });

  it.each([
    ["a tool with no executor", { toolName: "unknown_tool" }],
    ["another version of the tool", { toolVersion: 2 }],
    ["a name that is on the prototype", { toolName: "constructor" }],
  ])("never runs %s", async (_name, changed) => {
    const fixture = setup({
      load: { outcome: "loaded", proposal: { ...state, ...changed } },
    });
    expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
      outcome: "invalid_request",
    });
    expect(fixture.begin).not.toHaveBeenCalled();
  });

  it("runs a proposal of an older version the executor lists, and refuses one it does not", async () => {
    const listed = setup({
      executorVersion: 2,
      previousVersions: [1],
      toolVersion: 1,
    });
    expect(
      await executeProposedAction(listed.dependencies, input),
    ).toMatchObject({ outcome: "executed" });
    expect(listed.execute).toHaveBeenCalledOnce();

    for (const toolVersion of [0, 3]) {
      const refused = setup({
        executorVersion: 2,
        previousVersions: [1],
        toolVersion,
      });
      expect(await executeProposedAction(refused.dependencies, input)).toEqual({
        outcome: "invalid_request",
      });
      expect(refused.begin).not.toHaveBeenCalled();
    }
  });

  it("keeps the exact version for an executor that lists no older one", async () => {
    const fixture = setup({ executorVersion: 2, toolVersion: 1 });
    expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
      outcome: "invalid_request",
    });
    expect(fixture.begin).not.toHaveBeenCalled();
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"] as const)(
    "passes a %s from the read through, without beginning",
    async (outcome) => {
      const fixture = setup({ load: { outcome } });
      expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
        outcome,
      });
      expect(fixture.begin).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["replayed", "executed"],
    ["already_settled", "dismissed"],
  ] as const)(
    "answers %s from the stored result, without executing",
    async (outcome, status) => {
      const fixture = setup({
        begin: {
          confirmedAt,
          outcome,
          outcomeCode: "run_requested",
          result: { runId: "run-1" },
          status,
        },
      });
      expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
        outcome,
        outcomeCode: "run_requested",
        result: { runId: "run-1" },
        status,
      });
      expect(fixture.execute).not.toHaveBeenCalled();
      expect(fixture.settle).not.toHaveBeenCalled();
    },
  );

  it("answers a changed hash as stale, without executing", async () => {
    const fixture = setup({ begin: { outcome: "stale", status: "pending" } });
    expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
      outboxEventId: null,
      outcome: "stale",
      outcomeCode: null,
      result: null,
    });
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it.each([
    ["expired", "expired"],
    ["in_progress", "confirming"],
    ["conversation_archived", "pending"],
  ] as const)(
    "passes %s through, without executing",
    async (outcome, status) => {
      const fixture = setup({ begin: { outcome, status } });
      expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
        outcome,
      });
      expect(fixture.execute).not.toHaveBeenCalled();
    },
  );

  it.each(["actor_forbidden", "invalid_request", "not_found"] as const)(
    "passes a %s from begin through, without executing",
    async (outcome) => {
      const fixture = setup({ begin: { outcome } });
      expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
        outcome,
      });
      expect(fixture.execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["failed", "actor_forbidden"],
    ["stale", "not_current_version"],
  ] as const)(
    "settles a %s execution with its code and no result",
    async (status, outcomeCode) => {
      const fixture = setup({
        execution: { outcomeCode, result: null, status },
        settle: { outcome: "settled", status },
      });
      expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
        outboxEventId: null,
        outcome: status,
        outcomeCode,
        result: null,
      });
      expect(fixture.settle).toHaveBeenCalledWith(
        expect.objectContaining({ outcomeCode, result: null, status }),
      );
    },
  );

  it("settles nothing when the executor does not know whether it acted", async () => {
    const fixture = setup({ execution: { status: "unavailable" } });
    expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
      outcome: "unavailable",
    });
    expect(fixture.settle).not.toHaveBeenCalled();
  });

  it("settles nothing when the executor throws", async () => {
    const fixture = setup({ execution: new Error("CANARY-ERROR") });
    expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
      outcome: "unavailable",
    });
    expect(fixture.settle).not.toHaveBeenCalled();
  });

  it("says in progress when a takeover settled first", async () => {
    const fixture = setup({
      settle: { outcome: "stale", status: "confirming" },
    });
    expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
      outcome: "in_progress",
    });
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"] as const)(
    "is unavailable when the settle is refused as %s",
    async (outcome) => {
      const fixture = setup({ settle: { outcome } });
      expect(await executeProposedAction(fixture.dependencies, input)).toEqual({
        outcome: "unavailable",
      });
    },
  );

  it("is unavailable when a port throws, at any step", async () => {
    expect(
      await executeProposedAction(
        setup({ settle: new Error("down") }).dependencies,
        input,
      ),
    ).toEqual({ outcome: "unavailable" });
    const failingLoad = setup();
    failingLoad.load.mockRejectedValue(new Error("down"));
    expect(
      await executeProposedAction(failingLoad.dependencies, input),
    ).toEqual({ outcome: "unavailable" });
    const failingBegin = setup();
    failingBegin.begin.mockRejectedValue(new Error("down"));
    expect(
      await executeProposedAction(failingBegin.dependencies, input),
    ).toEqual({ outcome: "unavailable" });
    expect(failingBegin.execute).not.toHaveBeenCalled();
  });

  it("passes the excluded items to begin and keeps payload text out of what it settles and returns", async () => {
    const fixture = setup();
    const result = await executeProposedAction(fixture.dependencies, {
      ...input,
      excludedItemKeys: ["a"],
    });

    expect(fixture.begin).toHaveBeenCalledWith(
      expect.objectContaining({ excludedItemKeys: ["a"] }),
    );
    expect(JSON.stringify(fixture.settle.mock.calls)).not.toContain("CANARY");
    expect(JSON.stringify(result)).not.toContain("CANARY");
  });

  it("refuses a malformed hash before the begin door", async () => {
    const fixture = setup();
    expect(
      await executeProposedAction(fixture.dependencies, {
        ...input,
        expectedPayloadSha256: "nope",
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(fixture.execute).not.toHaveBeenCalled();
  });
});

describe("the executor table", () => {
  it("is frozen and holds one executor under its own name", () => {
    expect(Object.isFrozen(proposalExecutors)).toBe(true);
    for (const [name, executor] of Object.entries(proposalExecutors)) {
      expect(executor.name).toBe(name);
      expect(executor.version).toBeGreaterThanOrEqual(1);
    }
  });

  it("lets only the search proposal executor run an older version, version 1", () => {
    for (const [name, executor] of Object.entries(proposalExecutors)) {
      expect(executor.previousVersions, name).toEqual(
        name === "sourcing_propose_search" ? [1] : [],
      );
    }
  });

  it("holds the Role status executors, which run with every gate closed", () => {
    for (const name of ["roles_propose_activation", "roles_propose_archive"]) {
      expect(proposalExecutors).toHaveProperty(name);
      expect(
        proposalExecutors[name as keyof typeof proposalExecutors].gates,
      ).toEqual([]);
    }
  });
});
