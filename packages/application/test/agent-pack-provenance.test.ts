import { describe, expect, it, vi } from "vitest";

import {
  verifyAgentPackProvenance,
  type AgentConversationToolCallItem,
  type AgentJobWatch,
  type VerifyAgentPackProvenanceCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const command: VerifyAgentPackProvenanceCommand = {
  ...actor,
  conversationId: id(10),
  packId: id(20),
  roleId: id(30),
  toolCallId: id(40),
  turnId: id(50),
};

const packResult = (packId: string, roleId: string) => ({
  data: {
    createdAt: "2026-11-14T10:00:00.000Z",
    matchCandidates: [],
    matches: 0,
    nearMissCandidates: [],
    nearMisses: 0,
    packId,
    requirements: [],
    roleId,
    runNumber: 1,
    status: "completed",
    threadId: id(60),
    threadNumber: 1,
  },
  replayed: false,
  status: "ok",
});

const listResult = (roleId: string, packIds: readonly string[]) => ({
  data: {
    packs: packIds.map((packId) => ({
      createdAt: "2026-11-14T10:00:00.000Z",
      matches: 0,
      nearMisses: 0,
      packId,
      readable: true,
      runNumber: 1,
      source: "exa_search",
      status: "completed",
      threadId: id(60),
      threadNumber: 1,
    })),
    roleId,
    total: packIds.length,
  },
  replayed: false,
  status: "ok",
});

function call(
  overrides: Partial<AgentConversationToolCallItem> = {},
): AgentConversationToolCallItem {
  return {
    checkedPersonIds: [],
    completedAt: new Date("2026-11-14T10:00:01.000Z"),
    id: command.toolCallId,
    kind: "tool_call",
    ordinal: 2,
    outcomeReason: null,
    personalData: "none",
    redactedAt: null,
    result: packResult(command.packId, command.roleId) as never,
    resultKind: "sourcing_pack",
    startedAt: new Date("2026-11-14T10:00:00.000Z"),
    status: "ok",
    suppressedPersonIds: [],
    tier: "read",
    toolName: "sourcing_get_pack",
    toolVersion: 1,
    turnId: command.turnId,
    ...overrides,
  } as AgentConversationToolCallItem;
}

function watch(overrides: Partial<AgentJobWatch> = {}): AgentJobWatch {
  return {
    costCapMicroUsd: null,
    costMicroUsd: null,
    failureCode: null,
    matchCount: 3,
    nearMissCount: 1,
    roleId: command.roleId,
    runId: command.packId,
    runNumber: 1,
    scannedCount: 10,
    settledAt: new Date("2026-11-14T10:00:05.000Z"),
    state: "done",
    toolCallId: command.toolCallId,
    watchId: id(70),
    ...overrides,
  };
}

function port(
  items: readonly AgentConversationToolCallItem[],
  watches: readonly AgentJobWatch[] = [],
) {
  return {
    loadAgentConversation: vi.fn().mockResolvedValue({
      outcome: "loaded",
      page: { conversation: {}, hasMore: false, items, turns: [] },
    }),
    loadAgentJobWatches: vi.fn().mockResolvedValue({
      outcome: "loaded",
      watches,
    }),
  };
}

describe("verifyAgentPackProvenance", () => {
  it("binds a pack to the sourcing_get_pack call that read it", async () => {
    const fake = port([call()]);
    await expect(verifyAgentPackProvenance(fake, command)).resolves.toEqual({
      outcome: "bound",
    });
    expect(fake.loadAgentConversation).toHaveBeenCalledWith({
      ...actor,
      beforeOrdinal: null,
      conversationId: command.conversationId,
      limit: 200,
    });
    // A result that names the pack needs no watch.
    expect(fake.loadAgentJobWatches).not.toHaveBeenCalled();
  });

  it("binds a pack a sourcing_list_packs call listed, case-insensitively", async () => {
    const fake = port([
      call({
        result: listResult(command.roleId.toUpperCase(), [
          id(21),
          command.packId.toUpperCase(),
        ]) as never,
        resultKind: "sourcing_pack_list",
        toolName: "sourcing_list_packs",
      }),
    ]);
    await expect(
      verifyAgentPackProvenance(fake, {
        ...command,
        toolCallId: command.toolCallId.toUpperCase(),
        turnId: id(50).toUpperCase(),
      }),
    ).resolves.toEqual({ outcome: "bound" });
  });

  it("binds the proposal call whose finished job watch is that run", async () => {
    const proposal = call({
      result: { status: "proposed" } as never,
      resultKind: "sourcing_search_proposal",
      status: "proposed",
      toolName: "sourcing_propose_search",
    });
    await expect(
      verifyAgentPackProvenance(port([proposal], [watch()]), command),
    ).resolves.toEqual({ outcome: "bound" });
  });

  it.each([
    ["a pack the call's result does not name", { packId: id(99) }],
    ["a Role the call's result does not name", { roleId: id(99) }],
  ])("does not bind %s", async (_label, other) => {
    await expect(
      verifyAgentPackProvenance(port([call()]), { ...command, ...other }),
    ).resolves.toEqual({ outcome: "unbound" });
  });

  it("does not bind a list that omits the pack, or names another Role", async () => {
    for (const result of [
      listResult(command.roleId, [id(21), id(22)]),
      listResult(id(99), [command.packId]),
    ]) {
      await expect(
        verifyAgentPackProvenance(
          port([
            call({
              result: result as never,
              resultKind: "sourcing_pack_list",
              toolName: "sourcing_list_packs",
            }),
          ]),
          command,
        ),
      ).resolves.toEqual({ outcome: "unbound" });
    }
  });

  it("does not bind a tool call this conversation does not hold", async () => {
    const fake = port([call({ id: id(41) })]);
    await expect(verifyAgentPackProvenance(fake, command)).resolves.toEqual({
      outcome: "unbound",
    });
  });

  it("checks only the call and the pack when no turn is named", async () => {
    await expect(
      verifyAgentPackProvenance(port([call({ turnId: id(51) })]), {
        ...command,
        turnId: null,
      }),
    ).resolves.toEqual({ outcome: "bound" });
  });

  it("does not bind a turn that is not the call's turn", async () => {
    await expect(
      verifyAgentPackProvenance(port([call({ turnId: id(51) })]), command),
    ).resolves.toEqual({ outcome: "unbound" });
  });

  it.each([
    ["a result that was redacted", { redactedAt: new Date(), result: null }],
    ["a call that did not finish", { result: null, status: "running" }],
    ["another tool's result", { toolName: "role_get_detail" }],
  ])("does not bind %s", async (_label, overrides) => {
    await expect(
      verifyAgentPackProvenance(
        port([call(overrides as Partial<AgentConversationToolCallItem>)]),
        command,
      ),
    ).resolves.toEqual({ outcome: "unbound" });
  });

  it.each([
    ["a watch of another call", watch({ toolCallId: id(41) })],
    ["a watch of another run", watch({ runId: id(99) })],
    ["a watch of another Role", watch({ roleId: id(99) })],
    ["a watch of no Role", watch({ roleId: null })],
    ["a watch still running", watch({ state: "searching" })],
    ["a watch that failed", watch({ state: "failed" })],
  ])("does not bind a proposal with %s", async (_label, other) => {
    const proposal = call({
      result: { status: "proposed" } as never,
      resultKind: "sourcing_search_proposal",
      status: "proposed",
      toolName: "sourcing_propose_search",
    });
    await expect(
      verifyAgentPackProvenance(port([proposal], [other]), command),
    ).resolves.toEqual({ outcome: "unbound" });
  });

  it("passes an actor refusal through and treats an unreadable chat as unbound", async () => {
    const forbidden = {
      loadAgentConversation: vi
        .fn()
        .mockResolvedValue({ outcome: "actor_forbidden" }),
      loadAgentJobWatches: vi.fn(),
    };
    await expect(
      verifyAgentPackProvenance(forbidden, command),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    const missing = {
      loadAgentConversation: vi
        .fn()
        .mockResolvedValue({ outcome: "not_found" }),
      loadAgentJobWatches: vi.fn(),
    };
    await expect(verifyAgentPackProvenance(missing, command)).resolves.toEqual({
      outcome: "unbound",
    });
  });

  it("refuses a malformed command before any read", async () => {
    const fake = port([call()]);
    for (const bad of [
      { conversationId: "not-an-id" },
      { packId: "x" },
      { roleId: "x" },
      { toolCallId: "x" },
      { turnId: "x" },
      { actorMemberId: "x" },
    ]) {
      await expect(
        verifyAgentPackProvenance(fake, { ...command, ...bad }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(fake.loadAgentConversation).not.toHaveBeenCalled();
  });
});
