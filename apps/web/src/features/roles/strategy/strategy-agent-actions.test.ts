// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  confirm: vi.fn(),
  createDatabase: vi.fn(),
  loadConfig: vi.fn(),
  loadConversation: vi.fn(),
  loadWorkspace: vi.fn(),
  projectPage: vi.fn(),
  randomUUID: vi.fn(),
  redirect: vi.fn(),
  reject: vi.fn(),
  retry: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleWake: vi.fn(),
  submit: vi.fn(),
  requireActiveMember: vi.fn(),
  webLogger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("node:crypto", () => ({ randomUUID: mocks.randomUUID }));
vi.mock("@provena/application", () => ({
  confirmStrategyChangeProposal: mocks.confirm,
  loadStrategyConversation: mocks.loadConversation,
  loadStrategyWorkspace: mocks.loadWorkspace,
  rejectStrategyChangeProposal: mocks.reject,
  retryStrategyAgentTurn: mocks.retry,
  submitStrategyAgentMessage: mocks.submit,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/features/roles/strategy/strategy-agent-data", () => ({
  projectStrategyAgentConversationPage: mocks.projectPage,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: mocks.webLogger }));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleWake,
}));

import { idleStrategyAgentActionState } from "./strategy-agent-action-state";
import {
  confirmStrategyChangeProposalAction,
  loadOlderStrategyAgentMessagesAction,
  rejectStrategyChangeProposalAction,
  retryStrategyAgentTurnAction,
  submitStrategyAgentMessageAction,
} from "./strategy-agent-actions";

const ids = Object.freeze({
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  company: "33333333-3333-4333-8333-333333333333",
  companyBrainVersion: "44444444-4444-4444-8444-444444444444",
  conversation: "55555555-5555-4555-8555-555555555555",
  idempotency: "66666666-6666-4666-8666-666666666666",
  job: "77777777-7777-4777-8777-777777777777",
  localCorrelation: "88888888-8888-4888-8888-888888888888",
  memberMessage: "99999999-9999-4999-8999-999999999999",
  outbox: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  persistedCorrelation: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  proposal: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  role: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  roleBrainVersion: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  strategy: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  strategyVersion: "01234567-89ab-4cde-8fab-0123456789ab",
});
const checksum = "a".repeat(64);
const database = Object.freeze({ close: mocks.close });
const writableWorkspace = Object.freeze({
  company: Object.freeze({ status: "active" }),
  role: Object.freeze({ status: "draft" }),
});

function baseForm(): FormData {
  const form = new FormData();
  form.set("expectedCompanyBrainVersionId", ids.companyBrainVersion);
  form.set("expectedContentChecksum", checksum);
  form.set("expectedCurrentVersionId", ids.strategyVersion);
  form.set("expectedRoleBrainVersionId", ids.roleBrainVersion);
  form.set("expectedRootLockVersion", "4");
  form.set("idempotencyKey", ids.idempotency);
  form.set("roleId", ids.role);
  return form;
}

function submitForm(): FormData {
  const form = baseForm();
  form.set("conversationId", ids.conversation);
  form.set("message", "  Tighten\n the title filter.  ");
  return form;
}

function retryForm(): FormData {
  const form = baseForm();
  form.set("terminalJobId", ids.job);
  return form;
}

function rejectForm(): FormData {
  const form = new FormData();
  form.set("idempotencyKey", ids.idempotency);
  form.set("proposalChecksum", checksum);
  form.set("proposalId", ids.proposal);
  form.set("roleId", ids.role);
  return form;
}

function confirmForm(): FormData {
  const form = rejectForm();
  form.set("expectedContentChecksum", checksum);
  form.set("expectedCurrentVersionId", ids.strategyVersion);
  form.set("expectedRootLockVersion", "4");
  form.set("warningAcknowledged", "true");
  return form;
}

function turnSuccess(wasReplayed = false) {
  return Object.freeze({
    ok: true,
    turn: Object.freeze({
      attemptNumber: 1,
      companyId: ids.company,
      conversationId: ids.conversation,
      correlationId: ids.persistedCorrelation,
      jobId: ids.job,
      memberMessageId: ids.memberMessage,
      outboxEventId: ids.outbox,
      roleId: ids.role,
      strategyId: ids.strategy,
      wasReplayed,
    }),
  });
}

describe("Strategy agent Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.loadConfig.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    mocks.loadWorkspace.mockResolvedValue({
      ok: true,
      workspace: writableWorkspace,
    });
    mocks.randomUUID.mockReturnValue(ids.localCorrelation);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: ids.actorAuth,
      id: ids.actorMember,
    });
    mocks.submit.mockResolvedValue(turnSuccess());
    mocks.retry.mockResolvedValue(turnSuccess());
    mocks.confirm.mockResolvedValue({
      ok: true,
      outcome: "confirmed",
      resolution: { proposalStatus: "confirmed" },
    });
    mocks.reject.mockResolvedValue({
      ok: true,
      outcome: "rejected",
      rejection: {},
    });
  });

  it("normalizes and persists a message before waking only its committed outbox", async () => {
    await expect(
      submitStrategyAgentMessageAction(
        idleStrategyAgentActionState,
        submitForm(),
      ),
    ).resolves.toEqual({
      actionKey: ids.idempotency,
      kind: "submitted",
      status: "success",
    });

    expect(mocks.submit).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      conversationId: ids.conversation,
      correlationId: ids.localCorrelation,
      expectedCompanyBrainVersionId: ids.companyBrainVersion,
      expectedContentChecksum: checksum,
      expectedCurrentVersionId: ids.strategyVersion,
      expectedRoleBrainVersionId: ids.roleBrainVersion,
      expectedRootLockVersion: 4,
      idempotencyKey: ids.idempotency,
      message: "Tighten the title filter.",
      roleId: ids.role,
    });
    expect(mocks.submit).toHaveBeenCalledBefore(mocks.close);
    expect(mocks.close).toHaveBeenCalledBefore(mocks.scheduleWake);
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: ids.persistedCorrelation,
      outboxEventId: ids.outbox,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${ids.role}/sourcing`,
    );
  });

  it("wakes the same durable event on an exact submission replay", async () => {
    mocks.submit.mockResolvedValueOnce(turnSuccess(true));
    await submitStrategyAgentMessageAction(
      idleStrategyAgentActionState,
      submitForm(),
    );
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: ids.persistedCorrelation,
      outboxEventId: ids.outbox,
    });
  });

  it("retries only the exact terminal turn and performs the same post-commit wake", async () => {
    await expect(
      retryStrategyAgentTurnAction(idleStrategyAgentActionState, retryForm()),
    ).resolves.toEqual({
      actionKey: ids.idempotency,
      kind: "retried",
      status: "success",
    });
    expect(mocks.retry).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        terminalJobId: ids.job,
        expectedRootLockVersion: 4,
      }),
    );
    expect(mocks.close).toHaveBeenCalledBefore(mocks.scheduleWake);
  });

  it.each([
    ["an unknown field", (form: FormData) => form.set("prompt", "override")],
    ["a duplicate field", (form: FormData) => form.append("roleId", ids.role)],
    ["a padded UUID", (form: FormData) => form.set("roleId", ` ${ids.role}`)],
    ["an invalid message", (form: FormData) => form.set("message", "\u0000")],
  ])(
    "rejects %s after auth and before database access",
    async (_name, mutate) => {
      const form = submitForm();
      mutate(form);
      await expect(
        submitStrategyAgentMessageAction(idleStrategyAgentActionState, form),
      ).resolves.toEqual({
        code: "invalid",
        correlationId: ids.localCorrelation,
        status: "error",
      });
      expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.scheduleWake).not.toHaveBeenCalled();
    },
  );

  it("maps a command conflict without waking or revalidating", async () => {
    mocks.submit.mockResolvedValueOnce({
      error: { code: "strategy_agent_stale", kind: "conflict" },
      ok: false,
    });
    await expect(
      submitStrategyAgentMessageAction(
        idleStrategyAgentActionState,
        submitForm(),
      ),
    ).resolves.toEqual({
      code: "stale",
      correlationId: ids.localCorrelation,
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("closes before redirecting a forbidden command", async () => {
    mocks.submit.mockResolvedValueOnce({
      error: { code: "strategy_agent_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(
      submitStrategyAgentMessageAction(
        idleStrategyAgentActionState,
        submitForm(),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.close).toHaveBeenCalledBefore(mocks.redirect);
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("confirms the exact proposal and acknowledgement without an outbox wake", async () => {
    await expect(
      confirmStrategyChangeProposalAction(
        idleStrategyAgentActionState,
        confirmForm(),
      ),
    ).resolves.toEqual({
      actionKey: ids.idempotency,
      kind: "confirmed",
      status: "success",
    });
    expect(mocks.confirm).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        proposalChecksum: checksum,
        proposalId: ids.proposal,
        warningAcknowledged: true,
      }),
    );
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledOnce();
  });

  it("rejects the exact proposal without passing content or waking an outbox", async () => {
    await expect(
      rejectStrategyChangeProposalAction(
        idleStrategyAgentActionState,
        rejectForm(),
      ),
    ).resolves.toEqual({
      actionKey: ids.idempotency,
      kind: "rejected",
      status: "success",
    });
    expect(mocks.reject).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      correlationId: ids.localCorrelation,
      idempotencyKey: ids.idempotency,
      proposalChecksum: checksum,
      proposalId: ids.proposal,
      roleId: ids.role,
    });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("loads a strict stable-cursor page through the active Member pair", async () => {
    const form = new FormData();
    form.set("beforeMessageId", ids.memberMessage);
    form.set("beforeSequenceNumber", "12");
    form.set("roleId", ids.role);
    const conversation = Object.freeze({ roleId: ids.role });
    const page = Object.freeze({
      messages: Object.freeze([]),
      olderCursor: null,
    });
    mocks.loadConversation.mockResolvedValueOnce({ conversation, ok: true });
    mocks.projectPage.mockReturnValueOnce(page);

    await expect(loadOlderStrategyAgentMessagesAction(form)).resolves.toEqual({
      page,
      proposalActionKeys: {},
      status: "success",
    });
    expect(mocks.loadConversation).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      beforeMessageId: ids.memberMessage,
      beforeSequenceNumber: 12,
      roleId: ids.role,
    });
    expect(mocks.loadWorkspace).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      roleId: ids.role,
    });
    expect(mocks.projectPage).toHaveBeenCalledWith(
      ids.role,
      conversation,
      writableWorkspace,
    );
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("issues proposal action keys with protected workspace-backed history", async () => {
    const form = new FormData();
    form.set("beforeMessageId", ids.memberMessage);
    form.set("beforeSequenceNumber", "12");
    form.set("roleId", ids.role);
    mocks.loadConversation.mockResolvedValueOnce({
      conversation: Object.freeze({ roleId: ids.role }),
      ok: true,
    });
    mocks.projectPage.mockReturnValueOnce(
      Object.freeze({
        messages: Object.freeze([
          Object.freeze({
            proposal: Object.freeze({ id: ids.proposal, status: "pending" }),
          }),
        ]),
        olderCursor: null,
      }),
    );

    await expect(loadOlderStrategyAgentMessagesAction(form)).resolves.toEqual(
      expect.objectContaining({
        proposalActionKeys: {
          [ids.proposal]: {
            confirm: ids.localCorrelation,
            reject: ids.localCorrelation,
          },
        },
        status: "success",
      }),
    );
  });

  it("does not issue proposal action keys for archived history", async () => {
    const form = new FormData();
    form.set("beforeMessageId", ids.memberMessage);
    form.set("beforeSequenceNumber", "12");
    form.set("roleId", ids.role);
    mocks.loadConversation.mockResolvedValueOnce({
      conversation: Object.freeze({ roleId: ids.role }),
      ok: true,
    });
    mocks.loadWorkspace.mockResolvedValueOnce({
      ok: true,
      workspace: Object.freeze({
        company: Object.freeze({ status: "active" }),
        role: Object.freeze({ status: "archived" }),
      }),
    });
    mocks.projectPage.mockReturnValueOnce(
      Object.freeze({
        messages: Object.freeze([
          Object.freeze({
            proposal: Object.freeze({ id: ids.proposal, status: "pending" }),
          }),
        ]),
        olderCursor: null,
      }),
    );

    await expect(loadOlderStrategyAgentMessagesAction(form)).resolves.toEqual(
      expect.objectContaining({
        proposalActionKeys: {},
        status: "success",
      }),
    );
  });
});
