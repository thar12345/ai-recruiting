// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  redirect: vi.fn(),
  refresh: vi.fn(),
  requestSourcingChatTurn: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  saveSourcingStrategyEdit: vi.fn(),
  scheduleCommittedOutboxWake: vi.fn(),
  setSourcingStrategyApproval: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("next/cache", () => ({
  refresh: mocks.refresh,
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleCommittedOutboxWake,
}));

import {
  removeSourcingStrategyFilterAction,
  sendSourcingMessageAction,
  setSourcingStrategyApprovalAction,
} from "./sourcing-actions";
import {
  idleSourcingActionState,
  idleSourcingApprovalActionState,
  idleSourcingChatActionState,
} from "./sourcing-action-state";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const versionId = "00000000-0000-4000-8000-000000000401";
const strategyId = "00000000-0000-4000-8000-000000000501";
const idempotencyKey = "00000000-0000-4000-8000-000000000601";

const spec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

function removeChipForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    chipKey: "current_title|include|Founding Account Executive",
    currentVersionId: versionId,
    idempotencyKey,
    lockVersion: "1",
    roleId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function loadedWorkspace() {
  return Object.freeze({
    approval: null,
    currentVersion: Object.freeze({
      changeReason: null,
      createdAt: new Date("2026-09-17T00:00:00.000Z"),
      createdByName: "Sourcing CPL",
      criteriaDisplayText: "No ranking criteria yet.",
      filtersDisplayText: "current title includes Founding Account Executive",
      id: versionId,
      source: "human_edit",
      spec,
      versionNumber: 1,
    }),
    currentVersionId: versionId,
    latestApprovedVersionId: null,
    lockVersion: BigInt(1),
    outcome: "loaded",
    roleBrainApproved: true,
    runActive: false,
    strategyId,
    turns: Object.freeze([]),
  });
}

function setUpDatabase() {
  mocks.requireActiveMember.mockResolvedValue(
    Object.freeze({ authUserId: actorAuthUserId, id: actorMemberId }),
  );
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue(
    Object.freeze({
      close: mocks.close,
      loadSourcingWorkspace: mocks.loadSourcingWorkspace,
      requestSourcingChatTurn: mocks.requestSourcingChatTurn,
      saveSourcingStrategyEdit: mocks.saveSourcingStrategyEdit,
      setSourcingStrategyApproval: mocks.setSourcingStrategyApproval,
    }),
  );
}

describe("removeSourcingStrategyFilterAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("saves the removal and reports the new version", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    mocks.saveSourcingStrategyEdit.mockResolvedValue(
      Object.freeze({
        lockVersion: BigInt(2),
        outcome: "saved",
        strategyId,
        versionId: "00000000-0000-4000-8000-000000000402",
        versionNumber: 2,
      }),
    );

    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm(),
    );

    expect(result).toEqual({
      lockVersion: "2",
      status: "success",
      versionId: "00000000-0000-4000-8000-000000000402",
      versionNumber: 2,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing`,
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports invalid-request on malformed form data", async () => {
    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm({ idempotencyKey: "not-a-uuid" }),
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports invalid-request on an unexpected extra field", async () => {
    const form = removeChipForm();
    form.set("extra", "value");
    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
  });

  it("reports unavailable when the database throws", async () => {
    mocks.loadSourcingWorkspace.mockRejectedValue(new Error("boom"));
    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("redirects a forbidden actor", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      Object.freeze({ outcome: "actor_forbidden" }),
    );
    await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("reports a conflict and refreshes the stale chips", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    mocks.saveSourcingStrategyEdit.mockResolvedValue(
      Object.freeze({
        lockVersion: null,
        outcome: "conflict",
        strategyId: null,
        versionId: null,
        versionNumber: null,
      }),
    );
    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm(),
    );
    expect(result).toEqual({ code: "conflict", status: "error" });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing`,
    );
  });

  it.each([
    ["role_locked", "role-locked"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_not_found", "not-found"],
    ["invalid_request", "invalid-request"],
  ] as const)("maps the save outcome %s to %s", async (outcome, code) => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    mocks.saveSourcingStrategyEdit.mockResolvedValue(
      Object.freeze({
        lockVersion: null,
        outcome,
        strategyId: null,
        versionId: null,
        versionNumber: null,
      }),
    );
    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm(),
    );
    expect(result).toEqual({ code, status: "error" });
  });

  it("reports not-found for a chip that is no longer part of the strategy", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm({ chipKey: "unknown|include|nothing" }),
    );
    expect(result).toEqual({ code: "not-found", status: "error" });
    expect(mocks.saveSourcingStrategyEdit).not.toHaveBeenCalled();
  });

  it("reports a conflict without saving when the posted version is stale", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm({ lockVersion: "0" }),
    );
    expect(result).toEqual({ code: "conflict", status: "error" });
    expect(mocks.saveSourcingStrategyEdit).not.toHaveBeenCalled();
  });
});

const outboxEventId = "00000000-0000-4000-8000-000000000701";
const turnId = "00000000-0000-4000-8000-000000000702";
const jobId = "00000000-0000-4000-8000-000000000703";
const aiRunId = "00000000-0000-4000-8000-000000000704";

function sendMessageForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    idempotencyKey,
    message: "Find founding account executives",
    roleId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("sendSourcingMessageAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("writes the turn and schedules the outbox wake", async () => {
    mocks.requestSourcingChatTurn.mockResolvedValue({
      aiRunId,
      companyId: "00000000-0000-4000-8000-000000000705",
      jobId,
      outboxEventId,
      outcome: "created",
      roleId,
      strategyId: null,
      turnId,
      wasReplayed: false,
    });

    const result = await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm(),
    );

    expect(result).toEqual({ status: "sent" });
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing`,
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports invalid-request on a blank message", async () => {
    const result = await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm({ message: "   " }),
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports invalid-request on an unexpected extra field", async () => {
    const form = sendMessageForm();
    form.set("extra", "value");
    const result = await sendSourcingMessageAction(
      idleSourcingChatActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
  });

  it("reports unavailable when the database throws", async () => {
    mocks.requestSourcingChatTurn.mockRejectedValue(new Error("boom"));
    const result = await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("redirects a forbidden actor", async () => {
    mocks.requestSourcingChatTurn.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it.each([
    ["turn_in_flight", "turn-in-flight"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_locked", "role-locked"],
    ["role_not_found", "not-found"],
    ["prompt_unavailable", "unavailable"],
    ["idempotency_conflict", "turn-in-flight"],
    // `invalid_request` at the door means a shape the web's own zod schema
    // should already have refused; it still surfaces as a conflict rather
    // than a silent success, following `campaign-copy-draft.ts`'s identical
    // collapse of the same outcome.
    ["invalid_request", "turn-in-flight"],
  ] as const)("maps the request outcome %s to %s", async (outcome, code) => {
    mocks.requestSourcingChatTurn.mockResolvedValue({ outcome });
    const result = await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm(),
    );
    expect(result).toEqual({ code, status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });
});

function approveForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    approved: "true",
    lockVersion: "1",
    roleId,
    versionId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("setSourcingStrategyApprovalAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
  });

  it("approves the current version", async () => {
    mocks.setSourcingStrategyApproval.mockResolvedValue({
      latestApprovedVersionId: versionId,
      lockVersion: BigInt(2),
      outcome: "approved",
      strategyId,
    });

    const result = await setSourcingStrategyApprovalAction(
      idleSourcingApprovalActionState,
      approveForm(),
    );

    expect(result).toEqual({ approved: true, status: "success" });
    expect(mocks.setSourcingStrategyApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approved: true, roleId }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing`,
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("withdraws approval", async () => {
    mocks.setSourcingStrategyApproval.mockResolvedValue({
      latestApprovedVersionId: null,
      lockVersion: BigInt(2),
      outcome: "withdrawn",
      strategyId,
    });

    const result = await setSourcingStrategyApprovalAction(
      idleSourcingApprovalActionState,
      approveForm({ approved: "false" }),
    );

    expect(result).toEqual({ approved: false, status: "success" });
  });

  it("reports invalid-request on an unexpected extra field", async () => {
    const form = approveForm();
    form.set("extra", "value");
    const result = await setSourcingStrategyApprovalAction(
      idleSourcingApprovalActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports unavailable when the database throws", async () => {
    mocks.setSourcingStrategyApproval.mockRejectedValue(new Error("boom"));
    const result = await setSourcingStrategyApprovalAction(
      idleSourcingApprovalActionState,
      approveForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
  });

  it("redirects a forbidden actor", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await setSourcingStrategyApprovalAction(
      idleSourcingApprovalActionState,
      approveForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("reports a conflict and refreshes without calling the door when the version is stale", async () => {
    const result = await setSourcingStrategyApprovalAction(
      idleSourcingApprovalActionState,
      approveForm({ versionId: "00000000-0000-4000-8000-000000000999" }),
    );
    expect(result).toEqual({ code: "conflict", status: "error" });
    expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing`,
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ["role_locked", "role-locked"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_not_found", "not-found"],
    ["strategy_empty", "strategy-empty"],
    ["run_active", "run-active"],
    ["invalid_request", "invalid-request"],
  ] as const)("maps the door outcome %s to %s", async (outcome, code) => {
    mocks.setSourcingStrategyApproval.mockResolvedValue({
      latestApprovedVersionId: null,
      lockVersion: null,
      outcome,
      strategyId: null,
    });
    const result = await setSourcingStrategyApprovalAction(
      idleSourcingApprovalActionState,
      approveForm(),
    );
    expect(result).toEqual({ code, status: "error" });
  });
});
