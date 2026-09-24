// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  annotateReplyLabelEvent: vi.fn(),
  classifierEnabled: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  inboxEnabled: vi.fn(),
  loadTriageBadgeData: vi.fn(),
  loadTriageInboxData: vi.fn(),
  loadTriageThreadData: vi.fn(),
  logError: vi.fn(),
  openTriageThread: vi.fn(),
  refresh: vi.fn(),
  relabelTriageThread: vi.fn(),
  requestReplyClassification: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleWake: vi.fn(),
  tagTriageThread: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({
  refresh: mocks.refresh,
  revalidatePath: mocks.revalidatePath,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({
  webLogger: { error: mocks.logError, warn: vi.fn() },
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleWake,
}));
vi.mock("./triage-runtime-availability.server", () => ({
  triageClassifierEnabled: mocks.classifierEnabled,
  triageInboxEnabled: mocks.inboxEnabled,
}));
vi.mock("./inbox-data", () => ({
  loadTriageInboxData: mocks.loadTriageInboxData,
}));
vi.mock("./badge-data", () => ({
  loadTriageBadgeData: mocks.loadTriageBadgeData,
}));
vi.mock("./thread-data", () => ({
  loadTriageThreadData: mocks.loadTriageThreadData,
}));

import type { TriageServerActions } from "./components/triage-page-props";
import * as actions from "./triage-actions";

const {
  annotateReplyLabelEventAction,
  classifyAgainAction,
  loadMoreTriageInboxAction,
  loadTriageBadgeCountAction,
  openTriageThreadAction,
  refreshTriageThreadAction,
  relabelTriageThreadAction,
  tagTriageThreadAction,
} = actions;

// Compile-time proof that the module keeps the signatures the pane calls.
const exported: TriageServerActions = {
  annotateReplyLabelEventAction,
  classifyAgainAction,
  loadMoreTriageInboxAction,
  loadTriageBadgeCountAction,
  openTriageThreadAction,
  refreshTriageThreadAction,
  relabelTriageThreadAction,
  tagTriageThreadAction,
};

const member = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const actor = Object.freeze({
  actorAuthUserId: member.authUserId,
  actorMemberId: member.id,
});
const conversationId = "33333333-3333-4333-8333-333333333333";
const idempotencyKey = "44444444-4444-4444-8444-444444444444";
const labelEventId = "55555555-5555-4555-8555-555555555555";
const messageId = "66666666-6666-4666-8666-666666666666";
const outboxEventId = "77777777-7777-4777-8777-777777777777";
const uuid = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

const relabelInput = Object.freeze({
  conversationId,
  expectedLockVersion: 4,
  idempotencyKey,
  label: "not_interested",
});
const tagInput = Object.freeze({
  alternateAddress: " jordan@example.test ",
  conversationId,
  detail: "  ",
  expectedLockVersion: 4,
  idempotencyKey,
  type: "alternate_email",
});
const cursor = Object.freeze({
  companyId: null,
  conversationId,
  groupLastActivityAt: "2026-09-04 11:02:00.123456+00",
  lastInboundAt: "2026-09-04 11:02:00.123456+00",
  roleId: null,
  unread: false,
});
const loadMoreInput = Object.freeze({
  companyId: null,
  cursor,
  includeClosed: false,
  roleId: null,
  scope: "my_roles",
  search: " Jordan ",
  tab: "interested",
});

function expectRefreshed(): void {
  expect(mocks.revalidatePath).toHaveBeenCalledWith("/triage");
  expect(mocks.refresh).toHaveBeenCalledOnce();
}

function expectNotRefreshed(): void {
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inboxEnabled.mockReturnValue(true);
  mocks.classifierEnabled.mockReturnValue(true);
  mocks.requireActiveMember.mockResolvedValue(member);
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue(mocks);
});

describe("the Triage gate", () => {
  it("keeps every action's signature", () => {
    expect(Object.keys(exported)).toHaveLength(8);
  });

  it("refuses every action before any database call while the tab is off", async () => {
    mocks.inboxEnabled.mockReturnValue(false);
    const refused = { code: "not_enabled", status: "error" };
    expect(await openTriageThreadAction(conversationId)).toEqual(refused);
    expect(await relabelTriageThreadAction(relabelInput)).toEqual(refused);
    expect(
      await annotateReplyLabelEventAction({ labelEventId, note: "Why" }),
    ).toEqual(refused);
    expect(await tagTriageThreadAction(tagInput)).toEqual(refused);
    expect(await classifyAgainAction({ messageId })).toEqual(refused);
    expect(await loadMoreTriageInboxAction(loadMoreInput)).toEqual({
      status: "not_enabled",
    });
    expect(await refreshTriageThreadAction(conversationId)).toEqual({
      status: "not_enabled",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.loadTriageInboxData).not.toHaveBeenCalled();
    expect(mocks.loadTriageThreadData).not.toHaveBeenCalled();
    expectNotRefreshed();
  });

  it("leaves the Member guard's redirect uncaught", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    await expect(relabelTriageThreadAction(relabelInput)).rejects.toBe(
      redirect,
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("openTriageThreadAction", () => {
  it("opens with the server's actor and refreshes the dot and badge", async () => {
    mocks.openTriageThread.mockResolvedValue({
      outcome: "opened",
      triageState: "open",
    });
    expect(await openTriageThreadAction(conversationId)).toEqual({
      status: "opened",
    });
    expect(mocks.openTriageThread).toHaveBeenCalledWith({
      actor,
      conversationId,
      correlationId: uuid,
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expectRefreshed();
  });

  it("says nothing more for a thread already open", async () => {
    mocks.openTriageThread.mockResolvedValue({
      outcome: "already_open",
      triageState: "open",
    });
    expect(await openTriageThreadAction(conversationId)).toEqual({
      status: "already_open",
    });
    expectNotRefreshed();
  });

  it.each([
    ["not_found", "not_found"],
    ["actor_forbidden", "unavailable"],
  ])("maps %s to %s", async (outcome, code) => {
    mocks.openTriageThread.mockResolvedValue({ outcome });
    expect(await openTriageThreadAction(conversationId)).toEqual({
      code,
      status: "error",
    });
    expectNotRefreshed();
  });

  it("refuses a malformed id without opening a database", async () => {
    expect(await openTriageThreadAction("not-a-thread")).toEqual({
      code: "not_found",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("logs a thrown error with a correlation id and closes the handle", async () => {
    mocks.openTriageThread.mockRejectedValue(new Error("connection reset"));
    expect(await openTriageThreadAction(conversationId)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "open" },
      "triage_command_failed",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});

describe("relabelTriageThreadAction", () => {
  it("relabels and hands back the event the note attaches to", async () => {
    mocks.relabelTriageThread.mockResolvedValue({
      labelEventId,
      outcome: "relabelled",
      triageLockVersion: 5,
      wasReplayed: false,
    });
    expect(await relabelTriageThreadAction(relabelInput)).toEqual({
      label: "not_interested",
      labelEventId,
      status: "relabelled",
      triageLockVersion: 5,
    });
    expect(mocks.relabelTriageThread).toHaveBeenCalledWith({
      actor,
      correlationId: uuid,
      ...relabelInput,
    });
    expectRefreshed();
  });

  it("names the last actor on a conflict and writes no refresh", async () => {
    mocks.relabelTriageThread.mockResolvedValue({
      lastActorDisplayName: "Priya Shah",
      outcome: "triage_conflict",
      triageLockVersion: 6,
    });
    expect(await relabelTriageThreadAction(relabelInput)).toEqual({
      lastActorDisplayName: "Priya Shah",
      status: "conflict",
      triageLockVersion: 6,
    });
    expectNotRefreshed();
  });

  it("keeps a nameless conflict nameless", async () => {
    mocks.relabelTriageThread.mockResolvedValue({
      lastActorDisplayName: null,
      outcome: "triage_conflict",
      triageLockVersion: 6,
    });
    expect(await relabelTriageThreadAction(relabelInput)).toMatchObject({
      lastActorDisplayName: null,
      status: "conflict",
    });
  });

  it.each([
    ["label_unchanged", { status: "unchanged" }, false],
    ["awaiting_content", { status: "stale" }, true],
    ["thread_unmatched", { status: "stale" }, true],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "error" },
      false,
    ],
    ["invalid_request", { code: "invalid", status: "error" }, false],
    ["not_found", { code: "not_found", status: "error" }, true],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s", async (outcome, state, refreshes) => {
    mocks.relabelTriageThread.mockResolvedValue({ outcome });
    expect(await relabelTriageThreadAction(relabelInput)).toEqual(state);
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it.each([
    ["an extra key", { ...relabelInput, actorMemberId: member.id }],
    ["an unknown label", { ...relabelInput, label: "maybe" }],
    ["a negative version", { ...relabelInput, expectedLockVersion: -1 }],
    ["a fractional version", { ...relabelInput, expectedLockVersion: 1.5 }],
    ["a malformed key", { ...relabelInput, idempotencyKey: "retry" }],
    ["no object", "not_interested"],
  ])("refuses %s before opening a database", async (_name, input) => {
    expect(await relabelTriageThreadAction(input)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("annotateReplyLabelEventAction", () => {
  it("trims the note and refreshes nothing", async () => {
    mocks.annotateReplyLabelEvent.mockResolvedValue({
      noteId: messageId,
      outcome: "annotated",
      wasReplayed: false,
    });
    expect(
      await annotateReplyLabelEventAction({
        labelEventId,
        note: "  Asked about remote work  ",
      }),
    ).toEqual({ status: "annotated" });
    expect(mocks.annotateReplyLabelEvent).toHaveBeenCalledWith({
      actor,
      correlationId: uuid,
      labelEventId,
      note: "Asked about remote work",
    });
    expectNotRefreshed();
  });

  it.each([
    ["already_annotated", "already_annotated"],
    ["not_your_correction", "not_your_correction"],
    ["invalid_request", "invalid"],
    ["not_found", "unavailable"],
    ["actor_forbidden", "unavailable"],
  ])("maps %s to %s", async (outcome, code) => {
    mocks.annotateReplyLabelEvent.mockResolvedValue({ outcome });
    expect(
      await annotateReplyLabelEventAction({ labelEventId, note: "Why" }),
    ).toEqual({ code, status: "error" });
  });

  it.each([
    ["a blank note", "   "],
    ["a note past 500 characters", "x".repeat(501)],
  ])("refuses %s", async (_name, note) => {
    expect(await annotateReplyLabelEventAction({ labelEventId, note })).toEqual(
      { code: "invalid", status: "error" },
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("tagTriageThreadAction", () => {
  it("tags with a trimmed address and a blank detail as none", async () => {
    mocks.tagTriageThread.mockResolvedValue({
      edgeCaseId: messageId,
      outcome: "tagged",
      triageLockVersion: 5,
      wasReplayed: false,
    });
    expect(await tagTriageThreadAction(tagInput)).toEqual({
      status: "tagged",
      triageLockVersion: 5,
    });
    expect(mocks.tagTriageThread).toHaveBeenCalledWith({
      actor,
      alternateAddress: "jordan@example.test",
      conversationId,
      correlationId: uuid,
      detail: null,
      expectedLockVersion: 4,
      idempotencyKey,
      type: "alternate_email",
    });
    expectRefreshed();
  });

  it("names the last actor on a conflict", async () => {
    mocks.tagTriageThread.mockResolvedValue({
      lastActorDisplayName: "Priya Shah",
      outcome: "triage_conflict",
      triageLockVersion: 7,
    });
    expect(await tagTriageThreadAction(tagInput)).toEqual({
      lastActorDisplayName: "Priya Shah",
      status: "conflict",
      triageLockVersion: 7,
    });
    expectNotRefreshed();
  });

  it.each([
    ["thread_unmatched", { status: "stale" }, true],
    ["invalid_tag", { code: "invalid_tag", status: "error" }, false],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "error" },
      false,
    ],
    ["invalid_request", { code: "invalid", status: "error" }, false],
    ["not_found", { code: "not_found", status: "error" }, true],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s", async (outcome, state, refreshes) => {
    mocks.tagTriageThread.mockResolvedValue({ outcome });
    expect(await tagTriageThreadAction(tagInput)).toEqual(state);
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it.each([
    ["an unknown tag", { ...tagInput, type: "spam" }],
    ["a long detail", { ...tagInput, detail: "x".repeat(501) }],
    ["a long address", { ...tagInput, alternateAddress: "x".repeat(321) }],
    ["a missing address field", { ...tagInput, alternateAddress: undefined }],
  ])("refuses %s before opening a database", async (_name, input) => {
    expect(await tagTriageThreadAction(input)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("classifyAgainAction", () => {
  it("passes the web-read classifier gate and wakes the outbox after commit", async () => {
    mocks.classifierEnabled.mockReturnValue(false);
    mocks.requestReplyClassification.mockResolvedValue({
      aiRunId: labelEventId,
      attemptNumber: 2,
      jobId: idempotencyKey,
      outboxEventId,
      outcome: "requested",
    });
    expect(await classifyAgainAction({ messageId })).toEqual({
      status: "requested",
    });
    const [command] = mocks.requestReplyClassification.mock.calls[0] as [
      { correlationId: string },
    ];
    expect(command).toEqual({
      actor,
      classifierEnabled: false,
      correlationId: uuid,
      messageId,
      triggerKind: "retry",
    });
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: command.correlationId,
      outboxEventId,
    });
    expectRefreshed();
  });

  it.each([
    "already_labelled",
    "classification_in_progress",
    "content_unavailable",
    "label_set_by_member",
    "not_enabled",
    "prompt_unavailable",
    "publication_failed",
    "reply_unmatched",
  ])("refreshes %s as stale without waking anything", async (outcome) => {
    mocks.requestReplyClassification.mockResolvedValue({ outcome });
    expect(await classifyAgainAction({ messageId })).toEqual({
      status: "stale",
    });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expectRefreshed();
  });

  it.each([
    ["retry_limit_reached", "retry_limit_reached"],
    ["not_found", "not_found"],
    ["actor_forbidden", "unavailable"],
  ])("maps %s to %s", async (outcome, code) => {
    mocks.requestReplyClassification.mockResolvedValue({ outcome });
    expect(await classifyAgainAction({ messageId })).toEqual({
      code,
      status: "error",
    });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expectNotRefreshed();
  });

  it("takes the message alone, refusing a conversation id beside it", async () => {
    expect(await classifyAgainAction({ conversationId, messageId })).toEqual({
      code: "not_found",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a malformed message id before opening a database", async () => {
    expect(await classifyAgainAction({ messageId: "latest" })).toEqual({
      code: "not_found",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("the client-driven reads", () => {
  it("loads the next page with a validated cursor and trimmed search", async () => {
    const page = { status: "not_found" };
    mocks.loadTriageInboxData.mockResolvedValue(page);
    expect(await loadMoreTriageInboxAction(loadMoreInput)).toBe(page);
    expect(mocks.loadTriageInboxData).toHaveBeenCalledWith({
      companyId: null,
      cursor,
      includeClosed: false,
      roleId: null,
      scope: "my_roles",
      search: "Jordan",
      tab: "interested",
    });
  });

  it.each([
    ["a drifted cursor", { ...loadMoreInput, cursor: { conversationId } }],
    ["an unknown tab", { ...loadMoreInput, tab: "archive" }],
    ["a long search", { ...loadMoreInput, search: "x".repeat(201) }],
    ["an extra key", { ...loadMoreInput, limit: 500 }],
  ])("answers not_found for %s without a read", async (_name, input) => {
    expect(await loadMoreTriageInboxAction(input)).toEqual({
      status: "not_found",
    });
    expect(mocks.loadTriageInboxData).not.toHaveBeenCalled();
  });

  it("polls the open thread through the thread loader", async () => {
    const thread = { correlationId: outboxEventId, status: "unavailable" };
    mocks.loadTriageThreadData.mockResolvedValue(thread);
    expect(await refreshTriageThreadAction(conversationId)).toBe(thread);
    expect(mocks.loadTriageThreadData).toHaveBeenCalledWith(conversationId);
    expect(await refreshTriageThreadAction("../other")).toEqual({
      status: "not_found",
    });
    expect(mocks.loadTriageThreadData).toHaveBeenCalledOnce();
  });
});

describe("ids", () => {
  it("accepts any id the address and cursor accept, not only RFC variants", async () => {
    const legacy = "c0000000-0000-0000-0000-00000000000A";
    const thread = { status: "not_found" };
    mocks.loadTriageThreadData.mockResolvedValue(thread);
    expect(await refreshTriageThreadAction(legacy)).toBe(thread);
    expect(mocks.loadTriageThreadData).toHaveBeenCalledWith(legacy);
  });
});

describe("loadTriageBadgeCountAction", () => {
  it("reads nothing while the tab is off", async () => {
    mocks.inboxEnabled.mockReturnValue(false);
    expect(await loadTriageBadgeCountAction()).toBeNull();
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.loadTriageBadgeData).not.toHaveBeenCalled();
  });

  it.each([
    ["a count", { status: "ready", view: { count: 3 } }, 3],
    ["zero", { status: "ready", view: { count: 0 } }, null],
    [
      "a failed read",
      { correlationId: outboxEventId, status: "unavailable" },
      null,
    ],
  ])("answers %s for the badge", async (_name, data, expected) => {
    mocks.loadTriageBadgeData.mockResolvedValue(data);
    expect(await loadTriageBadgeCountAction()).toBe(expected);
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
  });
});
