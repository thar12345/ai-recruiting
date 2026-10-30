// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activateRoleForSourcing: vi.fn(),
  applySourcingAnalysisSuggestion: vi.fn(),
  archiveSourcingChatThread: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  createSourcingChatThread: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  redirect: vi.fn(),
  refresh: vi.fn(),
  renameSourcingChatThread: vi.fn(),
  requestSourcingChatTurn: vi.fn(),
  requestSourcingRun: vi.fn(),
  requestSourcingRunRescore: vi.fn(),
  requireActiveMember: vi.fn(),
  restoreSourcingChatThread: vi.fn(),
  revalidatePath: vi.fn(),
  saveSourcingChecklistTuning: vi.fn(),
  saveSourcingStrategyEdit: vi.fn(),
  scheduleCommittedOutboxWake: vi.fn(),
  setSourcingAnalysisSuggestionStatus: vi.fn(),
  setSourcingStrategyApproval: vi.fn(),
  stopSourcingChatTurn: vi.fn(),
  stopSourcingRun: vi.fn(),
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
  activateRoleForSourcingAction,
  analyzeSourcingStrategyAction,
  answerSourcingChatQuestionsAction,
  applySourcingAnalysisSuggestionAction,
  archiveSourcingChatThreadAction,
  createSourcingChatThreadAction,
  findMoreSourcingMatchesAction,
  removeSourcingStrategyFilterAction,
  renameSourcingChatThreadAction,
  restoreSourcingChatThreadAction,
  runSourcingSearchAction,
  requestSourcingRunRescoreAction,
  saveSourcingChecklistTuningAction,
  sendSourcingMessageAction,
  setSourcingAnalysisSuggestionStatusAction,
  setSourcingStrategyApprovalAction,
  stopSourcingMessageAction,
  stopSourcingRunAction,
} from "./sourcing-actions";
import {
  idleSourcingActivationActionState,
  idleSourcingActionState,
  idleSourcingAnalysisActionState,
  idleSourcingAnalysisSuggestionActionState,
  idleSourcingApprovalActionState,
  idleSourcingChatActionState,
  idleSourcingChatAnswerActionState,
  idleSourcingChatStopActionState,
  idleSourcingChecklistTuningActionState,
  idleSourcingRunActionState,
  idleSourcingRescoreActionState,
  idleSourcingRunStopActionState,
  idleSourcingThreadActionState,
} from "./sourcing-action-state";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const versionId = "00000000-0000-4000-8000-000000000401";
const strategyId = "00000000-0000-4000-8000-000000000501";
const idempotencyKey = "00000000-0000-4000-8000-000000000601";
const companyId = "00000000-0000-4000-8000-000000000701";
const brainVersionId = "00000000-0000-4000-8000-000000000801";

function activationForm(overrides: Readonly<Record<string, string>> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    roleId,
    roleLockVersion: "7",
    timeZone: "America/Toronto",
    companyId,
    roleBrainVersionId: brainVersionId,
    companyBrainVersionId: "",
    strategyId,
    strategyVersionId: versionId,
    strategyLockVersion: "9",
    idempotencyKey,
    ...overrides,
  }))
    form.set(key, value);
  return form;
}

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
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function loadedWorkspace() {
  return Object.freeze({
    activeRun: null,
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
    latestEstimate: null,
    latestRun: null,
    lockVersion: BigInt(1),
    outcome: "loaded",
    roleBrainApproved: true,
    runActive: false,
    strategyId,
    threads: Object.freeze([]),
    turns: Object.freeze([]),
  });
}

function expectRefreshBeforeRedirect() {
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
  expect(mocks.refresh.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.redirect.mock.invocationCallOrder[0] ?? Number.NEGATIVE_INFINITY,
  );
}

function setUpDatabase() {
  mocks.requireActiveMember.mockResolvedValue(
    Object.freeze({ authUserId: actorAuthUserId, id: actorMemberId }),
  );
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue(
    Object.freeze({
      close: mocks.close,
      activateRoleForSourcing: mocks.activateRoleForSourcing,
      applySourcingAnalysisSuggestion: mocks.applySourcingAnalysisSuggestion,
      archiveSourcingChatThread: mocks.archiveSourcingChatThread,
      createSourcingChatThread: mocks.createSourcingChatThread,
      loadSourcingWorkspace: mocks.loadSourcingWorkspace,
      renameSourcingChatThread: mocks.renameSourcingChatThread,
      requestSourcingChatTurn: mocks.requestSourcingChatTurn,
      requestSourcingRun: mocks.requestSourcingRun,
      requestSourcingRunRescore: mocks.requestSourcingRunRescore,
      restoreSourcingChatThread: mocks.restoreSourcingChatThread,
      saveSourcingChecklistTuning: mocks.saveSourcingChecklistTuning,
      saveSourcingStrategyEdit: mocks.saveSourcingStrategyEdit,
      setSourcingAnalysisSuggestionStatus:
        mocks.setSourcingAnalysisSuggestionStatus,
      setSourcingStrategyApproval: mocks.setSourcingStrategyApproval,
      stopSourcingChatTurn: mocks.stopSourcingChatTurn,
      stopSourcingRun: mocks.stopSourcingRun,
    }),
  );
}

describe("activateRoleForSourcingAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("passes the exact viewed fence and only refreshes Role views", async () => {
    mocks.activateRoleForSourcing.mockResolvedValue({ outcome: "activated" });
    expect(
      await activateRoleForSourcingAction(
        idleSourcingActivationActionState,
        activationForm(),
      ),
    ).toEqual({ status: "success" });
    expect(mocks.activateRoleForSourcing).toHaveBeenCalledWith(
      expect.objectContaining({
        actorAuthUserId,
        actorMemberId,
        roleId,
        expectedRoleLockVersion: BigInt(7),
        reviewedTimeZone: "America/Toronto",
        expectedCompanyId: companyId,
        expectedRoleBrainVersionId: brainVersionId,
        expectedCompanyBrainVersionId: null,
        expectedStrategyId: strategyId,
        expectedStrategyVersionId: versionId,
        expectedStrategyLockVersion: BigInt(9),
        idempotencyKey,
      }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("accepts exact idempotent replay without another search", async () => {
    mocks.activateRoleForSourcing.mockResolvedValue({ outcome: "replayed" });
    expect(
      await activateRoleForSourcingAction(
        idleSourcingActivationActionState,
        activationForm(),
      ),
    ).toEqual({ status: "success" });
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
  });

  it("rejects malformed, extra and duplicate operands before a database call", async () => {
    const malformed = activationForm({ roleLockVersion: "-1" });
    const extra = activationForm();
    extra.set("unreviewed", "value");
    const duplicate = activationForm();
    duplicate.append("companyId", companyId);
    for (const form of [malformed, extra, duplicate]) {
      expect(
        await activateRoleForSourcingAction(
          idleSourcingActivationActionState,
          form,
        ),
      ).toEqual({ status: "error", code: "invalid-request" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refreshes a stale view but never rewrites its submitted fence", async () => {
    mocks.activateRoleForSourcing.mockResolvedValue({ outcome: "conflict" });
    expect(
      await activateRoleForSourcingAction(
        idleSourcingActivationActionState,
        activationForm({ strategyLockVersion: "8" }),
      ),
    ).toEqual({ status: "error", code: "conflict" });
    expect(mocks.activateRoleForSourcing).toHaveBeenCalledWith(
      expect.objectContaining({ expectedStrategyLockVersion: BigInt(8) }),
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("authenticates before writing and redirects a protected refusal", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("not a Member"));
    await expect(
      activateRoleForSourcingAction(
        idleSourcingActivationActionState,
        activationForm(),
      ),
    ).rejects.toThrow("not a Member");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    mocks.activateRoleForSourcing.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await activateRoleForSourcingAction(
      idleSourcingActivationActionState,
      activationForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });
});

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
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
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
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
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
    threadId: strategyId,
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
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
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

function stopMessageForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    roleId,
    threadId: strategyId,
    turnId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("stopSourcingMessageAction (PRO-454)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("stops the turn, hands the words back and refreshes the page", async () => {
    mocks.stopSourcingChatTurn.mockResolvedValue({
      memberMessage: "Find founding account executives",
      outcome: "stopped",
      turnId,
    });

    const result = await stopSourcingMessageAction(
      idleSourcingChatStopActionState,
      stopMessageForm(),
    );

    expect(result).toEqual({
      memberMessage: "Find founding account executives",
      status: "stopped",
    });
    expect(mocks.stopSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        actorAuthUserId,
        actorMemberId,
        roleId,
        strategyId,
        turnId,
      }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers a repeated stop the same way", async () => {
    mocks.stopSourcingChatTurn.mockResolvedValue({
      memberMessage: "Find founding account executives",
      outcome: "already_stopped",
      turnId,
    });

    const result = await stopSourcingMessageAction(
      idleSourcingChatStopActionState,
      stopMessageForm(),
    );

    expect(result).toEqual({
      memberMessage: "Find founding account executives",
      status: "stopped",
    });
  });

  it.each([
    [{ roleId: "not-a-uuid" }],
    [{ threadId: "" }],
    [{ turnId: "not-a-uuid" }],
  ])(
    "reports invalid-request without opening the database: %j",
    async (overrides) => {
      const result = await stopSourcingMessageAction(
        idleSourcingChatStopActionState,
        stopMessageForm(overrides),
      );

      expect(result).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("reports invalid-request on an unexpected extra or missing field", async () => {
    const extra = stopMessageForm();
    extra.set("message", "a different message");
    const missing = new FormData();
    missing.set("roleId", roleId);
    missing.set("threadId", strategyId);

    for (const form of [extra, missing]) {
      expect(
        await stopSourcingMessageAction(idleSourcingChatStopActionState, form),
      ).toEqual({ code: "invalid-request", status: "error" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports unavailable when the database throws", async () => {
    mocks.stopSourcingChatTurn.mockRejectedValue(new Error("boom"));

    const result = await stopSourcingMessageAction(
      idleSourcingChatStopActionState,
      stopMessageForm(),
    );

    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("redirects a forbidden actor", async () => {
    mocks.stopSourcingChatTurn.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await stopSourcingMessageAction(
      idleSourcingChatStopActionState,
      stopMessageForm(),
    );

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("refreshes so the answer shows when the turn finished first", async () => {
    mocks.stopSourcingChatTurn.mockResolvedValue({
      outcome: "already_settled",
    });

    const result = await stopSourcingMessageAction(
      idleSourcingChatStopActionState,
      stopMessageForm(),
    );

    expect(result).toEqual({ code: "already-finished", status: "error" });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ["role_locked", "role-locked"],
    ["role_not_found", "not-found"],
    ["thread_not_found", "not-found"],
    ["turn_not_found", "not-found"],
    ["invalid_request", "invalid-request"],
  ] as const)("maps the stop outcome %s to %s", async (outcome, code) => {
    mocks.stopSourcingChatTurn.mockResolvedValue({ outcome });

    const result = await stopSourcingMessageAction(
      idleSourcingChatStopActionState,
      stopMessageForm(),
    );

    expect(result).toEqual({ code, status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

const stoppedRunId = "00000000-0000-4000-8000-000000000802";

function stopRunForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    roleId,
    runId: stoppedRunId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("stopSourcingRunAction (PRO-454)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it.each(["stopped", "already_stopped"] as const)(
    "answers %s the same way and refreshes the page",
    async (outcome) => {
      mocks.stopSourcingRun.mockResolvedValue({
        outcome,
        runId: stoppedRunId,
      });

      const result = await stopSourcingRunAction(
        idleSourcingRunStopActionState,
        stopRunForm(),
      );

      expect(result).toEqual({ status: "stopped" });
      expect(mocks.stopSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({
          actorAuthUserId,
          actorMemberId,
          roleId,
          runId: stoppedRunId,
        }),
      );
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [{ roleId: "not-a-uuid" }],
    [{ runId: "" }],
    [{ runId: "not-a-uuid" }],
  ])(
    "reports invalid-request without opening the database: %j",
    async (overrides) => {
      const result = await stopSourcingRunAction(
        idleSourcingRunStopActionState,
        stopRunForm(overrides),
      );

      expect(result).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("reports invalid-request on an unexpected extra or missing field", async () => {
    const extra = stopRunForm();
    extra.set("threadId", strategyId);
    const missing = new FormData();
    missing.set("roleId", roleId);

    for (const form of [extra, missing]) {
      expect(
        await stopSourcingRunAction(idleSourcingRunStopActionState, form),
      ).toEqual({ code: "invalid-request", status: "error" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports unavailable when the database throws", async () => {
    mocks.stopSourcingRun.mockRejectedValue(new Error("boom"));

    const result = await stopSourcingRunAction(
      idleSourcingRunStopActionState,
      stopRunForm(),
    );

    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("redirects a forbidden actor", async () => {
    mocks.stopSourcingRun.mockResolvedValue({
      outcome: "actor_forbidden",
      runId: null,
    });

    await stopSourcingRunAction(idleSourcingRunStopActionState, stopRunForm());

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("refreshes so the results show when the search finished first", async () => {
    mocks.stopSourcingRun.mockResolvedValue({
      outcome: "already_finished",
      runId: stoppedRunId,
    });

    const result = await stopSourcingRunAction(
      idleSourcingRunStopActionState,
      stopRunForm(),
    );

    expect(result).toEqual({ code: "already-finished", status: "error" });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ["role_locked", "role-locked"],
    ["role_not_found", "not-found"],
    ["not_found", "not-found"],
    ["not_stoppable", "not-stoppable"],
    ["invalid_request", "invalid-request"],
  ] as const)("maps the stop outcome %s to %s", async (outcome, code) => {
    mocks.stopSourcingRun.mockResolvedValue({ outcome, runId: null });

    const result = await stopSourcingRunAction(
      idleSourcingRunStopActionState,
      stopRunForm(),
    );

    expect(result).toEqual({ code, status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

function analyzeForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    idempotencyKey,
    roleId,
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("analyzeSourcingStrategyAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("requests an analysis turn with no words and schedules the outbox wake", async () => {
    mocks.requestSourcingChatTurn.mockResolvedValue({
      aiRunId,
      companyId: "00000000-0000-4000-8000-000000000705",
      jobId,
      outboxEventId,
      outcome: "created",
      roleId,
      strategyId,
      turnId,
      wasReplayed: false,
    });

    const result = await analyzeSourcingStrategyAction(
      idleSourcingAnalysisActionState,
      analyzeForm(),
    );

    expect(result).toEqual({ status: "sent" });
    expect(mocks.requestSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        actorAuthUserId,
        actorMemberId,
        idempotencyKey,
        kind: "analysis",
        message: "",
        roleId,
        strategyId,
      }),
    );
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId }),
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["an unexpected extra field", { extra: "value" }],
    ["a message the browser has no say in", { message: "Be harsh" }],
    ["a malformed role id", { roleId: "not-a-uuid" }],
    ["a missing chat", { threadId: "" }],
    ["a malformed idempotency key", { idempotencyKey: "retry" }],
  ] as const)(
    "reports invalid-request on %s without opening the database",
    async (_name, overrides) => {
      const result = await analyzeSourcingStrategyAction(
        idleSourcingAnalysisActionState,
        analyzeForm(overrides),
      );
      expect(result).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("reports invalid-request when a field is missing", async () => {
    const form = analyzeForm();
    form.delete("threadId");
    const result = await analyzeSourcingStrategyAction(
      idleSourcingAnalysisActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports unavailable when the database throws", async () => {
    mocks.requestSourcingChatTurn.mockRejectedValue(new Error("boom"));
    const result = await analyzeSourcingStrategyAction(
      idleSourcingAnalysisActionState,
      analyzeForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("redirects a forbidden actor", async () => {
    mocks.requestSourcingChatTurn.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await analyzeSourcingStrategyAction(
      idleSourcingAnalysisActionState,
      analyzeForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it.each([
    ["turn_in_flight", "turn-in-flight"],
    ["idempotency_conflict", "turn-in-flight"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_locked", "role-locked"],
    ["strategy_empty", "strategy-empty"],
    ["strategy_not_checklist", "strategy-not-checklist"],
    ["role_not_found", "not-found"],
    ["thread_not_found", "not-found"],
    ["thread_archived", "not-found"],
    ["prompt_unavailable", "unavailable"],
  ] as const)("maps the request outcome %s to %s", async (outcome, code) => {
    mocks.requestSourcingChatTurn.mockResolvedValue({ outcome });
    const result = await analyzeSourcingStrategyAction(
      idleSourcingAnalysisActionState,
      analyzeForm(),
    );
    expect(result).toEqual({ code, status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

const suggestionId = "00000000-0000-4000-8000-000000000901";
const analysisTurnId = "00000000-0000-4000-8000-000000000902";

function suggestionForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    roleId,
    suggestionId,
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

/** A workspace whose newest turn is a finished analysis with one suggestion. */
function analysedWorkspace(suggestion: Readonly<Record<string, unknown>>) {
  return Object.freeze({
    ...loadedWorkspace(),
    turns: Object.freeze([
      Object.freeze({
        agentReply: null,
        analysis: Object.freeze({
          facts: Object.freeze({
            droppedSuggestionCount: 0,
            poolSize: null,
            quantified: false,
            requirementCount: 0,
            sampleSize: null,
            samplePassCount: null,
            totalCountRelation: null,
          }),
          suggestions: Object.freeze([
            Object.freeze({
              appliedVersionId: null,
              appliedVersionNumber: null,
              change: Object.freeze({
                addValues: Object.freeze(["Growth Marketing"]),
                definition: null,
                filterField: "current_title",
                filterMode: "exclude",
                preference: null,
                removePreferenceSignal: null,
                removePreferenceText: null,
                removeRequirementId: null,
                removeValues: null,
                requirement: null,
              }),
              grounded: Object.freeze([]),
              id: suggestionId,
              impact: "narrows",
              kind: "change_pool_filter",
              ordinal: 1,
              status: "pending",
              title: "Exclude growth marketers",
              why: "They do not sell.",
              ...suggestion,
            }),
          ]),
          summary: "Too broad.",
          verdict: "too_broad",
        }),
        answers: null,
        assumptions: Object.freeze([]),
        baseVersionId: versionId,
        baseVersionNumber: 1,
        completedAt: new Date("2026-09-17T00:05:00.000Z"),
        createdAt: new Date("2026-09-17T00:00:00.000Z"),
        errorCode: null,
        estimate: null,
        id: analysisTurnId,
        kind: "analysis",
        memberMessage: "",
        preview: null,
        progressDetail: null,
        progressLabel: "drafting_filters",
        questions: null,
        resultVersionId: null,
        status: "succeeded",
        webSources: Object.freeze([]),
      }),
    ]),
  });
}

describe("applySourcingAnalysisSuggestionAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("reports an already applied suggestion's version without saving anything", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      analysedWorkspace({
        appliedVersionId: versionId,
        appliedVersionNumber: 2,
        status: "applied",
      }),
    );

    const result = await applySourcingAnalysisSuggestionAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm(),
    );

    expect(result).toEqual({
      result: "applied",
      status: "success",
      versionNumber: 2,
    });
    expect(mocks.applySourcingAnalysisSuggestion).not.toHaveBeenCalled();
    expect(mocks.saveSourcingStrategyEdit).not.toHaveBeenCalled();
    expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
      { actorAuthUserId, actorMemberId },
      roleId,
      strategyId,
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["an unexpected extra field", { extra: "value" }],
    ["a client-chosen idempotency key", { idempotencyKey }],
    ["a malformed role id", { roleId: "not-a-uuid" }],
    ["a malformed suggestion id", { suggestionId: "one" }],
    ["a missing chat", { threadId: "" }],
  ] as const)(
    "reports invalid-request on %s without opening the database",
    async (_name, overrides) => {
      const result = await applySourcingAnalysisSuggestionAction(
        idleSourcingAnalysisSuggestionActionState,
        suggestionForm(overrides),
      );

      expect(result).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("reports a dismissed suggestion without applying it", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      analysedWorkspace({ status: "dismissed" }),
    );

    const result = await applySourcingAnalysisSuggestionAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm(),
    );

    expect(result).toEqual({ code: "dismissed", status: "error" });
    expect(mocks.saveSourcingStrategyEdit).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("reports a suggestion that is not in this chat's analysis", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      analysedWorkspace({ id: "00000000-0000-4000-8000-000000000999" }),
    );

    const result = await applySourcingAnalysisSuggestionAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm(),
    );

    expect(result).toEqual({ code: "not-found", status: "error" });
    expect(mocks.saveSourcingStrategyEdit).not.toHaveBeenCalled();
  });

  it("redirects a forbidden actor", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await applySourcingAnalysisSuggestionAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm(),
    );

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
    expect(mocks.saveSourcingStrategyEdit).not.toHaveBeenCalled();
  });

  it("reports unavailable when the database throws", async () => {
    mocks.loadSourcingWorkspace.mockRejectedValue(new Error("boom"));

    const result = await applySourcingAnalysisSuggestionAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm(),
    );

    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe("setSourcingAnalysisSuggestionStatusAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it.each([
    ["dismissed", "dismissed"],
    ["pending", "restored"],
  ] as const)(
    "sets a suggestion %s and reports %s",
    async (status, expected) => {
      mocks.setSourcingAnalysisSuggestionStatus.mockResolvedValue({
        outcome: "updated",
        status,
        suggestionId,
      });

      const result = await setSourcingAnalysisSuggestionStatusAction(
        idleSourcingAnalysisSuggestionActionState,
        suggestionForm({ status }),
      );

      expect(result).toEqual({ result: expected, status: "success" });
      expect(mocks.setSourcingAnalysisSuggestionStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          actorAuthUserId,
          actorMemberId,
          roleId,
          status,
          strategyId,
          suggestionId,
        }),
      );
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an unexpected extra field", { extra: "value", status: "dismissed" }],
    ["a status a Member may not set", { status: "applied" }],
    ["a missing status", {}],
    ["a malformed suggestion id", { status: "dismissed", suggestionId: "x" }],
  ] as const)(
    "reports invalid-request on %s without opening the database",
    async (_name, overrides) => {
      const result = await setSourcingAnalysisSuggestionStatusAction(
        idleSourcingAnalysisSuggestionActionState,
        suggestionForm(overrides),
      );

      expect(result).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("will not dismiss a suggestion that was already applied", async () => {
    mocks.setSourcingAnalysisSuggestionStatus.mockResolvedValue({
      outcome: "suggestion_applied",
    });

    const result = await setSourcingAnalysisSuggestionStatusAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm({ status: "dismissed" }),
    );

    expect(result).toEqual({ code: "applied", status: "error" });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ["suggestion_not_found", "not-found"],
    ["role_not_found", "not-found"],
    ["thread_not_found", "not-found"],
    ["role_locked", "role-locked"],
  ] as const)("maps the outcome %s to %s", async (outcome, code) => {
    mocks.setSourcingAnalysisSuggestionStatus.mockResolvedValue({ outcome });

    const result = await setSourcingAnalysisSuggestionStatusAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm({ status: "dismissed" }),
    );

    expect(result).toEqual({ code, status: "error" });
  });

  it("redirects a forbidden actor", async () => {
    mocks.setSourcingAnalysisSuggestionStatus.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await setSourcingAnalysisSuggestionStatusAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm({ status: "dismissed" }),
    );

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("reports unavailable when the database throws", async () => {
    mocks.setSourcingAnalysisSuggestionStatus.mockRejectedValue(
      new Error("boom"),
    );

    const result = await setSourcingAnalysisSuggestionStatusAction(
      idleSourcingAnalysisSuggestionActionState,
      suggestionForm({ status: "dismissed" }),
    );

    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

const questionTurnId = "00000000-0000-4000-8000-000000000706";

function answerQuestionsForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    answers: JSON.stringify([{ optionId: "5-plus", questionId: "team-size" }]),
    idempotencyKey,
    questionTurnId,
    roleId,
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("answerSourcingChatQuestionsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("resolves the answers and requests the next turn", async () => {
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

    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm(),
    );

    expect(result).toEqual({ status: "sent" });
    expect(mocks.requestSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        answers: [{ optionId: "5-plus", questionId: "team-size" }],
        idempotencyKey,
        message: "",
        questionTurnId,
        roleId,
      }),
    );
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId }),
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports answers-invalid on malformed JSON", async () => {
    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm({ answers: "not json" }),
    );
    expect(result).toEqual({ code: "answers-invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports answers-invalid on a shape the schema refuses", async () => {
    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm({ answers: JSON.stringify([{ optionId: "x" }]) }),
    );
    expect(result).toEqual({ code: "answers-invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports invalid-request on an unexpected extra field", async () => {
    const form = answerQuestionsForm();
    form.set("extra", "value");
    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
  });

  it("reports unavailable when the database throws", async () => {
    mocks.requestSourcingChatTurn.mockRejectedValue(new Error("boom"));
    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("redirects a forbidden actor", async () => {
    mocks.requestSourcingChatTurn.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it.each([
    ["turn_in_flight", "turn-in-flight"],
    ["idempotency_conflict", "turn-in-flight"],
    ["invalid_request", "turn-in-flight"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_locked", "role-locked"],
    ["role_not_found", "not-found"],
    ["prompt_unavailable", "unavailable"],
    ["question_turn_stale", "question-turn-stale"],
    ["answers_invalid", "answers-invalid"],
  ] as const)("maps the request outcome %s to %s", async (outcome, code) => {
    mocks.requestSourcingChatTurn.mockResolvedValue({ outcome });
    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm(),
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
    threadId: strategyId,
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
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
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
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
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

const runId = "00000000-0000-4000-8000-000000000801";
const runJobId = "00000000-0000-4000-8000-000000000802";
const runCompanyId = "00000000-0000-4000-8000-000000000803";
const runOutboxEventId = "00000000-0000-4000-8000-000000000804";

function runForm(overrides: Readonly<Record<string, string>> = {}): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    batchSize: "300",
    idempotencyKey,
    roleId,
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function createdRun(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    companyId: runCompanyId,
    jobId: runJobId,
    outboxEventId: runOutboxEventId,
    outcome: "created",
    roleId,
    runId,
    runNumber: 1,
    wasReplayed: false,
    ...overrides,
  };
}

// S4 (PRO-304). A minimal but real checklist spec: `compileSourcingSearch`
// (never mocked in this file) must accept it so `runSourcingSearchAction`'s
// own credit-cap re-projection exercises the real compiler and the real
// `projectSourcingChecklistScan`, not a stand-in.
const checklistSpec = Object.freeze({
  // S5a (PRO-303): one definition and one ranking criterion, so
  // `saveSourcingChecklistTuningAction`'s own "weight"/"definition" tuning
  // tests have something real on the current version to edit.
  definitions: Object.freeze([
    Object.freeze({
      id: "high-growth",
      kind: "company_class",
      name: "High-growth company",
      predicate: Object.freeze({
        foundedAfter: null,
        measured: "while_there",
        minHeadcountGrowthPctPerYear: 20,
        minTotalRaisedUsd: 0,
        notAcquired: false,
        notPublic: false,
      }),
    }),
  ]),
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
  kind: "checklist",
  notes: Object.freeze({
    answers: Object.freeze([]),
    assumptions: Object.freeze([]),
  }),
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "signal",
      max: null,
      min: null,
      signal: "promoted_into_current_role",
      text: null,
      values: null,
      weight: "medium",
    }),
  ]),
  requirements: Object.freeze([
    Object.freeze({
      allowance: Object.freeze({ max: null, min: null }),
      id: "worked-at-ramp",
      label: "Worked at Ramp",
      origin: "agent",
      rule: Object.freeze({
        companyIds: Object.freeze([1]),
        kind: "employer",
        quantifier: "any",
        values: Object.freeze(["Ramp"]),
      }),
    }),
  ]),
  schemaVersion: 1,
  sort: "stable",
});

function estimateFixture(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    companyCreditsMilli: 0,
    companyFacts: Object.freeze({
      cached: 0,
      fetched: 0,
      needed: 0,
      unfetched: 0,
    }),
    matchCount: 50,
    nearMissCount: 0,
    peopleCreditsMilli: 3000,
    projection: null,
    requirementPassCounts: Object.freeze([]),
    sampleSize: 100,
    scannedCount: 100,
    totalCount: 18_500,
    totalCountRelation: null,
    ...overrides,
  };
}

function checklistWorkspace(overrides: Readonly<Record<string, unknown>> = {}) {
  return Object.freeze({
    ...loadedWorkspace(),
    currentVersion: Object.freeze({
      ...loadedWorkspace().currentVersion,
      spec: checklistSpec,
    }),
    ...overrides,
  });
}

function checklistRunForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    idempotencyKey,
    requestedMatchCount: "200",
    roleId,
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("runSourcingSearchAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("compiles the current version, requests the run and wakes the outbox", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    mocks.requestSourcingRun.mockResolvedValue(createdRun());

    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );

    expect(result).toEqual({ status: "queued" });
    expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({
        batchSize: 300,
        idempotencyKey,
        roleId,
        versionId,
        versionLockVersion: BigInt(1),
      }),
    );
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: runOutboxEventId }),
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("does not wake the outbox on a replayed request", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    mocks.requestSourcingRun.mockResolvedValue(
      createdRun({
        outboxEventId: null,
        outcome: "replayed",
        wasReplayed: true,
      }),
    );

    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );

    expect(result).toEqual({ status: "queued" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("reports invalid-request on an out-of-range batch size", async () => {
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm({ batchSize: "250" }),
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports invalid-request on an unexpected extra field", async () => {
    const form = runForm();
    form.set("extra", "value");
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
  });

  it("reports unavailable when the database throws", async () => {
    mocks.loadSourcingWorkspace.mockRejectedValue(new Error("boom"));
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("redirects a forbidden actor", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await runSourcingSearchAction(idleSourcingRunActionState, runForm());
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("reports strategy-not-approved when the Role has no strategy yet", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      ...loadedWorkspace(),
      currentVersion: null,
      currentVersionId: null,
    });
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );
    expect(result).toEqual({ code: "strategy-not-approved", status: "error" });
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
  });

  it.each([
    ["not_approved", "strategy-not-approved"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_locked", "role-locked"],
    ["role_not_found", "not-found"],
    ["run_active", "run-active"],
  ] as const)("maps the door outcome %s to %s", async (outcome, code) => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    mocks.requestSourcingRun.mockResolvedValue({ outcome });
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );
    expect(result).toEqual({ code, status: "error" });
  });

  it("reports a conflict and refreshes without claiming the run started", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    mocks.requestSourcingRun.mockResolvedValue({ outcome: "conflict" });
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );
    expect(result).toEqual({ code: "conflict", status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  // S4 (PRO-304). The credit-cap re-projection is checklist-only and reads
  // `workspace.snapshot.latestEstimate`, never a posted figure.
  describe("the checklist credit-cap acknowledgement", () => {
    it("requests the run directly when the re-projection stays under the cap", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue(
        checklistWorkspace({
          latestEstimate: estimateFixture({ matchCount: 50, sampleSize: 100 }),
        }),
      );
      mocks.requestSourcingRun.mockResolvedValue(createdRun());

      const result = await runSourcingSearchAction(
        idleSourcingRunActionState,
        checklistRunForm({ requestedMatchCount: "25" }),
      );

      expect(result).toEqual({ status: "queued" });
      expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({
          creditCapMilli: 250_000,
          requestedMatchCount: 25,
        }),
      );
    });

    it("requests 200 matches at a 5% rate with no company spend without an acknowledgement", async () => {
      // 200 matches at 5% -> 40 pages * 3,000 = 120,000 milli-credits.
      mocks.loadSourcingWorkspace.mockResolvedValue(
        checklistWorkspace({
          latestEstimate: estimateFixture({
            companyCreditsMilli: 0,
            matchCount: 5,
            sampleSize: 100,
          }),
        }),
      );
      mocks.requestSourcingRun.mockResolvedValue(createdRun());

      const result = await runSourcingSearchAction(
        idleSourcingRunActionState,
        checklistRunForm({ requestedMatchCount: "200" }),
      );

      expect(result).toEqual({ status: "queued" });
      expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({
          creditCapMilli: 250_000,
          requestedMatchCount: 200,
        }),
      );
    });

    it("requests the run at exactly 250 credits", async () => {
      // 200 matches at 2% -> 40 pages * (3,000 + 3,250) = 250,000 milli-credits.
      mocks.loadSourcingWorkspace.mockResolvedValue(
        checklistWorkspace({
          latestEstimate: estimateFixture({
            companyCreditsMilli: 3_250,
            matchCount: 2,
            sampleSize: 100,
          }),
        }),
      );
      mocks.requestSourcingRun.mockResolvedValue(createdRun());

      const result = await runSourcingSearchAction(
        idleSourcingRunActionState,
        checklistRunForm({ requestedMatchCount: "200" }),
      );

      expect(result).toEqual({ status: "queued" });
      expect(mocks.requestSourcingRun).toHaveBeenCalled();
    });

    it("proceeds without an estimate to project a cap from at all", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue(
        checklistWorkspace({ latestEstimate: null }),
      );
      mocks.requestSourcingRun.mockResolvedValue(createdRun());

      const result = await runSourcingSearchAction(
        idleSourcingRunActionState,
        checklistRunForm(),
      );

      expect(result).toEqual({ status: "queued" });
      expect(mocks.requestSourcingRun).toHaveBeenCalled();
    });

    it("refuses credit-cap-acknowledgement-required when the re-projection exceeds the cap and nothing acknowledged it", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue(
        checklistWorkspace({
          // matchesPer100 = 2 -> 200 requested matches project 100 pages,
          // capped at 40: 40 * (3,000 + 3,300) = 252,000 milli-credits, over
          // the 250,000 cap.
          latestEstimate: estimateFixture({
            companyCreditsMilli: 3_300,
            matchCount: 2,
            sampleSize: 100,
          }),
        }),
      );

      const result = await runSourcingSearchAction(
        idleSourcingRunActionState,
        checklistRunForm({ requestedMatchCount: "200" }),
      );

      expect(result).toEqual({
        code: "credit-cap-acknowledgement-required",
        status: "error",
      });
      expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
    });

    it("requests the run without an acknowledgement for a projection the 100-credit cap used to stop", async () => {
      // 200 matches at 2% -> 40 pages * (3,000 + 2,100) = 204,000
      // milli-credits (102,000 over twenty pages before).
      mocks.loadSourcingWorkspace.mockResolvedValue(
        checklistWorkspace({
          latestEstimate: estimateFixture({
            companyCreditsMilli: 2_100,
            matchCount: 2,
            sampleSize: 100,
          }),
        }),
      );
      mocks.requestSourcingRun.mockResolvedValue(createdRun());

      const result = await runSourcingSearchAction(
        idleSourcingRunActionState,
        checklistRunForm({ requestedMatchCount: "200" }),
      );

      expect(result).toEqual({ status: "queued" });
      expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({
          creditCapMilli: 250_000,
          requestedMatchCount: 200,
        }),
      );
    });

    it("proceeds once the acknowledgement is posted", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue(
        checklistWorkspace({
          latestEstimate: estimateFixture({
            companyCreditsMilli: 3_300,
            matchCount: 2,
            sampleSize: 100,
          }),
        }),
      );
      mocks.requestSourcingRun.mockResolvedValue(createdRun());

      const result = await runSourcingSearchAction(
        idleSourcingRunActionState,
        checklistRunForm({
          acknowledgeCreditCap: "1",
          requestedMatchCount: "200",
        }),
      );

      expect(result).toEqual({ status: "queued" });
      expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({ requestedMatchCount: 200 }),
      );
    });
  });
});

function rescoreForm(overrides: Readonly<Record<string, string>> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    roleId,
    runId,
    expectedEvaluationJobId: runJobId,
    idempotencyKey,
    ...overrides,
  }))
    form.set(key, value);
  return form;
}

describe("requestSourcingRunRescoreAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("posts only the exact run and job fence, wakes one new outbox event, and refreshes Sourcing", async () => {
    mocks.requestSourcingRunRescore.mockResolvedValue({
      outcome: "created",
      runId,
      jobId: runJobId,
      outboxEventId: runOutboxEventId,
      wasReplayed: false,
    });
    const result = await requestSourcingRunRescoreAction(
      idleSourcingRescoreActionState,
      rescoreForm(),
    );
    expect(result).toEqual({
      status: "queued",
      jobId: runJobId,
      runId,
      expectedEvaluationJobId: runJobId,
    });
    expect(mocks.requestSourcingRunRescore).toHaveBeenCalledWith(
      expect.objectContaining({
        actorMemberId,
        actorAuthUserId,
        roleId,
        runId,
        expectedEvaluationJobId: runJobId,
        idempotencyKey,
      }),
    );
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ outboxEventId: runOutboxEventId }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("replays a receipt without waking a second outbox event", async () => {
    mocks.requestSourcingRunRescore.mockResolvedValue({
      outcome: "replayed",
      runId,
      jobId: runJobId,
      outboxEventId: runOutboxEventId,
      wasReplayed: true,
    });
    expect(
      await requestSourcingRunRescoreAction(
        idleSourcingRescoreActionState,
        rescoreForm(),
      ),
    ).toMatchObject({ status: "queued" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("rejects extra or malformed fields before opening a database handle", async () => {
    const form = rescoreForm();
    form.set("unexpected", "value");
    expect(
      await requestSourcingRunRescoreAction(
        idleSourcingRescoreActionState,
        form,
      ),
    ).toEqual({ status: "error", code: "invalid-request" });
    expect(
      await requestSourcingRunRescoreAction(
        idleSourcingRescoreActionState,
        rescoreForm({ expectedEvaluationJobId: "not-a-uuid" }),
      ),
    ).toEqual({ status: "error", code: "invalid-request" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["conflict", "conflict"],
    ["run_active", "run-active"],
    ["source_unavailable", "source-unavailable"],
    ["not_repairable", "not-repairable"],
  ] as const)(
    "reports %s without scheduling a worker",
    async (outcome, code) => {
      mocks.requestSourcingRunRescore.mockResolvedValue({
        outcome,
        runId: null,
        jobId: null,
        outboxEventId: null,
        wasReplayed: false,
      });
      expect(
        await requestSourcingRunRescoreAction(
          idleSourcingRescoreActionState,
          rescoreForm(),
        ),
      ).toEqual({ status: "error", code });
      expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    },
  );

  it("redirects a forbidden actor", async () => {
    mocks.requestSourcingRunRescore.mockResolvedValue({
      outcome: "actor_forbidden",
      runId: null,
      jobId: null,
      outboxEventId: null,
      wasReplayed: false,
    });
    await requestSourcingRunRescoreAction(
      idleSourcingRescoreActionState,
      rescoreForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });
});

// S5a (PRO-303). A completed checklist run's lineage summary, shaped exactly
// like `SourcingWorkspacePortLatestRun` so the real `loadSourcingWorkspace`
// parses it (never mocked in this file).
function checklistLatestRun(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    batchSize: 100,
    companyCreditsUsedMilli: 0,
    completedAt: new Date("2026-09-20T09:10:00.000Z"),
    createdAt: new Date("2026-09-20T09:05:00.000Z"),
    creditCapMilli: 30_000,
    creditsKnown: true,
    creditsUsedMilli: 4_500,
    failureCode: null,
    findMore: Object.freeze({ available: true, reason: "none" }),
    hiddenCount: 1,
    id: runId,
    lineageKind: null,
    lineageScanPoolAsOfDate: "2026-09-20",
    lineageScanVersionId: versionId,
    matchCount: 50,
    nearMissCount: 5,
    netNewCount: 0,
    notRecheckedCount: null,
    pageCount: 3,
    parentRunId: null,
    poolTotalCount: 400,
    recheckedCount: null,
    requestedMatchCount: 50,
    requirementPassCounts: Object.freeze([]),
    resultMatchCount: 50,
    resultNearMissCount: 5,
    returnedCount: 300,
    runNumber: 1,
    scannedCount: 300,
    status: "completed",
    stopReason: "target_reached",
    strategyVersionId: versionId,
    ...overrides,
  };
}

function findMoreForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    idempotencyKey,
    requestedMatchCount: "50",
    roleId,
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

describe("findMoreSourcingMatchesAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("continues the lineage at its own pinned pool date and requested count", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      checklistWorkspace({ latestRun: checklistLatestRun() }),
    );
    mocks.requestSourcingRun.mockResolvedValue(createdRun());

    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm({ requestedMatchCount: "200" }),
    );

    expect(result).toEqual({ status: "queued" });
    expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({
        creditCapMilli: 250_000,
        idempotencyKey,
        parentRunId: runId,
        poolAsOfDateUtc: "2026-09-20",
        requestedMatchCount: 200,
        roleId,
        versionId,
        versionLockVersion: BigInt(1),
      }),
    );
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: runOutboxEventId }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses continuation-unavailable without a completed run to continue", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      checklistWorkspace({ latestRun: null }),
    );
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm(),
    );
    expect(result).toEqual({
      code: "continuation-unavailable",
      status: "error",
    });
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
  });

  it("refuses continuation-unavailable for a legacy (non-checklist) version", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      Object.freeze({ ...loadedWorkspace(), latestRun: checklistLatestRun() }),
    );
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm(),
    );
    expect(result).toEqual({
      code: "continuation-unavailable",
      status: "error",
    });
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
  });

  it.each([
    ["continuation_unavailable", "continuation-unavailable"],
    ["pool_changed", "pool-changed"],
    ["run_active", "run-active"],
    ["not_approved", "strategy-not-approved"],
  ] as const)("maps the door outcome %s to %s", async (outcome, code) => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      checklistWorkspace({ latestRun: checklistLatestRun() }),
    );
    mocks.requestSourcingRun.mockResolvedValue({ outcome });
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm(),
    );
    expect(result).toEqual({ code, status: "error" });
  });

  it("refuses credit-cap-acknowledgement-required when the re-projection exceeds the cap", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      checklistWorkspace({
        latestRun: checklistLatestRun(),
        latestEstimate: estimateFixture({
          companyCreditsMilli: 3_300,
          matchCount: 2,
          sampleSize: 100,
        }),
      }),
    );
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm({ requestedMatchCount: "200" }),
    );
    expect(result).toEqual({
      code: "credit-cap-acknowledgement-required",
      status: "error",
    });
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
  });

  it("continues without an acknowledgement for a projection the 100-credit cap used to stop", async () => {
    // 200 matches at 2% -> 40 pages * (3,000 + 2,100) = 204,000
    // milli-credits (102,000 over twenty pages before).
    mocks.loadSourcingWorkspace.mockResolvedValue(
      checklistWorkspace({
        latestRun: checklistLatestRun(),
        latestEstimate: estimateFixture({
          companyCreditsMilli: 2_100,
          matchCount: 2,
          sampleSize: 100,
        }),
      }),
    );
    mocks.requestSourcingRun.mockResolvedValue(createdRun());
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm({ requestedMatchCount: "200" }),
    );
    expect(result).toEqual({ status: "queued" });
    expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({ creditCapMilli: 250_000 }),
    );
  });

  it("proceeds once the acknowledgement is posted", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      checklistWorkspace({
        latestRun: checklistLatestRun(),
        latestEstimate: estimateFixture({
          companyCreditsMilli: 3_300,
          matchCount: 2,
          sampleSize: 100,
        }),
      }),
    );
    mocks.requestSourcingRun.mockResolvedValue(createdRun());
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm({ acknowledgeCreditCap: "1", requestedMatchCount: "200" }),
    );
    expect(result).toEqual({ status: "queued" });
    expect(mocks.requestSourcingRun).toHaveBeenCalled();
  });

  it("redirects a forbidden actor", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("reports invalid-request on an out-of-range match count", async () => {
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm({ requestedMatchCount: "30" }),
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

function tuningAllowanceForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    allowanceMax: "24",
    allowanceMin: "6",
    currentVersionId: versionId,
    idempotencyKey,
    kind: "allowance",
    lockVersion: "1",
    requirementId: "worked-at-ramp",
    roleId,
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function tuningWeightForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    criterionKey: "signal|promoted_into_current_role",
    currentVersionId: versionId,
    idempotencyKey,
    kind: "weight",
    lockVersion: "1",
    roleId,
    weight: "high",
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function savedTuningResult(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    lockVersion: BigInt(2),
    outcome: "saved",
    rescoreJobId: null,
    rescoreRunId: null,
    strategyId,
    versionId: "00000000-0000-4000-8000-000000000901",
    versionNumber: 2,
    ...overrides,
  };
}

describe("saveSourcingChecklistTuningAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("saves an allowance edit and reports no rescore when none was triggered", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningAllowanceForm(),
    );

    expect(result).toEqual({
      lockVersion: "2",
      rescoreTriggered: false,
      status: "success",
      versionId: "00000000-0000-4000-8000-000000000901",
      versionNumber: 2,
    });
    // `edit` never crosses the port -- `saveSourcingChecklistTuning` (the
    // application use case) applies it in pure code first and posts only the
    // resulting spec, change reason and display text.
    expect(mocks.saveSourcingChecklistTuning).toHaveBeenCalledWith(
      expect.objectContaining({
        changeReason: "Adjusted allowance: Worked at Ramp",
        roleId,
        spec: expect.objectContaining({
          requirements: [
            expect.objectContaining({
              allowance: { max: 24, min: 6 },
              id: "worked-at-ramp",
            }),
          ],
        }),
      }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reports a rescore was triggered when the door returns one", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue(
      savedTuningResult({
        rescoreJobId: "00000000-0000-4000-8000-000000000902",
        rescoreRunId: "00000000-0000-4000-8000-000000000903",
      }),
    );

    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningAllowanceForm(),
    );

    expect(result).toEqual(
      expect.objectContaining({ rescoreTriggered: true, status: "success" }),
    );
  });

  it("sends nulls for an empty allowance side", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

    await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningAllowanceForm({ allowanceMax: "" }),
    );

    expect(mocks.saveSourcingChecklistTuning).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: expect.objectContaining({
          requirements: [
            expect.objectContaining({ allowance: { max: null, min: 6 } }),
          ],
        }),
      }),
    );
  });

  it("saves a preference weight edit", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

    await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningWeightForm(),
    );

    expect(mocks.saveSourcingChecklistTuning).toHaveBeenCalledWith(
      expect.objectContaining({
        changeReason: "Set weight: promoted_into_current_role",
        spec: expect.objectContaining({
          ranking: [
            expect.objectContaining({
              signal: "promoted_into_current_role",
              weight: "high",
            }),
          ],
        }),
      }),
    );
  });

  it("saves a definition edit", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

    const form = new FormData();
    for (const [key, value] of Object.entries({
      currentVersionId: versionId,
      definitionId: "high-growth",
      foundedAfter: "",
      fundingStages: "",
      idempotencyKey,
      kind: "definition",
      lockVersion: "1",
      maxHeadcount: "",
      measured: "while_there",
      minHeadcount: "",
      minHeadcountGrowthPctPerYear: "25",
      minTotalRaisedUsdMillions: "10",
      name: "High-growth company",
      notAcquired: "false",
      notPublic: "false",
      raisedWithinMonths: "",
      roleId,
      threadId: strategyId,
    }))
      form.set(key, value);

    await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      form,
    );

    expect(mocks.saveSourcingChecklistTuning).toHaveBeenCalledWith(
      expect.objectContaining({
        changeReason: "Edited definition: High-growth company",
        spec: expect.objectContaining({
          definitions: [
            expect.objectContaining({
              id: "high-growth",
              name: "High-growth company",
              predicate: {
                foundedAfter: null,
                measured: "while_there",
                minHeadcountGrowthPctPerYear: 25,
                minTotalRaisedUsd: 10_000_000,
                notAcquired: false,
                notPublic: false,
                fundingStages: null,
                minHeadcount: null,
                maxHeadcount: null,
                raisedWithinMonths: null,
              },
            }),
          ],
        }),
      }),
    );
  });

  function tuningDefinitionForm(
    overrides: Readonly<Record<string, string>> = {},
  ): FormData {
    const form = new FormData();
    const fields: Record<string, string> = {
      currentVersionId: versionId,
      definitionId: "high-growth",
      foundedAfter: "",
      fundingStages: "",
      idempotencyKey,
      kind: "definition",
      lockVersion: "1",
      maxHeadcount: "",
      measured: "while_there",
      minHeadcount: "",
      minHeadcountGrowthPctPerYear: "0",
      minTotalRaisedUsdMillions: "0",
      name: "High-growth company",
      notAcquired: "false",
      notPublic: "false",
      raisedWithinMonths: "",
      roleId,
      threadId: strategyId,
      ...overrides,
    };
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return form;
  }

  it("passes funding stages in contract order and headcount bounds as numbers", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningDefinitionForm({
        fundingStages: "series_c,seed",
        maxHeadcount: "200",
        minHeadcount: "50",
      }),
    );

    expect(result).toEqual(expect.objectContaining({ status: "success" }));
    expect(mocks.saveSourcingChecklistTuning).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: expect.objectContaining({
          definitions: [
            expect.objectContaining({
              predicate: expect.objectContaining({
                fundingStages: ["seed", "series_c"],
                maxHeadcount: 200,
                minHeadcount: 50,
              }),
            }),
          ],
        }),
      }),
    );
  });

  it.each([
    ["an unknown stage", { fundingStages: "series_z" }],
    ["a repeated stage", { fundingStages: "seed,seed" }],
    ["a trailing comma", { fundingStages: "seed," }],
    ["a zero minimum", { minHeadcount: "0" }],
    ["a negative minimum", { minHeadcount: "-5" }],
    ["a fractional maximum", { maxHeadcount: "1.5" }],
    ["an eight digit maximum", { maxHeadcount: "12345678" }],
    [
      "a minimum above the maximum",
      { maxHeadcount: "50", minHeadcount: "500" },
    ],
    ["a zero window", { raisedWithinMonths: "0" }],
    ["a window above 120", { raisedWithinMonths: "121" }],
    ["a four digit window", { raisedWithinMonths: "1000" }],
    ["a fractional window", { raisedWithinMonths: "1.5" }],
    ["a negative window", { raisedWithinMonths: "-3" }],
    ["a window with a leading zero", { raisedWithinMonths: "012" }],
    ["an exponent window", { raisedWithinMonths: "1e2" }],
    ["a window with a leading space", { raisedWithinMonths: " 12" }],
    ["a non-numeric window", { raisedWithinMonths: "abc" }],
  ])("refuses %s as invalid-request", async (_name, overrides) => {
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningDefinitionForm(overrides),
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each(["1", "12", "120"])(
    "stores a raised-within window of %s as a number",
    async (value) => {
      mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
      mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

      const result = await saveSourcingChecklistTuningAction(
        idleSourcingChecklistTuningActionState,
        tuningDefinitionForm({ raisedWithinMonths: value }),
      );

      expect(result).toEqual(expect.objectContaining({ status: "success" }));
      expect(mocks.saveSourcingChecklistTuning).toHaveBeenCalledWith(
        expect.objectContaining({
          spec: expect.objectContaining({
            definitions: [
              expect.objectContaining({
                predicate: expect.objectContaining({
                  raisedWithinMonths: Number(value),
                }),
              }),
            ],
          }),
        }),
      );
    },
  );

  it("clears a stored window when the field is posted empty", async () => {
    const stored = checklistSpec.definitions[0]!;
    mocks.loadSourcingWorkspace.mockResolvedValue(
      checklistWorkspace({
        currentVersion: Object.freeze({
          ...loadedWorkspace().currentVersion,
          spec: Object.freeze({
            ...checklistSpec,
            definitions: Object.freeze([
              Object.freeze({
                ...stored,
                predicate: Object.freeze({
                  ...stored.predicate,
                  raisedWithinMonths: 12,
                }),
              }),
            ]),
          }),
        }),
      }),
    );
    mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningDefinitionForm({ raisedWithinMonths: "" }),
    );

    expect(result).toEqual(expect.objectContaining({ status: "success" }));
    expect(mocks.saveSourcingChecklistTuning).toHaveBeenCalledWith(
      expect.objectContaining({
        spec: expect.objectContaining({
          definitions: [
            expect.objectContaining({
              predicate: expect.objectContaining({ raisedWithinMonths: null }),
            }),
          ],
        }),
      }),
    );
  });

  it("builds the predicate from the posted strings", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

    await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningDefinitionForm({
        fundingStages: "ipo",
        measured: "today",
        raisedWithinMonths: "18",
      }),
    );

    const saved = mocks.saveSourcingChecklistTuning.mock.calls[0]![0];
    expect(saved.spec.definitions[0].predicate).toEqual({
      foundedAfter: null,
      fundingStages: ["ipo"],
      maxHeadcount: null,
      measured: "today",
      minHeadcount: null,
      minHeadcountGrowthPctPerYear: 0,
      minTotalRaisedUsd: 0,
      notAcquired: false,
      notPublic: false,
      raisedWithinMonths: 18,
    });
  });

  it("refuses a definition form missing the window key", async () => {
    const form = tuningDefinitionForm();
    form.delete("raisedWithinMonths");
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a repeated window key", async () => {
    const form = tuningDefinitionForm({ raisedWithinMonths: "12" });
    form.append("raisedWithinMonths", "6");
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a definition form missing a new key", async () => {
    const form = tuningDefinitionForm();
    form.delete("fundingStages");
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a definition form with an extra key", async () => {
    const form = tuningDefinitionForm();
    form.set("notAcquiredCheckbox", "on");
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a repeated fundingStages entry", async () => {
    const form = tuningDefinitionForm({ fundingStages: "seed" });
    form.append("fundingStages", "series_a");
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  describe("a years allowance on an estimated-age requirement", () => {
    const ageWorkspace = () =>
      checklistWorkspace({
        currentVersion: Object.freeze({
          ...loadedWorkspace().currentVersion,
          spec: Object.freeze({
            ...checklistSpec,
            requirements: Object.freeze([
              Object.freeze({
                allowance: Object.freeze({ max: null, min: null }),
                id: "under-25",
                label: "Under 25",
                origin: "agent",
                rule: Object.freeze({
                  kind: "estimated_age",
                  max: 25,
                  min: null,
                }),
              }),
            ]),
          }),
        }),
      });

    it("is saved with the edited side only", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue(ageWorkspace());
      mocks.saveSourcingChecklistTuning.mockResolvedValue(savedTuningResult());

      const result = await saveSourcingChecklistTuningAction(
        idleSourcingChecklistTuningActionState,
        tuningAllowanceForm({
          allowanceMax: "3",
          allowanceMin: "",
          requirementId: "under-25",
        }),
      );

      expect(result).toEqual(expect.objectContaining({ status: "success" }));
      expect(mocks.saveSourcingChecklistTuning).toHaveBeenCalledWith(
        expect.objectContaining({
          spec: expect.objectContaining({
            requirements: [
              expect.objectContaining({ allowance: { max: 3, min: null } }),
            ],
          }),
        }),
      );
    });

    it("is refused as invalid-request above 120", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue(ageWorkspace());
      const result = await saveSourcingChecklistTuningAction(
        idleSourcingChecklistTuningActionState,
        tuningAllowanceForm({
          allowanceMax: "121",
          allowanceMin: "",
          requirementId: "under-25",
        }),
      );
      expect(result).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });
  });

  it("reports invalid-request for an unrecognized kind", async () => {
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningAllowanceForm({ kind: "unknown-kind" }),
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  // Every one of these is a real `SaveSourcingChecklistTuningPortResult`
  // outcome -- the door's own refusal, reached after `applySourcingChecklist
  // TuningEdit` already applied the posted edit successfully.
  it.each([
    ["run_active", "run-active"],
    ["role_locked", "role-locked"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_not_found", "not-found"],
    ["conflict", "conflict"],
    ["invalid_request", "invalid-request"],
  ] as const)("maps the door outcome %s to %s", async (outcome, code) => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue({ outcome });
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningAllowanceForm(),
    );
    expect(result).toEqual({ code, status: "error" });
  });

  // `applySourcingChecklistTuningEdit` refuses this before the door is ever
  // called: the posted requirement id is not on the current version.
  it("reports not-found for a requirement id no longer on the current version", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    const result = await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningAllowanceForm({ requirementId: "no-longer-there" }),
    );
    expect(result).toEqual({ code: "not-found", status: "error" });
    expect(mocks.saveSourcingChecklistTuning).not.toHaveBeenCalled();
  });

  it("redirects a forbidden actor", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(checklistWorkspace());
    mocks.saveSourcingChecklistTuning.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await saveSourcingChecklistTuningAction(
      idleSourcingChecklistTuningActionState,
      tuningAllowanceForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });
});

describe("the chat a command names (PRO-327)", () => {
  const newThreadId = "00000000-0000-4000-8000-000000000999";
  const otherThreadId = "00000000-0000-4000-8000-000000000998";
  const createdTurn = {
    aiRunId,
    companyId: "00000000-0000-4000-8000-000000000705",
    jobId,
    outboxEventId,
    outcome: "created",
    roleId,
    strategyId,
    turnId,
    wasReplayed: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
  });

  it("sends a message to the chat the form names without resolving one", async () => {
    mocks.requestSourcingChatTurn.mockResolvedValue(createdTurn);

    await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm({ threadId: otherThreadId }),
    );

    expect(mocks.loadSourcingWorkspace).not.toHaveBeenCalled();
    expect(mocks.requestSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ roleId, strategyId: otherThreadId }),
    );
    expect(mocks.createSourcingChatThread).not.toHaveBeenCalled();
  });

  it("opens the Role's first chat for a message that names none", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      ...loadedWorkspace(),
      currentVersion: null,
      currentVersionId: null,
      lockVersion: null,
      strategyId: null,
    });
    mocks.createSourcingChatThread.mockResolvedValue({
      lockVersion: BigInt(0),
      outcome: "created",
      strategyId: newThreadId,
      threadNumber: 1,
    });
    mocks.requestSourcingChatTurn.mockResolvedValue({
      ...createdTurn,
      strategyId: newThreadId,
    });

    const result = await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm({ threadId: "" }),
    );

    expect(result).toEqual({ status: "sent" });
    expect(mocks.createSourcingChatThread).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: `thread:${idempotencyKey}`,
        roleId,
      }),
    );
    expect(mocks.requestSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ strategyId: newThreadId }),
    );
  });

  it("sends a message that names none to the chat that has appeared since", async () => {
    mocks.requestSourcingChatTurn.mockResolvedValue(createdTurn);

    await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm({ threadId: "" }),
    );

    expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
      { actorAuthUserId, actorMemberId },
      roleId,
      null,
    );
    expect(mocks.createSourcingChatThread).not.toHaveBeenCalled();
    expect(mocks.requestSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ strategyId }),
    );
  });

  it("reports a Role locked while opening its first chat", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      ...loadedWorkspace(),
      strategyId: null,
    });
    mocks.createSourcingChatThread.mockResolvedValue({
      lockVersion: null,
      outcome: "role_locked",
      strategyId: null,
      threadNumber: null,
    });

    const result = await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm({ threadId: "" }),
    );

    expect(result).toEqual({ code: "role-locked", status: "error" });
    expect(mocks.requestSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("redirects a forbidden actor found while resolving the first chat", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await sendSourcingMessageAction(
      idleSourcingChatActionState,
      sendMessageForm({ threadId: "" }),
    );

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
    expect(mocks.requestSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("refuses an answer that names no chat, never opening one", async () => {
    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm({ threadId: "" }),
    );

    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.createSourcingChatThread).not.toHaveBeenCalled();
    expect(mocks.requestSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("names the chat on a chip removal, an approval and a tuning edit", async () => {
    mocks.saveSourcingStrategyEdit.mockResolvedValue({
      lockVersion: BigInt(2),
      outcome: "saved",
      strategyId: otherThreadId,
      versionId,
      versionNumber: 2,
    });
    mocks.setSourcingStrategyApproval.mockResolvedValue({
      latestApprovedVersionId: versionId,
      lockVersion: BigInt(2),
      outcome: "approved",
      strategyId: otherThreadId,
    });

    await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm({ threadId: otherThreadId }),
    );
    await setSourcingStrategyApprovalAction(
      idleSourcingApprovalActionState,
      approveForm({ threadId: otherThreadId }),
    );

    expect(mocks.saveSourcingStrategyEdit).toHaveBeenCalledWith(
      expect.objectContaining({ roleId, strategyId: otherThreadId }),
    );
    expect(mocks.setSourcingStrategyApproval).toHaveBeenCalledWith(
      expect.objectContaining({ roleId, strategyId: otherThreadId }),
    );
  });

  it("refuses a chip removal, an approval and a tuning edit that name no chat", async () => {
    expect(
      await removeSourcingStrategyFilterAction(
        idleSourcingActionState,
        removeChipForm({ threadId: "" }),
      ),
    ).toEqual({ code: "invalid-request", status: "error" });
    expect(
      await setSourcingStrategyApprovalAction(
        idleSourcingApprovalActionState,
        approveForm({ threadId: "" }),
      ),
    ).toEqual({ code: "invalid-request", status: "error" });
    expect(
      await saveSourcingChecklistTuningAction(
        idleSourcingChecklistTuningActionState,
        tuningAllowanceForm({ threadId: "" }),
      ),
    ).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.saveSourcingStrategyEdit).not.toHaveBeenCalled();
    expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
    expect(mocks.saveSourcingChecklistTuning).not.toHaveBeenCalled();
  });

  it("maps a chat archived under an edit to a conflict and refreshes the page", async () => {
    mocks.saveSourcingStrategyEdit.mockResolvedValue({
      lockVersion: null,
      outcome: "thread_archived",
      strategyId: null,
      versionId: null,
      versionNumber: null,
    });

    const result = await removeSourcingStrategyFilterAction(
      idleSourcingActionState,
      removeChipForm(),
    );

    expect(result).toEqual({ code: "conflict", status: "error" });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reads and runs the chat the form names, and refuses one that is not the Role's", async () => {
    mocks.requestSourcingRun.mockResolvedValue(createdRun());

    await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm({ threadId: otherThreadId }),
    );
    expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
      { actorAuthUserId, actorMemberId },
      roleId,
      otherThreadId,
    );

    mocks.requestSourcingRun.mockClear();
    mocks.loadSourcingWorkspace.mockResolvedValue({
      outcome: "thread_not_found",
    });
    const refused = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm({ threadId: otherThreadId }),
    );
    expect(refused).toEqual({ code: "not-found", status: "error" });
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
  });

  it("maps a Run refused because another chat's search is open", async () => {
    mocks.requestSourcingRun.mockResolvedValue({
      blockingStrategyId: otherThreadId,
      outcome: "run_active",
    });

    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );

    expect(result).toEqual({ code: "run-active", status: "error" });
  });

  it("reads the chat the form names for Find more", async () => {
    mocks.requestSourcingRun.mockResolvedValue(createdRun());

    await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm({ threadId: otherThreadId }),
    );

    expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
      { actorAuthUserId, actorMemberId },
      roleId,
      otherThreadId,
    );
  });
});

describe("the chat strip's commands (PRO-327)", () => {
  const newThreadId = "00000000-0000-4000-8000-000000000999";
  const nextThreadId = "00000000-0000-4000-8000-000000000998";

  function threadForm(fields: Readonly<Record<string, string>>) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return form;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
  });

  it("opens a blank chat and lands on it", async () => {
    mocks.createSourcingChatThread.mockResolvedValue({
      lockVersion: BigInt(0),
      outcome: "created",
      strategyId: newThreadId,
      threadNumber: 2,
    });

    await createSourcingChatThreadAction(
      idleSourcingThreadActionState,
      threadForm({ idempotencyKey, roleId }),
    );

    expect(mocks.createSourcingChatThread).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey, roleId }),
    );
    expectRefreshBeforeRedirect();
    expect(mocks.redirect).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing?thread=${newThreadId}`,
    );
  });

  it("reports the open-chat ceiling, a locked Role and a bad request", async () => {
    mocks.createSourcingChatThread.mockResolvedValue({
      lockVersion: null,
      outcome: "thread_limit",
      strategyId: null,
      threadNumber: null,
    });
    expect(
      await createSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({ idempotencyKey, roleId }),
      ),
    ).toEqual({ code: "thread-limit", status: "error" });

    mocks.createSourcingChatThread.mockResolvedValue({
      lockVersion: null,
      outcome: "role_locked",
      strategyId: null,
      threadNumber: null,
    });
    expect(
      await createSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({ idempotencyKey, roleId }),
      ),
    ).toEqual({ code: "role-locked", status: "error" });

    expect(
      await createSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({ roleId }),
      ),
    ).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("renames a chat on the lock the Member read and refreshes", async () => {
    mocks.renameSourcingChatThread.mockResolvedValue({
      lockVersion: BigInt(4),
      outcome: "renamed",
      strategyId,
      title: "NYC sellers",
    });

    const result = await renameSourcingChatThreadAction(
      idleSourcingThreadActionState,
      threadForm({
        lockVersion: "3",
        roleId,
        threadId: strategyId,
        title: "NYC sellers",
      }),
    );

    expect(result).toEqual({ status: "success" });
    expect(mocks.renameSourcingChatThread).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedLockVersion: BigInt(3),
        roleId,
        strategyId,
        title: "NYC sellers",
      }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("maps a stale rename to a conflict that refreshes the strip", async () => {
    mocks.renameSourcingChatThread.mockResolvedValue({
      lockVersion: null,
      outcome: "conflict",
      strategyId: null,
      title: null,
    });

    const result = await renameSourcingChatThreadAction(
      idleSourcingThreadActionState,
      threadForm({
        lockVersion: "3",
        roleId,
        threadId: strategyId,
        title: "Renamed",
      }),
    );

    expect(result).toEqual({ code: "conflict", status: "error" });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("maps an invalid name to an invalid request", async () => {
    mocks.renameSourcingChatThread.mockResolvedValue({
      lockVersion: null,
      outcome: "invalid_request",
      strategyId: null,
      title: null,
    });

    expect(
      await renameSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({
          lockVersion: "3",
          roleId,
          threadId: strategyId,
          title: "   ",
        }),
      ),
    ).toEqual({ code: "invalid-request", status: "error" });
  });

  it("archives a chat and lands where the strip chose", async () => {
    mocks.archiveSourcingChatThread.mockResolvedValue({
      archivedAt: new Date("2026-10-08T12:00:00.000Z"),
      lockVersion: BigInt(5),
      outcome: "archived",
      strategyId,
    });

    await archiveSourcingChatThreadAction(
      idleSourcingThreadActionState,
      threadForm({
        landOnThreadId: nextThreadId,
        roleId,
        threadId: strategyId,
      }),
    );

    expect(mocks.archiveSourcingChatThread).toHaveBeenCalledWith(
      expect.objectContaining({ roleId, strategyId }),
    );
    expectRefreshBeforeRedirect();
    expect(mocks.redirect).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing?thread=${nextThreadId}`,
    );
  });

  it("lands on the bare tab when no chat is left to land on", async () => {
    mocks.archiveSourcingChatThread.mockResolvedValue({
      archivedAt: new Date("2026-10-08T12:00:00.000Z"),
      lockVersion: BigInt(5),
      outcome: "archived",
      strategyId,
    });

    await archiveSourcingChatThreadAction(
      idleSourcingThreadActionState,
      threadForm({ landOnThreadId: "", roleId, threadId: strategyId }),
    );

    expectRefreshBeforeRedirect();
    expect(mocks.redirect).toHaveBeenCalledWith(`/roles/${roleId}/sourcing`);
  });

  it("refuses to archive a chat with a turn or a search in flight, without leaving", async () => {
    mocks.archiveSourcingChatThread.mockResolvedValue({
      archivedAt: null,
      lockVersion: null,
      outcome: "turn_in_flight",
      strategyId: null,
    });
    expect(
      await archiveSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({ landOnThreadId: "", roleId, threadId: strategyId }),
      ),
    ).toEqual({ code: "turn-in-flight", status: "error" });

    mocks.archiveSourcingChatThread.mockResolvedValue({
      archivedAt: null,
      lockVersion: null,
      outcome: "run_active",
      strategyId: null,
    });
    expect(
      await archiveSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({ landOnThreadId: "", roleId, threadId: strategyId }),
      ),
    ).toEqual({ code: "run-active", status: "error" });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("restores a chat and lands on it, or reports the ceiling", async () => {
    mocks.restoreSourcingChatThread.mockResolvedValue({
      lockVersion: BigInt(6),
      outcome: "restored",
      strategyId,
    });
    await restoreSourcingChatThreadAction(
      idleSourcingThreadActionState,
      threadForm({ roleId, threadId: strategyId }),
    );
    expectRefreshBeforeRedirect();
    expect(mocks.redirect).toHaveBeenCalledWith(
      `/roles/${roleId}/sourcing?thread=${strategyId}`,
    );

    mocks.redirect.mockClear();
    mocks.refresh.mockClear();
    mocks.restoreSourcingChatThread.mockResolvedValue({
      lockVersion: null,
      outcome: "thread_limit",
      strategyId: null,
    });
    expect(
      await restoreSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({ roleId, threadId: strategyId }),
      ),
    ).toEqual({ code: "thread-limit", status: "error" });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("sends a forbidden actor away from every chat command", async () => {
    mocks.createSourcingChatThread.mockResolvedValue({
      lockVersion: null,
      outcome: "actor_forbidden",
      strategyId: null,
      threadNumber: null,
    });
    await createSourcingChatThreadAction(
      idleSourcingThreadActionState,
      threadForm({ idempotencyKey, roleId }),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("answers unavailable when the database cannot", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("down");
    });
    expect(
      await restoreSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({ roleId, threadId: strategyId }),
      ),
    ).toEqual({ code: "unavailable", status: "error" });
  });
});
