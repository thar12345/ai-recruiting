// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assertChatPilot: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  dismissAgentProposedAction: vi.fn(),
  executeProposedAction: vi.fn(),
  loadAgentProposedAction: vi.fn(),
  loadWebServerConfig: vi.fn(),
  openAgentRuntimeGates: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  scheduleCommittedOutboxWake: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@provena/agent-tools/confirmation", () => ({
  executeProposedAction: mocks.executeProposedAction,
}));
vi.mock("@provena/application", () => ({
  dismissAgentProposedAction: mocks.dismissAgentProposedAction,
  loadAgentProposedAction: mocks.loadAgentProposedAction,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/features/chat/chat-pilot.server", () => ({
  assertChatPilot: mocks.assertChatPilot,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleCommittedOutboxWake,
}));
vi.mock("@/server/agent-runtime-gates", () => ({
  openAgentRuntimeGates: mocks.openAgentRuntimeGates,
}));

import {
  confirmProposedActionAction,
  dismissProposedActionAction,
  loadProposedActionAction,
} from "./proposal-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const proposalId = "00000000-0000-4000-8000-000000000201";
const confirmKey = "00000000-0000-4000-8000-000000000202";
const sha = "e".repeat(64);
const database = { close: mocks.close };
const withActor = {
  actorAuthUserId: actor.authUserId,
  actorMemberId: actor.id,
};

function form(fields: Record<string, string>): FormData {
  const submitted = new FormData();
  for (const [name, value] of Object.entries(fields))
    submitted.set(name, value);
  return submitted;
}

const confirmFields = {
  confirmKey,
  excludedItemKeys: "",
  expectedPayloadSha256: sha,
  proposalId,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.assertChatPilot.mockResolvedValue(undefined);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic",
  });
  mocks.createDatabase.mockReturnValue(database);
  mocks.close.mockResolvedValue(undefined);
  mocks.openAgentRuntimeGates.mockReturnValue(["exa_search"]);
  mocks.redirect.mockImplementation((path: string) => {
    throw new Error(`redirect:${path}`);
  });
});

describe("loadProposedActionAction", () => {
  const proposal = {
    canConfirm: true,
    conversationId: "00000000-0000-4000-8000-000000000301",
    excludedItemKeys: ["b"],
    expiresAt: new Date("2026-11-13T10:30:00.000Z"),
    items: [{ key: "a" }, { key: "b" }],
    lockVersion: "3",
    outcomeCode: null,
    payloadSha256: sha,
    proposalId,
    result: null,
    serverNow: new Date("2026-11-13T10:10:00.000Z"),
    status: "pending",
    tier: "spend",
    toolName: "sourcing_run_search",
    toolVersion: 1,
  };

  it("returns the card's live state with the time left by the database clock", async () => {
    mocks.loadAgentProposedAction.mockResolvedValue({
      outcome: "loaded",
      proposal,
    });

    expect(await loadProposedActionAction(form({ proposalId }))).toEqual({
      proposal: {
        canConfirm: true,
        excludedItemKeys: ["b"],
        items: [{ key: "a" }, { key: "b" }],
        lockVersion: "3",
        outcomeCode: null,
        payloadSha256: sha,
        remainingMs: 20 * 60 * 1000,
        result: null,
        status: "pending",
      },
      status: "loaded",
    });
    expect(mocks.loadAgentProposedAction).toHaveBeenCalledWith(database, {
      ...withActor,
      proposalId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("never reports time left below zero, and keeps the payload and tool out of the answer", async () => {
    mocks.loadAgentProposedAction.mockResolvedValue({
      outcome: "loaded",
      proposal: {
        ...proposal,
        expiresAt: new Date("2026-11-13T10:00:00.000Z"),
        status: "expired",
      },
    });

    const state = await loadProposedActionAction(form({ proposalId }));

    expect(state).toMatchObject({
      proposal: { remainingMs: 0, status: "expired" },
    });
    expect(JSON.stringify(state)).not.toContain("sourcing_run_search");
    expect(JSON.stringify(state)).not.toContain("conversationId");
  });

  it("sends a revoked Member away, and reads a missing proposal as not found", async () => {
    mocks.loadAgentProposedAction.mockResolvedValueOnce({
      outcome: "actor_forbidden",
    });
    await expect(
      loadProposedActionAction(form({ proposalId })),
    ).rejects.toThrow("redirect:/not-authorized");

    for (const outcome of ["not_found", "invalid_request"]) {
      mocks.loadAgentProposedAction.mockResolvedValueOnce({ outcome });
      expect(await loadProposedActionAction(form({ proposalId }))).toEqual({
        code: "not_found",
        status: "error",
      });
    }
  });

  it("refuses a malformed form before reading anything", async () => {
    for (const bad of [
      form({ proposalId: "not-an-id" }),
      form({ proposalId, extra: "x" }),
      form({}),
    ]) {
      expect(await loadProposedActionAction(bad)).toEqual({
        code: "not_found",
        status: "error",
      });
    }
    expect(mocks.loadAgentProposedAction).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("says unavailable when the read fails, and closes the database", async () => {
    mocks.loadAgentProposedAction.mockRejectedValue(new Error("down"));
    expect(await loadProposedActionAction(form({ proposalId }))).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("requires the Member and the chat pilot", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirect"));
    await expect(
      loadProposedActionAction(form({ proposalId })),
    ).rejects.toThrow("redirect");
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.assertChatPilot.mockRejectedValue(new Error("not found"));
    await expect(
      loadProposedActionAction(form({ proposalId })),
    ).rejects.toThrow("not found");
    expect(mocks.loadAgentProposedAction).not.toHaveBeenCalled();
  });
});

describe("confirmProposedActionAction", () => {
  const executed = {
    outboxEventId: "00000000-0000-4000-8000-000000000401",
    outcome: "executed",
    outcomeCode: "run_requested",
    result: { runId: "00000000-0000-4000-8000-000000000402" },
  };

  it("hands the Member, the gates and the click to the confirmation, and wakes the run's worker", async () => {
    mocks.executeProposedAction.mockResolvedValue(executed);

    expect(
      await confirmProposedActionAction(
        form({ ...confirmFields, excludedItemKeys: "a,b-2" }),
      ),
    ).toEqual({ status: "settled" });

    const [dependencies, input] = mocks.executeProposedAction.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(dependencies).toEqual({
      auditContext: database,
      card: database,
      confirmation: database,
      ports: database,
    });
    expect(input).toEqual({
      actor: withActor,
      confirmKey,
      correlationId: expect.any(String),
      excludedItemKeys: ["a", "b-2"],
      expectedPayloadSha256: sha,
      openGates: ["exa_search"],
      proposalId,
    });
    expect(mocks.openAgentRuntimeGates).toHaveBeenCalledWith(
      mocks.loadWebServerConfig,
    );
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith({
      correlationId: input.correlationId,
      outboxEventId: executed.outboxEventId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("wakes nothing for a run the command had already requested", async () => {
    mocks.executeProposedAction.mockResolvedValue({
      ...executed,
      outboxEventId: null,
    });
    expect(await confirmProposedActionAction(form(confirmFields))).toEqual({
      status: "settled",
    });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it.each([
    [
      {
        outcome: "partially_executed",
        outboxEventId: null,
        outcomeCode: "x",
        result: null,
      },
      { status: "settled" },
    ],
    [
      {
        outcome: "failed",
        outboxEventId: null,
        outcomeCode: "run_active",
        result: null,
      },
      { status: "settled" },
    ],
    [
      {
        outcome: "stale",
        outboxEventId: null,
        outcomeCode: "not_current_version",
        result: null,
      },
      { status: "settled" },
    ],
    [
      {
        outcome: "stale",
        outboxEventId: null,
        outcomeCode: null,
        result: null,
      },
      { code: "stale", status: "error" },
    ],
    [
      {
        outcome: "replayed",
        outcomeCode: "run_requested",
        result: null,
        status: "executed",
      },
      { status: "settled" },
    ],
    [
      {
        outcome: "already_settled",
        outcomeCode: null,
        result: null,
        status: "dismissed",
      },
      { status: "settled" },
    ],
    [{ outcome: "expired" }, { status: "settled" }],
    [{ outcome: "in_progress" }, { status: "in_progress" }],
    [
      { gate: "exa_search", outcome: "gate_closed" },
      { code: "gate_closed", status: "error" },
    ],
    [
      { outcome: "conversation_archived" },
      { code: "archived", status: "error" },
    ],
    [{ outcome: "not_found" }, { code: "not_found", status: "error" }],
    [{ outcome: "invalid_request" }, { code: "invalid", status: "error" }],
    [{ outcome: "unavailable" }, { code: "unavailable", status: "error" }],
  ])("maps %j to %j", async (outcome, state) => {
    mocks.executeProposedAction.mockResolvedValue(outcome);
    expect(await confirmProposedActionAction(form(confirmFields))).toEqual(
      state,
    );
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("sends a revoked Member to the not-authorized page", async () => {
    mocks.executeProposedAction.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await expect(
      confirmProposedActionAction(form(confirmFields)),
    ).rejects.toThrow("redirect:/not-authorized");
  });

  it("answers unavailable, without calling anything else, when the command throws", async () => {
    mocks.executeProposedAction.mockRejectedValue(new Error("CANARY"));
    const state = await confirmProposedActionAction(form(confirmFields));
    expect(state).toEqual({ code: "unavailable", status: "error" });
    expect(JSON.stringify(state)).not.toContain("CANARY");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["a missing key", { ...confirmFields, confirmKey: undefined }],
    ["a malformed key", { ...confirmFields, confirmKey: "k" }],
    ["a malformed hash", { ...confirmFields, expectedPayloadSha256: "ABC" }],
    ["an extra field", { ...confirmFields, tool: "x" }],
    ["a malformed proposal id", { ...confirmFields, proposalId: "p" }],
  ])("refuses a form with %s before any database", async (_name, fields) => {
    const submitted = form(
      Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      ) as Record<string, string>,
    );
    expect(await confirmProposedActionAction(submitted)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.executeProposedAction).not.toHaveBeenCalled();
  });

  it("refuses a field submitted twice", async () => {
    const submitted = form(confirmFields);
    submitted.append("proposalId", proposalId);
    expect(await confirmProposedActionAction(submitted)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.executeProposedAction).not.toHaveBeenCalled();
  });

  it("requires the Member and the chat pilot before the command", async () => {
    mocks.assertChatPilot.mockRejectedValue(new Error("not found"));
    await expect(
      confirmProposedActionAction(form(confirmFields)),
    ).rejects.toThrow("not found");
    expect(mocks.executeProposedAction).not.toHaveBeenCalled();
  });
});

describe("dismissProposedActionAction", () => {
  const fields = { expectedLockVersion: "4", proposalId };

  it("dismisses with the version the card read", async () => {
    mocks.dismissAgentProposedAction.mockResolvedValue({
      lockVersion: "5",
      outcome: "dismissed",
      status: "dismissed",
    });
    expect(await dismissProposedActionAction(form(fields))).toEqual({
      status: "dismissed",
    });
    expect(mocks.dismissAgentProposedAction).toHaveBeenCalledWith(database, {
      ...withActor,
      correlationId: expect.any(String),
      expectedLockVersion: "4",
      proposalId,
    });
  });

  it.each([
    [
      { outcome: "already_settled", lockVersion: "5", status: "executed" },
      { status: "settled" },
    ],
    [
      { outcome: "expired", lockVersion: "5", status: "expired" },
      { status: "settled" },
    ],
    [
      { outcome: "in_progress", lockVersion: "5", status: "confirming" },
      { status: "settled" },
    ],
    [
      { outcome: "conflict", lockVersion: "5", status: "pending" },
      { code: "conflict", status: "error" },
    ],
    [{ outcome: "not_found" }, { code: "not_found", status: "error" }],
    [{ outcome: "invalid_request" }, { code: "invalid", status: "error" }],
  ])("maps %j to %j", async (outcome, state) => {
    mocks.dismissAgentProposedAction.mockResolvedValue(outcome);
    expect(await dismissProposedActionAction(form(fields))).toEqual(state);
  });

  it("sends a revoked Member away and says unavailable when the door fails", async () => {
    mocks.dismissAgentProposedAction.mockResolvedValueOnce({
      outcome: "actor_forbidden",
    });
    await expect(dismissProposedActionAction(form(fields))).rejects.toThrow(
      "redirect:/not-authorized",
    );
    mocks.dismissAgentProposedAction.mockRejectedValueOnce(new Error("down"));
    expect(await dismissProposedActionAction(form(fields))).toEqual({
      code: "unavailable",
      status: "error",
    });
  });

  it("refuses a malformed version or an extra field before any database", async () => {
    for (const bad of [
      form({ ...fields, expectedLockVersion: "-1" }),
      form({ ...fields, expectedLockVersion: "01" }),
      form({ ...fields, extra: "x" }),
      form({ proposalId }),
    ]) {
      expect(await dismissProposedActionAction(bad)).toEqual({
        code: "invalid",
        status: "error",
      });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
