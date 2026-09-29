// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  discardMessageDraft: vi.fn(),
  inboxEnabled: vi.fn(),
  loadMessageDraftState: vi.fn(),
  logError: vi.fn(),
  refresh: vi.fn(),
  replySendEnabled: vi.fn(),
  requestMessageDraft: vi.fn(),
  requestTriageReplySend: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleWake: vi.fn(),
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
  triageClassifierEnabled: () => false,
  triageInboxEnabled: mocks.inboxEnabled,
  triageReplySendEnabled: mocks.replySendEnabled,
}));

import {
  discardReplyDraftAction,
  loadReplyDraftStateAction,
  requestReplyDraftAction,
  sendTriageReplyAction,
} from "./triage-reply-actions";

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
const draftId = "55555555-5555-4555-8555-555555555555";
const outboxEventId = "66666666-6666-4666-8666-666666666666";
const sendId = "77777777-7777-4777-8777-777777777777";
const replyId = "99999999-9999-4999-8999-99999999999a";
const uuid = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

const firstDraftInput = Object.freeze({
  complaint: null,
  conversationId,
  idempotencyKey,
  previousDraftId: null,
});
const regenerateInput = Object.freeze({
  complaint: {
    chips: ["wrong_tone", "too_long"],
    text: "  Sounds like a bot.  ",
    wanted: "  Shorter and warmer.  ",
  },
  conversationId,
  idempotencyKey,
  previousDraftId: draftId,
});
const sendInput = Object.freeze({
  bodyText: "  Tuesday at ten works. Talk then.\r\n  ",
  conversationId,
  draftId,
  expectedLockVersion: 4,
  idempotencyKey,
});

function expectRefreshed(): void {
  expect(mocks.revalidatePath).toHaveBeenCalledWith("/triage");
  expect(mocks.refresh).toHaveBeenCalledOnce();
}

function expectNotRefreshed(): void {
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
}

function draftState(
  draft: Readonly<{ status: string; text: string }> | null,
  job: Readonly<{ errorCode: string | null; status: string }> | null,
) {
  return {
    draft:
      draft === null
        ? null
        : {
            draftId,
            regeneratedFromDraftId: null,
            sourceReplyMessageId: replyId,
            sources: [{ label: "thread", type: "message" }],
            unverifiedProperNouns: [],
            ...draft,
          },
    generatedAt: "2026-09-17T10:00:00.000Z",
    included: {
      clientReviewEnabled: true,
      linkedinUrl: null,
      profileSnapshotAvailable: false,
      transcriptMessageCount: 2,
    },
    job:
      job === null
        ? null
        : {
            attemptNumber: 1,
            createdAt: "2026-09-17T09:59:00.000Z",
            jobId: "88888888-8888-4888-8888-888888888888",
            sourceReplyMessageId: replyId,
            triggerKind: "first_draft",
            ...job,
          },
    outcome: "loaded",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inboxEnabled.mockReturnValue(true);
  mocks.replySendEnabled.mockReturnValue(true);
  mocks.requireActiveMember.mockResolvedValue(member);
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue(mocks);
});

describe("the Reply gates and guard", () => {
  it("refuses all three before the guard or any database call while the tab is off", async () => {
    mocks.inboxEnabled.mockReturnValue(false);
    const refused = { code: "not_enabled", status: "error" };
    expect(await loadReplyDraftStateAction(conversationId)).toEqual(refused);
    expect(await requestReplyDraftAction(firstDraftInput)).toEqual(refused);
    expect(await sendTriageReplyAction(sendInput)).toEqual(refused);
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("drafts nothing and sends nothing while reply sending is off", async () => {
    mocks.replySendEnabled.mockReturnValue(false);
    const refused = { code: "not_enabled", status: "error" };
    expect(await loadReplyDraftStateAction(conversationId)).toEqual(refused);
    expect(await requestReplyDraftAction(firstDraftInput)).toEqual(refused);
    expect(await sendTriageReplyAction(sendInput)).toEqual({
      reason: "reply_send_disabled",
      status: "blocked",
    });
    // The send still checks the Member before saying why it is off.
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("leaves the Member guard's redirect uncaught", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    await expect(loadReplyDraftStateAction(conversationId)).rejects.toBe(
      redirect,
    );
    await expect(requestReplyDraftAction(firstDraftInput)).rejects.toBe(
      redirect,
    );
    await expect(sendTriageReplyAction(sendInput)).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("loadReplyDraftStateAction", () => {
  it("reads the reply draft for the server's actor", async () => {
    mocks.loadMessageDraftState.mockResolvedValue(
      draftState(
        { status: "suggested", text: "Tuesday works." },
        { errorCode: null, status: "succeeded" },
      ),
    );
    expect(await loadReplyDraftStateAction(conversationId)).toEqual({
      draft: {
        draft: {
          draftId,
          sourceReplyMessageId: replyId,
          text: "Tuesday works.",
        },
        jobSourceReplyMessageId: replyId,
        kind: "idle",
      },
      status: "loaded",
    });
    expect(mocks.loadMessageDraftState).toHaveBeenCalledWith({
      actor,
      conversationId,
      draftKind: "candidate_reply",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expectNotRefreshed();
  });

  it.each([
    [
      "a sent draft as none",
      draftState(
        { status: "sent", text: "Sent already." },
        { errorCode: null, status: "succeeded" },
      ),
      { draft: null, jobSourceReplyMessageId: replyId, kind: "idle" },
    ],
    [
      "a live job as drafting",
      draftState(null, { errorCode: null, status: "processing" }),
      { draft: null, jobSourceReplyMessageId: replyId, kind: "drafting" },
    ],
    [
      "a grounding refusal",
      draftState(null, {
        errorCode: "draft_grounding_refused",
        status: "failed",
      }),
      {
        draft: null,
        jobSourceReplyMessageId: replyId,
        kind: "failed",
        reason: "grounding_refused",
      },
    ],
    [
      "exhausted retries",
      draftState(null, {
        errorCode: "workflow_retries_exhausted",
        status: "dead_lettered",
      }),
      {
        draft: null,
        jobSourceReplyMessageId: replyId,
        kind: "failed",
        reason: "retries_exhausted",
      },
    ],
    [
      "a cancelled job",
      draftState(null, { errorCode: null, status: "cancelled" }),
      {
        draft: null,
        jobSourceReplyMessageId: replyId,
        kind: "failed",
        reason: "could_not_finish",
      },
    ],
  ])("maps %s", async (_, state, draft) => {
    mocks.loadMessageDraftState.mockResolvedValue(state);
    expect(await loadReplyDraftStateAction(conversationId)).toEqual({
      draft,
      status: "loaded",
    });
  });

  it.each([
    ["thread_unmatched", { status: "stale" }],
    ["not_found", { code: "not_found", status: "error" }],
    ["actor_forbidden", { code: "unavailable", status: "error" }],
    ["invalid_request", { code: "unavailable", status: "error" }],
  ])("maps %s without a refresh", async (outcome, state) => {
    mocks.loadMessageDraftState.mockResolvedValue({ outcome });
    expect(await loadReplyDraftStateAction(conversationId)).toEqual(state);
    expectNotRefreshed();
  });

  it("refuses a malformed id without a database call", async () => {
    expect(await loadReplyDraftStateAction("thread")).toEqual({
      code: "not_found",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("requestReplyDraftAction", () => {
  const created = Object.freeze({
    aiRunId: "99999999-9999-4999-8999-999999999999",
    feedbackEventId: null,
    jobId: "88888888-8888-4888-8888-888888888888",
    outboxEventId,
    outcome: "created",
  });

  it("asks for a first reply draft and wakes the outbox after commit", async () => {
    mocks.requestMessageDraft.mockResolvedValue(created);
    expect(await requestReplyDraftAction(firstDraftInput)).toEqual({
      status: "drafting",
    });
    expect(mocks.requestMessageDraft).toHaveBeenCalledWith({
      actor,
      complaint: null,
      conversationId,
      correlationId: uuid,
      draftKind: "candidate_reply",
      idempotencyKey,
      previousDraftId: null,
    });
    const correlationId =
      mocks.requestMessageDraft.mock.calls[0]?.[0].correlationId;
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId,
      outboxEventId,
    });
  });

  it("records a regeneration's complaint as draft_regenerate feedback", async () => {
    mocks.requestMessageDraft.mockResolvedValue(created);
    await requestReplyDraftAction(regenerateInput);
    expect(mocks.requestMessageDraft).toHaveBeenCalledWith({
      actor,
      complaint: {
        structuredFeedback: {
          complaints: ["wrong_tone", "too_long"],
          draftKind: "candidate_reply",
          wantedInstead: "Shorter and warmer.",
        },
        text: "Sounds like a bot.",
      },
      conversationId,
      correlationId: uuid,
      draftKind: "candidate_reply",
      idempotencyKey,
      previousDraftId: draftId,
    });
  });

  it.each([
    [
      "a note complaint",
      { ...regenerateInput.complaint, chips: ["too_generic"] },
      "invalid",
    ],
    [
      "what they want instead alone",
      { ...regenerateInput.complaint, chips: [], text: "" },
      "reason_required",
    ],
    [
      "overlong text",
      { ...regenerateInput.complaint, text: "x".repeat(2_001) },
      "text_too_long",
    ],
  ])("pre-validates %s", async (_, complaint, code) => {
    expect(
      await requestReplyDraftAction({ ...regenerateInput, complaint }),
    ).toEqual({ code, status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["replayed", { status: "drafting" }, false],
    ["draft_in_progress", { status: "drafting" }, false],
    [
      "content_unavailable",
      { reason: "could_not_finish", status: "failed" },
      false,
    ],
    [
      "prompt_unavailable",
      { reason: "not_configured", status: "failed" },
      false,
    ],
    [
      "no_profile_snapshot",
      { reason: "could_not_finish", status: "failed" },
      false,
    ],
    ["thread_closed", { status: "stale" }, true],
    ["thread_unmatched", { status: "stale" }, true],
    ["not_found", { code: "not_found", status: "error" }, true],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "error" },
      false,
    ],
    ["invalid_request", { code: "invalid", status: "error" }, false],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s and wakes nothing", async (outcome, state, refreshes) => {
    mocks.requestMessageDraft.mockResolvedValue(
      outcome === "replayed" ? { ...created, outcome } : { outcome },
    );
    expect(await requestReplyDraftAction(firstDraftInput)).toEqual(state);
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });
});

describe("discardReplyDraftAction", () => {
  const input = Object.freeze({ draftId, idempotencyKey });

  it.each([
    ["discarded", { status: "discarded" }],
    ["already_discarded", { status: "discarded" }],
    ["triage_conflict", { code: "conflict", status: "error" }],
    ["not_found", { code: "not_found", status: "error" }],
    ["actor_forbidden", { code: "unavailable", status: "error" }],
  ])("maps %s", async (outcome, state) => {
    mocks.discardMessageDraft.mockResolvedValue({ outcome });
    expect(await discardReplyDraftAction(input)).toEqual(state);
    expect(mocks.discardMessageDraft).toHaveBeenCalledWith({
      actor,
      correlationId: uuid,
      draftId,
      idempotencyKey,
    });
    expectNotRefreshed();
  });

  it("is gated and validated before any database call", async () => {
    expect(
      await discardReplyDraftAction({ ...input, draftId: "draft" }),
    ).toEqual({ code: "invalid", status: "error" });
    mocks.replySendEnabled.mockReturnValue(false);
    expect(await discardReplyDraftAction(input)).toEqual({
      code: "not_enabled",
      status: "error",
    });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("sendTriageReplyAction", () => {
  it("queues the sanitised text with the gate it read, wakes the outbox and refreshes", async () => {
    mocks.requestTriageReplySend.mockResolvedValue({
      outboxEventId,
      outcome: "queued",
      sendId,
    });
    expect(await sendTriageReplyAction(sendInput)).toEqual({
      status: "queued",
    });
    expect(mocks.requestTriageReplySend).toHaveBeenCalledWith({
      actor,
      bodyText: "Tuesday at ten works. Talk then.",
      conversationId,
      correlationId: uuid,
      draftId,
      expectedLockVersion: 4,
      idempotencyKey,
      intro: false,
      replySendEnabled: true,
    });
    // The command's own gate parameter carries the value this action read, not
    // a literal: the database's `reply_send_disabled` outcome keeps a producer.
    expect(mocks.replySendEnabled).toHaveBeenCalledOnce();
    const correlationId =
      mocks.requestTriageReplySend.mock.calls[0]?.[0].correlationId;
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId,
      outboxEventId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expectRefreshed();
  });

  it("passes an explicit introduction intent to the protected request", async () => {
    mocks.requestTriageReplySend.mockResolvedValue({
      outboxEventId,
      outcome: "queued",
      sendId,
    });
    expect(await sendTriageReplyAction({ ...sendInput, intro: true })).toEqual({
      status: "queued",
    });
    expect(mocks.requestTriageReplySend).toHaveBeenCalledWith(
      expect.objectContaining({ intro: true }),
    );
  });

  it.each([
    ["an empty body", "   ", "body_empty"],
    ["markup", "<p>Tuesday</p>", "body_markup"],
    ["an entity", "Tuesday &amp; Wednesday", "body_markup"],
    ["a variable", "Hi {first_name}", "body_variable"],
    ["an overlong body", "x".repeat(4_001), "body_too_long"],
  ])("refuses %s through the domain sanitiser", async (_, bodyText, code) => {
    expect(await sendTriageReplyAction({ ...sendInput, bodyText })).toEqual({
      code,
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["a malformed draft id", { ...sendInput, draftId: "draft" }],
    ["a negative version", { ...sendInput, expectedLockVersion: -1 }],
    ["an extra field", { ...sendInput, sendingInboxId: sendId }],
    ["a missing body", { ...sendInput, bodyText: undefined }],
  ])("refuses %s without a database call", async (_, input) => {
    expect(await sendTriageReplyAction(input)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["replayed", { status: "queued" }, true],
    ["lock_conflict", { status: "changed" }, true],
    [
      "mailbox_unusable",
      { reason: "mailbox_unusable", status: "blocked" },
      true,
    ],
    [
      "provider_disconnected",
      { reason: "provider_disconnected", status: "blocked" },
      true,
    ],
    [
      "reply_send_disabled",
      { reason: "reply_send_disabled", status: "blocked" },
      true,
    ],
    [
      "person_suppressed",
      { reason: "person_suppressed", status: "blocked" },
      true,
    ],
    ["send_in_flight", { reason: "send_in_flight", status: "blocked" }, true],
    [
      "recipient_unverified",
      { reason: "recipient_unverified", status: "blocked" },
      true,
    ],
    [
      "no_inbound_to_answer",
      { reason: "no_inbound_to_answer", status: "blocked" },
      true,
    ],
    ["thread_closed", { status: "stale" }, true],
    ["thread_unmatched", { status: "stale" }, true],
    ["not_found", { code: "not_found", status: "error" }, true],
    ["invalid_body", { code: "invalid", status: "error" }, false],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "error" },
      false,
    ],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s and wakes nothing", async (outcome, state, refreshes) => {
    mocks.requestTriageReplySend.mockResolvedValue(
      outcome === "replayed" ? { outboxEventId, outcome, sendId } : { outcome },
    );
    expect(await sendTriageReplyAction(sendInput)).toEqual(state);
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it("logs a thrown send without the text", async () => {
    mocks.requestTriageReplySend.mockRejectedValue(new Error("reset"));
    expect(await sendTriageReplyAction(sendInput)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "send_reply" },
      "triage_command_failed",
    );
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain("Tuesday");
    expectNotRefreshed();
  });
});
