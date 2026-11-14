// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

import { sourcingSearchSpecSchema } from "@provena/contracts";

const mocks = vi.hoisted(() => ({
  activateRoleForSourcing: vi.fn(),
  applySourcingAnalysisSuggestion: vi.fn(),
  archiveSourcingChatThread: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  createSourcingChatThread: vi.fn(),
  loadRoleSourcingActivation: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  redirect: vi.fn(),
  refresh: vi.fn(),
  refusesOldSourcingWrite: vi.fn(async () => false),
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

vi.mock("@/features/roles/old-sourcing-write-guard", () => ({
  oldSourcingWriteRefusal: Object.freeze({
    code: "unavailable",
    status: "error",
  }),
  refusesOldSourcingWrite: mocks.refusesOldSourcingWrite,
}));

vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleCommittedOutboxWake,
}));

import {
  answerSourcingChatQuestionsAction,
  approveSourcingProposalAction,
  archiveSourcingChatThreadAction,
  createSourcingChatThreadAction,
  findMoreSourcingMatchesAction,
  renameSourcingChatThreadAction,
  restoreSourcingChatThreadAction,
  runSourcingSearchAction,
  requestSourcingRunRescoreAction,
  sendSourcingMessageAction,
  stopSourcingMessageAction,
  stopSourcingRunAction,
} from "./sourcing-actions";
import {
  idleSourcingChatActionState,
  idleSourcingChatAnswerActionState,
  idleSourcingChatStopActionState,
  idleSourcingProposalApproveActionState,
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
      loadRoleSourcingActivation: mocks.loadRoleSourcingActivation,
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
        answers: [{ optionId: "5-plus", questionId: "team-size", text: null }],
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

  it("passes an answer the Member typed, beside one they chose, to the next turn", async () => {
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
    const typed = "x".repeat(500);

    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm({
        answers: JSON.stringify([
          { optionId: "5-plus", questionId: "team-size" },
          { questionId: "notes", text: typed },
          { questionId: "more-notes", text: typed },
        ]),
      }),
    );

    expect(result).toEqual({ status: "sent" });
    expect(mocks.requestSourcingChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        answers: [
          { optionId: "5-plus", questionId: "team-size", text: null },
          { optionId: null, questionId: "notes", text: typed },
          { optionId: null, questionId: "more-notes", text: typed },
        ],
      }),
    );
  });

  it("reports answers-invalid on an answer that is both an option and typed words", async () => {
    const result = await answerSourcingChatQuestionsAction(
      idleSourcingChatAnswerActionState,
      answerQuestionsForm({
        answers: JSON.stringify([
          { optionId: "5-plus", questionId: "team-size", text: "Five" },
        ]),
      }),
    );
    expect(result).toEqual({ code: "answers-invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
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

const runId = "00000000-0000-4000-8000-000000000801";
const runJobId = "00000000-0000-4000-8000-000000000802";
const runCompanyId = "00000000-0000-4000-8000-000000000803";
const runOutboxEventId = "00000000-0000-4000-8000-000000000804";

function runForm(overrides: Readonly<Record<string, string>> = {}): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    idempotencyKey,
    roleId,
    runId,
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

// A checklist v2 spec with a query plan: the only kind the Exa chat searches.
// The real workspace loader parses it, so it must be one the contract accepts.
const exaSpec = sourcingSearchSpecSchema.parse({
  kind: "checklist",
  schemaVersion: 2,
  queryPlan: {
    schemaVersion: 1,
    variants: [{ query: "SDRs in New York", numResults: 10 }],
  },
  ranking: [],
  requirements: [],
  definitions: [],
  notes: { assumptions: [], answers: [] },
});

/** The thread's approved current version: what Try again and Find more read. */
function exaWorkspace(overrides: Readonly<Record<string, unknown>> = {}) {
  return Object.freeze({
    ...loadedWorkspace(),
    currentVersion: Object.freeze({
      ...loadedWorkspace().currentVersion,
      spec: exaSpec,
    }),
    latestApprovedVersionId: versionId,
    ...overrides,
  });
}

/** Everything an Exa request carries that the browser never chooses. */
const exaRequestShape = Object.freeze({
  batchSize: 100,
  costCapMicroUsd: 2_500_000,
  creditCapMilli: null,
  providerQuery: null,
  queryVariantCap: null,
  requestedMatchCount: 50,
  source: "exa_search",
});

/** The search a Try again button is drawn for: the chat's newest, failed. */
function failedRun(overrides: Readonly<Record<string, unknown>> = {}) {
  return exaLatestRun({
    failureCode: "provider_timeout",
    status: "failed",
    stopReason: null,
    ...overrides,
  });
}

describe("runSourcingSearchAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestRun: failedRun() }),
    );
  });

  describe("a stale tab", () => {
    it.each([
      ["a different search is now the newest", failedRun({ id: stoppedRunId })],
      ["the search was repaired and completed", exaLatestRun()],
      [
        "the search was requested again and is queued",
        failedRun({ status: "queued", completedAt: null, failureCode: null }),
      ],
      ["there is no search at all", null],
    ])(
      "starts nothing, refreshes and says the search changed when %s",
      async (_name, latestRun) => {
        mocks.loadSourcingWorkspace.mockResolvedValue(
          exaWorkspace({ latestRun }),
        );
        const result = await runSourcingSearchAction(
          idleSourcingRunActionState,
          runForm(),
        );
        expect(result).toEqual({ code: "conflict", status: "error" });
        expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
        expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
        expect(mocks.refresh).toHaveBeenCalledOnce();
      },
    );

    it("refuses a form that names no search, before any database call", async () => {
      const form = runForm();
      form.delete("runId");
      expect(
        await runSourcingSearchAction(idleSourcingRunActionState, form),
      ).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });
  });

  it("requests the approved version as an Exa search with the default cap and wakes the outbox", async () => {
    mocks.requestSourcingRun.mockResolvedValue(createdRun());

    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );

    expect(result).toEqual({ status: "queued" });
    expect(mocks.requestSourcingRun).toHaveBeenCalledOnce();
    const command = mocks.requestSourcingRun.mock.calls[0]?.[0];
    expect(command).toEqual(
      expect.objectContaining({
        ...exaRequestShape,
        idempotencyKey,
        roleId,
        strategyId,
        versionId,
        versionLockVersion: BigInt(1),
      }),
    );
    expect(command.parentRunId).toBeUndefined();
    expect(command.poolAsOfDateUtc).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: runOutboxEventId }),
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("does not wake the outbox on a replayed request", async () => {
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

  it.each([
    ["an unexpected extra field", { extra: "value" }],
    ["a posted batch size", { batchSize: "300" }],
    ["a posted match count", { requestedMatchCount: "200" }],
    ["a posted cost cap", { costCapMicroUsd: "10000000" }],
  ])(
    "reports invalid-request on %s, before any database call",
    async (_name, extra) => {
      const result = await runSourcingSearchAction(
        idleSourcingRunActionState,
        runForm(extra),
      );
      expect(result).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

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

  it("refuses a current version that is not the approved one, without asking the door", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestApprovedVersionId: null }),
    );
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );
    expect(result).toEqual({ code: "strategy-not-approved", status: "error" });
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
  });

  it("refuses a version that is not a checklist v2 spec, without asking the door", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      ...loadedWorkspace(),
      latestApprovedVersionId: versionId,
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
    ["plan_missing", "plan-missing"],
  ] as const)("maps the door outcome %s to %s", async (outcome, code) => {
    mocks.requestSourcingRun.mockResolvedValue({ outcome });
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );
    expect(result).toEqual({ code, status: "error" });
  });

  it("reports a conflict and refreshes without claiming the run started", async () => {
    mocks.requestSourcingRun.mockResolvedValue({ outcome: "conflict" });
    const result = await runSourcingSearchAction(
      idleSourcingRunActionState,
      runForm(),
    );
    expect(result).toEqual({ code: "conflict", status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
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

// A completed Exa run's lineage summary, shaped exactly like
// `SourcingWorkspacePortLatestRun` so the real `loadSourcingWorkspace` parses it
// (never mocked in this file).
function exaLatestRun(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    batchSize: 100,
    companyCreditsUsedMilli: 0,
    completedAt: new Date("2026-10-31T09:10:00.000Z"),
    costCapMicroUsd: 2_500_000,
    costMicroUsd: 210_000,
    createdAt: new Date("2026-10-31T09:05:00.000Z"),
    creditCapMilli: null,
    creditsKnown: false,
    creditsUsedMilli: null,
    failureCode: null,
    findMore: Object.freeze({ available: true, reason: "none" }),
    hiddenCount: 1,
    id: runId,
    lineageKind: null,
    lineageScanPoolAsOfDate: "2026-10-31",
    lineageScanVersionId: versionId,
    matchCount: 20,
    nearMissCount: 5,
    netNewCount: 0,
    notRecheckedCount: null,
    pageCount: 1,
    parentRunId: null,
    pendingJudgementCount: 0,
    poolTotalCount: null,
    queryVariantCap: 5,
    recheckedCount: null,
    requestedMatchCount: 50,
    requirementPassCounts: Object.freeze([]),
    resultMatchCount: 20,
    resultNearMissCount: 5,
    returnedCount: 80,
    runNumber: 1,
    scannedCount: 80,
    source: "exa_search",
    status: "completed",
    stopReason: "target_reached",
    strategyVersionId: versionId,
    ...overrides,
  };
}

describe("findMoreSourcingMatchesAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestRun: exaLatestRun() }),
    );
  });

  describe("a stale tab", () => {
    it.each([
      [
        "a different search is now the newest",
        exaLatestRun({ id: stoppedRunId }),
      ],
      [
        "the search was continued and its child is queued",
        exaLatestRun({ completedAt: null, status: "queued" }),
      ],
      ["the search failed after the page was drawn", failedRun()],
    ])(
      "continues nothing, refreshes and says the search changed when %s",
      async (_name, latestRun) => {
        mocks.loadSourcingWorkspace.mockResolvedValue(
          exaWorkspace({ latestRun }),
        );
        const result = await findMoreSourcingMatchesAction(
          idleSourcingRunActionState,
          findMoreForm(),
        );
        expect(result).toEqual({ code: "conflict", status: "error" });
        expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
        expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
        expect(mocks.refresh).toHaveBeenCalledOnce();
      },
    );

    it("refuses a form that names no search, before any database call", async () => {
      const form = findMoreForm();
      form.delete("runId");
      expect(
        await findMoreSourcingMatchesAction(idleSourcingRunActionState, form),
      ).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });
  });

  it("continues the newest Exa run at its own pinned pool date", async () => {
    mocks.requestSourcingRun.mockResolvedValue(createdRun());

    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm(),
    );

    expect(result).toEqual({ status: "queued" });
    expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({
        ...exaRequestShape,
        idempotencyKey,
        parentRunId: runId,
        poolAsOfDateUtc: "2026-10-31",
        roleId,
        strategyId,
        versionId,
      }),
    );
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: runOutboxEventId }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ["an unexpected extra field", { extra: "value" }],
    ["a posted match count", { requestedMatchCount: "50" }],
    ["a posted acknowledgement", { acknowledgeCreditCap: "1" }],
  ])(
    "reports invalid-request on %s, before any database call",
    async (_name, extra) => {
      const result = await findMoreSourcingMatchesAction(
        idleSourcingRunActionState,
        findMoreForm(extra),
      );
      expect(result).toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("refuses continuation-unavailable without a run to continue", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestRun: null }),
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

  it("refuses continuation-unavailable when the newest run is a Crust run", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestRun: exaLatestRun({ source: "crust_search" }) }),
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
    ["plan_exhausted", "plan-exhausted"],
    ["plan_missing", "plan-missing"],
    ["not_approved", "strategy-not-approved"],
    ["role_locked", "role-locked"],
    ["run_active", "run-active"],
  ] as const)("maps the door outcome %s to %s", async (outcome, code) => {
    mocks.requestSourcingRun.mockResolvedValue({ outcome });
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm(),
    );
    expect(result).toEqual({ code, status: "error" });
  });

  it("reports a changed pool as a conflict and refreshes", async () => {
    mocks.requestSourcingRun.mockResolvedValue({ outcome: "pool_changed" });
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm(),
    );
    expect(result).toEqual({ code: "conflict", status: "error" });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("reports unavailable when the database throws", async () => {
    mocks.loadSourcingWorkspace.mockRejectedValue(new Error("boom"));
    const result = await findMoreSourcingMatchesAction(
      idleSourcingRunActionState,
      findMoreForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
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
});

function findMoreForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    idempotencyKey,
    roleId,
    runId,
    threadId: strategyId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

const companyBrainVersionId = "00000000-0000-4000-8000-000000000810";

function proposalForm(
  overrides: Readonly<Record<string, string>> = {},
): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    idempotencyKey,
    lockVersion: "1",
    roleId,
    roleLockVersion: "",
    threadId: strategyId,
    timeZone: "",
    versionId,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function activationSnapshot(overrides: Readonly<Record<string, unknown>> = {}) {
  return Object.freeze({
    outcome: "loaded",
    snapshot: Object.freeze({
      companyBrainVersionId,
      companyId,
      readiness: "strategy_not_approved",
      roleBrainVersionId: brainVersionId,
      roleId,
      roleLockVersion: BigInt(5),
      roleStatus: "active",
      strategyId,
      strategyLockVersion: BigInt(1),
      strategyVersionId: versionId,
      timeZone: "UTC",
      ...overrides,
    }),
  });
}

const turnFixture = Object.freeze({
  agentReply: null,
  analysis: null,
  answers: null,
  assumptions: [],
  baseVersionId: null,
  baseVersionNumber: null,
  completedAt: null,
  components: null,
  costMicroUsd: 0,
  createdAt: new Date("2026-10-31T00:00:00.000Z"),
  envelopeVersion: null,
  errorCode: null,
  estimate: null,
  id: "00000000-0000-4000-8000-000000000990",
  kind: "message",
  memberMessage: "Narrower",
  preview: null,
  progressDetail: null,
  progressLabel: "queued",
  questions: null,
  resultVersionId: null,
  status: "succeeded",
  turnIntent: null,
  webSources: [],
});

function activeRunOf(owner: string) {
  return Object.freeze({
    runId,
    runNumber: 2,
    status: "running",
    strategyId: owner,
    threadNumber: 1,
    threadTitle: null,
  });
}

const approvedOutcome = Object.freeze({
  latestApprovedVersionId: versionId,
  lockVersion: BigInt(2),
  outcome: "approved",
  strategyId,
});

describe("approveSourcingProposalAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
    // A pending proposal: the chat's current version, a query plan, not approved.
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestApprovedVersionId: null }),
    );
    mocks.loadRoleSourcingActivation.mockResolvedValue(activationSnapshot());
    mocks.setSourcingStrategyApproval.mockResolvedValue(approvedOutcome);
    mocks.activateRoleForSourcing.mockResolvedValue({
      activatedAt: new Date("2026-10-31T00:00:00.000Z"),
      outcome: "activated",
      roleId,
      roleLockVersion: BigInt(6),
    });
    mocks.requestSourcingRun.mockResolvedValue(createdRun());
  });

  describe("what is refused before anything is written", () => {
    const nothingWritten = () => {
      expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
      expect(mocks.activateRoleForSourcing).not.toHaveBeenCalled();
      expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
      expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    };

    it.each([
      [
        "an answer in flight on the chat",
        exaWorkspace({
          latestApprovedVersionId: null,
          turns: [{ ...turnFixture, status: "processing" }],
        }),
        "turn-in-flight",
      ],
      [
        "a chat the list marks as answering",
        exaWorkspace({
          latestApprovedVersionId: null,
          threads: [
            {
              approved: false,
              archivedAt: null,
              archivedByName: null,
              createdAt: new Date("2026-10-31T00:00:00.000Z"),
              hasActiveTurn: true,
              id: strategyId,
              lastActivityAt: new Date("2026-10-31T00:00:00.000Z"),
              lockVersion: BigInt(1),
              newestRunSource: null,
              threadNumber: 1,
              title: null,
            },
          ],
        }),
        "turn-in-flight",
      ],
      [
        "a search running on this chat",
        exaWorkspace({
          activeRun: activeRunOf(strategyId),
          latestApprovedVersionId: null,
          runActive: true,
        }),
        "run-active",
      ],
      [
        "a search running on another chat",
        exaWorkspace({
          activeRun: activeRunOf("00000000-0000-4000-8000-000000000998"),
          latestApprovedVersionId: null,
          runActive: true,
        }),
        "other-thread-run-active",
      ],
      [
        "a Role Brain that is not approved",
        exaWorkspace({
          latestApprovedVersionId: null,
          roleBrainApproved: false,
        }),
        "role-brain-not-approved",
      ],
      [
        "a version with no query plan to search with",
        { ...loadedWorkspace(), latestApprovedVersionId: null },
        "plan-missing",
      ],
    ])("refuses %s, writing nothing", async (_name, workspace, code) => {
      mocks.loadSourcingWorkspace.mockResolvedValue(workspace);
      const result = await approveSourcingProposalAction(
        idleSourcingProposalApproveActionState,
        proposalForm(),
      );
      expect(result).toEqual({ code, status: "error" });
      nothingWritten();
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it.each([
      ["paused", { roleStatus: "paused" }, "role-locked"],
      ["archived", { roleStatus: "archived" }, "role-locked"],
      [
        "in an inactive Company",
        { readiness: "company_inactive" },
        "company-inactive",
      ],
    ])(
      "refuses a Role that is %s, writing nothing",
      async (_name, overrides, code) => {
        mocks.loadRoleSourcingActivation.mockResolvedValue(
          activationSnapshot(overrides),
        );
        const result = await approveSourcingProposalAction(
          idleSourcingProposalApproveActionState,
          proposalForm(),
        );
        expect(result).toEqual({ code, status: "error" });
        nothingWritten();
      },
    );

    it("refuses a draft Role whose lock moved since the card was drawn, and refreshes", async () => {
      mocks.loadRoleSourcingActivation.mockResolvedValue(
        activationSnapshot({ roleLockVersion: BigInt(6), roleStatus: "draft" }),
      );
      const result = await approveSourcingProposalAction(
        idleSourcingProposalApproveActionState,
        proposalForm({ roleLockVersion: "5", timeZone: "America/Toronto" }),
      );
      expect(result).toEqual({ code: "role-changed", status: "error" });
      nothingWritten();
      expect(mocks.refresh).toHaveBeenCalledOnce();
    });
  });

  describe("an approved version whose search never started", () => {
    beforeEach(() => {
      mocks.loadSourcingWorkspace.mockResolvedValue(exaWorkspace());
    });

    it("starts the search without approving a second time", async () => {
      const result = await approveSourcingProposalAction(
        idleSourcingProposalApproveActionState,
        proposalForm(),
      );
      expect(result).toEqual({ status: "success" });
      expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
      expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
        expect.objectContaining({
          ...exaRequestShape,
          versionId,
          versionLockVersion: BigInt(1),
        }),
      );
      // The search is the only write, and the page must show it.
      expect(mocks.refresh).toHaveBeenCalledOnce();
    });

    it("activates a draft Role first, against the strategy lock it read", async () => {
      mocks.loadRoleSourcingActivation.mockResolvedValue(
        activationSnapshot({ roleStatus: "draft" }),
      );
      const result = await approveSourcingProposalAction(
        idleSourcingProposalApproveActionState,
        proposalForm({ roleLockVersion: "5", timeZone: "America/Toronto" }),
      );
      expect(result).toEqual({ status: "success" });
      expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
      expect(mocks.activateRoleForSourcing).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedStrategyLockVersion: BigInt(1),
          reviewedTimeZone: "America/Toronto",
        }),
      );
      expect(mocks.requestSourcingRun).toHaveBeenCalledOnce();
    });

    it("still refuses a search running anywhere, and an answer in flight", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue(
        exaWorkspace({ activeRun: activeRunOf(strategyId), runActive: true }),
      );
      expect(
        await approveSourcingProposalAction(
          idleSourcingProposalApproveActionState,
          proposalForm(),
        ),
      ).toEqual({ code: "run-active", status: "error" });
      expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
    });
  });

  it("approves the card's version and starts the Exa search on an active Role", async () => {
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );

    expect(result).toEqual({ status: "success" });
    expect(mocks.setSourcingStrategyApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        approved: true,
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(1),
        roleId,
        strategyId,
      }),
    );
    expect(mocks.activateRoleForSourcing).not.toHaveBeenCalled();
    // The run is pinned to the lock the approval produced, not the one posted.
    expect(mocks.requestSourcingRun).toHaveBeenCalledWith(
      expect.objectContaining({
        ...exaRequestShape,
        idempotencyKey,
        roleId,
        strategyId,
        versionId,
        versionLockVersion: BigInt(2),
      }),
    );
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: runOutboxEventId }),
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("runs the three doors in the one order they accept", async () => {
    mocks.loadRoleSourcingActivation.mockResolvedValue(
      activationSnapshot({ roleStatus: "draft" }),
    );
    await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm({ roleLockVersion: "5", timeZone: "America/Toronto" }),
    );
    const order = (mock: { mock: { invocationCallOrder: number[] } }) =>
      mock.mock.invocationCallOrder[0] ?? Number.NaN;
    expect(order(mocks.setSourcingStrategyApproval)).toBeLessThan(
      order(mocks.activateRoleForSourcing),
    );
    expect(order(mocks.activateRoleForSourcing)).toBeLessThan(
      order(mocks.requestSourcingRun),
    );
  });

  it("activates a draft Role with the reviewed zone and the fences it read, then starts the search", async () => {
    mocks.loadRoleSourcingActivation.mockResolvedValue(
      activationSnapshot({ roleStatus: "draft", timeZone: null }),
    );

    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm({ roleLockVersion: "5", timeZone: "America/Toronto" }),
    );

    expect(result).toEqual({ status: "success" });
    expect(mocks.activateRoleForSourcing).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCompanyBrainVersionId: companyBrainVersionId,
        expectedCompanyId: companyId,
        expectedRoleBrainVersionId: brainVersionId,
        expectedRoleLockVersion: BigInt(5),
        expectedStrategyId: strategyId,
        // The strategy's lock after the approval just written.
        expectedStrategyLockVersion: BigInt(2),
        expectedStrategyVersionId: versionId,
        idempotencyKey,
        reviewedTimeZone: "America/Toronto",
        roleId,
      }),
    );
    expect(mocks.requestSourcingRun).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ["no time zone", { roleLockVersion: "5", timeZone: "" }],
    ["a blank time zone", { roleLockVersion: "5", timeZone: "   " }],
    ["no Role lock version", { roleLockVersion: "", timeZone: "UTC" }],
  ])("approves nothing for a draft Role with %s", async (_name, fields) => {
    mocks.loadRoleSourcingActivation.mockResolvedValue(
      activationSnapshot({ roleStatus: "draft" }),
    );

    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(fields),
    );

    expect(result).toEqual({
      code: "activation-failed",
      reason: "time-zone-missing",
      status: "error",
    });
    expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
    expect(mocks.activateRoleForSourcing).not.toHaveBeenCalled();
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("refuses a version that is no longer current and refreshes the card", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm({ versionId: "00000000-0000-4000-8000-000000000999" }),
    );
    expect(result).toEqual({ code: "not-current-version", status: "error" });
    expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
    expect(mocks.activateRoleForSourcing).not.toHaveBeenCalled();
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("refuses a stale lock version without writing anything", async () => {
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm({ lockVersion: "0" }),
    );
    expect(result).toEqual({ code: "not-current-version", status: "error" });
    expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
    expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
  });

  it.each([
    ["role_locked", "role-locked"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_not_found", "not-found"],
    ["run_active", "run-active"],
    ["conflict", "not-current-version"],
  ] as const)(
    "maps an approval refused as %s to %s and requests nothing else",
    async (outcome, code) => {
      mocks.setSourcingStrategyApproval.mockResolvedValue({
        latestApprovedVersionId: null,
        lockVersion: null,
        outcome,
        strategyId: null,
      });
      const result = await approveSourcingProposalAction(
        idleSourcingProposalApproveActionState,
        proposalForm(),
      );
      expect(result).toEqual({ code, status: "error" });
      expect(mocks.activateRoleForSourcing).not.toHaveBeenCalled();
      expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["company_inactive", "company-inactive"],
    ["role_inactive", "role-inactive"],
    ["strategy_not_approved", "strategy-not-approved"],
    ["time_zone_missing", "time-zone-missing"],
    ["conflict", "conflict"],
  ] as const)(
    "keeps the approval, requests no search and names an activation refused as %s",
    async (outcome, reason) => {
      mocks.loadRoleSourcingActivation.mockResolvedValue(
        activationSnapshot({ roleStatus: "draft" }),
      );
      mocks.activateRoleForSourcing.mockResolvedValue({
        activatedAt: null,
        outcome,
        roleId: null,
        roleLockVersion: null,
      });

      const result = await approveSourcingProposalAction(
        idleSourcingProposalApproveActionState,
        proposalForm({ roleLockVersion: "5", timeZone: "UTC" }),
      );

      expect(result).toEqual({
        code: "activation-failed",
        reason,
        status: "error",
      });
      expect(mocks.requestSourcingRun).not.toHaveBeenCalled();
      // The approval is stored, so the page is refreshed to show it.
      expect(mocks.refresh).toHaveBeenCalledOnce();
    },
  );

  it("keeps the approval and the activation when the search is refused", async () => {
    mocks.loadRoleSourcingActivation.mockResolvedValue(
      activationSnapshot({ roleStatus: "draft" }),
    );
    mocks.requestSourcingRun.mockResolvedValue({
      blockingStrategyId: strategyId,
      outcome: "run_active",
    });

    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm({ roleLockVersion: "5", timeZone: "UTC" }),
    );

    expect(result).toEqual({ code: "run-active", status: "error" });
    expect(mocks.activateRoleForSourcing).toHaveBeenCalledOnce();
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("names a search another chat owns", async () => {
    mocks.requestSourcingRun.mockResolvedValue({
      blockingStrategyId: "00000000-0000-4000-8000-000000000998",
      outcome: "run_active",
    });
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(result).toEqual({
      code: "other-thread-run-active",
      status: "error",
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ["plan_missing", "plan-missing"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_locked", "role-locked"],
    ["not_approved", "search-not-started"],
    ["conflict", "search-not-started"],
  ] as const)("maps a search refused as %s to %s", async (outcome, code) => {
    mocks.requestSourcingRun.mockResolvedValue({ outcome });
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(result).toEqual({ code, status: "error" });
  });

  it("does not wake the outbox on a replayed search request", async () => {
    mocks.requestSourcingRun.mockResolvedValue(
      createdRun({
        outboxEventId: null,
        outcome: "replayed",
        wasReplayed: true,
      }),
    );
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(result).toEqual({ status: "success" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("rejects malformed, extra, missing and duplicate fields before a database call", async () => {
    const duplicated = proposalForm();
    duplicated.append("versionId", versionId);
    const missing = proposalForm();
    missing.delete("timeZone");
    const extra = proposalForm();
    extra.set("costCapMicroUsd", "10000000");
    for (const form of [
      proposalForm({ lockVersion: "-1" }),
      proposalForm({ lockVersion: "" }),
      proposalForm({ roleLockVersion: "x" }),
      proposalForm({ versionId: "not-a-uuid" }),
      proposalForm({ threadId: "" }),
      proposalForm({ idempotencyKey: "nope" }),
      proposalForm({ timeZone: "x".repeat(256) }),
      duplicated,
      missing,
      extra,
    ]) {
      expect(
        await approveSourcingProposalAction(
          idleSourcingProposalApproveActionState,
          form,
        ),
      ).toEqual({ code: "invalid-request", status: "error" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("authenticates before any database work", async () => {
    await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(mocks.requireActiveMember.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.createDatabase.mock.invocationCallOrder[0] ?? Number.NaN,
    );
  });

  it("redirects a forbidden actor and writes nothing", async () => {
    mocks.loadRoleSourcingActivation.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
    expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
  });

  it("reports a chat that is not the Role's as not found", async () => {
    mocks.loadRoleSourcingActivation.mockResolvedValue({
      outcome: "thread_not_found",
    });
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(result).toEqual({ code: "not-found", status: "error" });
    expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
  });

  it("refreshes for what landed even when the database then fails to close", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.requestSourcingRun).toHaveBeenCalledOnce();
    // The approval and the search are stored, so the page must show them.
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("does not refresh when the database fails to close and nothing landed", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));
    mocks.loadRoleSourcingActivation.mockResolvedValue(
      activationSnapshot({ roleStatus: "paused" }),
    );
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.setSourcingStrategyApproval).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("reports unavailable when the database throws, and closes it", async () => {
    mocks.requestSourcingRun.mockRejectedValue(new Error("boom"));
    const result = await approveSourcingProposalAction(
      idleSourcingProposalApproveActionState,
      proposalForm(),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();
    // The approval landed before the throw, so the page is refreshed.
    expect(mocks.refresh).toHaveBeenCalledOnce();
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

  it("reads and runs the chat the form names, and refuses one that is not the Role's", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestRun: failedRun() }),
    );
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
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestRun: failedRun() }),
    );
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
    mocks.loadSourcingWorkspace.mockResolvedValue(
      exaWorkspace({ latestRun: exaLatestRun() }),
    );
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

  it("reports a conflict, and refreshes the list, when the agent chat has opened a newer thread", async () => {
    mocks.restoreSourcingChatThread.mockResolvedValue({
      lockVersion: null,
      outcome: "conversation_thread_open",
      strategyId: null,
    });
    expect(
      await restoreSourcingChatThreadAction(
        idleSourcingThreadActionState,
        threadForm({ roleId, threadId: strategyId }),
      ),
    ).toEqual({ code: "conflict", status: "error" });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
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

describe("the guard on the old tab's start-work actions", () => {
  const refusal = { code: "unavailable", status: "error" };
  const guarded = [
    [
      "approveSourcingProposalAction",
      approveSourcingProposalAction,
      idleSourcingProposalApproveActionState,
    ],
    [
      "sendSourcingMessageAction",
      sendSourcingMessageAction,
      idleSourcingChatActionState,
    ],
    [
      "answerSourcingChatQuestionsAction",
      answerSourcingChatQuestionsAction,
      idleSourcingChatAnswerActionState,
    ],
    [
      "runSourcingSearchAction",
      runSourcingSearchAction,
      idleSourcingRunActionState,
    ],
    [
      "findMoreSourcingMatchesAction",
      findMoreSourcingMatchesAction,
      idleSourcingRunActionState,
    ],
    [
      "requestSourcingRunRescoreAction",
      requestSourcingRunRescoreAction,
      idleSourcingRescoreActionState,
    ],
    [
      "createSourcingChatThreadAction",
      createSourcingChatThreadAction,
      idleSourcingThreadActionState,
    ],
    [
      "restoreSourcingChatThreadAction",
      restoreSourcingChatThreadAction,
      idleSourcingThreadActionState,
    ],
  ] as const;
  const open = [
    [
      "stopSourcingMessageAction",
      stopSourcingMessageAction,
      idleSourcingChatStopActionState,
    ],
    [
      "stopSourcingRunAction",
      stopSourcingRunAction,
      idleSourcingRunStopActionState,
    ],
    [
      "renameSourcingChatThreadAction",
      renameSourcingChatThreadAction,
      idleSourcingThreadActionState,
    ],
    [
      "archiveSourcingChatThreadAction",
      archiveSourcingChatThreadAction,
      idleSourcingThreadActionState,
    ],
  ] as const;

  beforeEach(() => {
    vi.clearAllMocks();
    setUpDatabase();
    mocks.refusesOldSourcingWrite.mockResolvedValue(false);
  });

  it.each(guarded)(
    "%s refuses a Member who is in the chat, or whose state is unreadable, and writes nothing",
    async (_name, action, idle) => {
      mocks.refusesOldSourcingWrite.mockResolvedValue(true);
      await expect(
        (action as (state: unknown, form: FormData) => Promise<unknown>)(
          idle,
          new FormData(),
        ),
      ).resolves.toEqual(refusal);
      expect(mocks.refusesOldSourcingWrite).toHaveBeenCalledExactlyOnceWith({
        authUserId: actorAuthUserId,
        id: actorMemberId,
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );

  it.each(guarded)(
    "%s goes on to read its form for a Member who is not in the chat",
    async (_name, action, idle) => {
      await expect(
        (action as (state: unknown, form: FormData) => Promise<unknown>)(
          idle,
          new FormData(),
        ),
      ).resolves.toEqual({ code: "invalid-request", status: "error" });
    },
  );

  it.each(open)(
    "%s never asks the guard, so a Member can still stop, rename or archive",
    async (_name, action, idle) => {
      mocks.refusesOldSourcingWrite.mockResolvedValue(true);
      await expect(
        (action as (state: unknown, form: FormData) => Promise<unknown>)(
          idle,
          new FormData(),
        ),
      ).resolves.toEqual({ code: "invalid-request", status: "error" });
      expect(mocks.refusesOldSourcingWrite).not.toHaveBeenCalled();
    },
  );
});
