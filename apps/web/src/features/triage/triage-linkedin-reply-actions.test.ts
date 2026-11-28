// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  inboxEnabled: vi.fn(),
  logError: vi.fn(),
  manualReplyEnabled: vi.fn(),
  refresh: vi.fn(),
  requestLinkedInTriageReply: vi.fn(),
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
  linkedInManualReplyEnabled: mocks.manualReplyEnabled,
  triageInboxEnabled: mocks.inboxEnabled,
}));

import { sendLinkedInTriageReplyAction } from "./triage-linkedin-reply-actions";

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
const latestMessageId = "55555555-5555-4555-8555-555555555555";
const outboxEventId = "66666666-6666-4666-8666-666666666666";
const sendId = "77777777-7777-4777-8777-777777777777";
const uuid = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

const input = Object.freeze({
  bodyText: "  Thanks, Tuesday works.\r\n  ",
  conversationId,
  expectedLatestMessageId: latestMessageId,
  expectedLockVersion: 4,
  idempotencyKey,
});

function expectRefreshed(): void {
  expect(mocks.revalidatePath).toHaveBeenCalledWith("/triage");
  expect(mocks.refresh).toHaveBeenCalledOnce();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inboxEnabled.mockReturnValue(true);
  mocks.manualReplyEnabled.mockReturnValue(true);
  mocks.requireActiveMember.mockResolvedValue(member);
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({
    close: mocks.close,
    requestLinkedInTriageReply: mocks.requestLinkedInTriageReply,
  });
});

describe("sendLinkedInTriageReplyAction", () => {
  it("refuses with not_enabled before the Member guard while Triage is off", async () => {
    mocks.inboxEnabled.mockReturnValue(false);

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual({
      code: "not_enabled",
      status: "error",
    });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("says the gate's line and opens no database while manual reply is off", async () => {
    mocks.manualReplyEnabled.mockReturnValue(false);

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual({
      reason: "reply_disabled",
      status: "blocked",
    });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("lets the Member guard's redirect escape", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);

    await expect(sendLinkedInTriageReplyAction(input)).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra field", { ...input, senderAccountId: "1" }],
    ["a subject", { ...input, subject: "Re: role" }],
    ["a non-UUID conversation", { ...input, conversationId: "x" }],
    ["a negative version", { ...input, expectedLockVersion: -1 }],
    ["a fractional version", { ...input, expectedLockVersion: 1.5 }],
    [
      "a missing latest message",
      { ...input, expectedLatestMessageId: undefined },
    ],
    ["an oversized body", { ...input, bodyText: "x".repeat(16_001) }],
    ["not an object", "hello"],
  ])("refuses %s as invalid without a database", async (_, value) => {
    await expect(sendLinkedInTriageReplyAction(value)).resolves.toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["  \r\n  ", "body_empty"],
    ["x".repeat(4_001), "body_too_long"],
    ["Hi\tthere", "body_control"],
  ])("refuses the body %#: %s before the database", async (bodyText, code) => {
    await expect(
      sendLinkedInTriageReplyAction({ ...input, bodyText }),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("accepts exactly 4,000 characters after trimming", async () => {
    mocks.requestLinkedInTriageReply.mockResolvedValue({
      lockVersion: 5,
      outboxEventId,
      outcome: "queued",
      replayed: false,
      sendId,
    });

    await expect(
      sendLinkedInTriageReplyAction({
        ...input,
        bodyText: ` ${"x".repeat(4_000)} \n`,
      }),
    ).resolves.toEqual({ status: "queued" });
  });

  it("queues with the actor from the session, wakes the outbox after commit and never claims a send", async () => {
    mocks.requestLinkedInTriageReply.mockResolvedValue({
      lockVersion: 5,
      outboxEventId,
      outcome: "queued",
      replayed: false,
      sendId,
    });

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual({
      status: "queued",
    });
    expect(mocks.requestLinkedInTriageReply).toHaveBeenCalledWith({
      actor,
      bodyText: input.bodyText,
      conversationId,
      correlationId: uuid,
      expectedLatestMessageId: latestMessageId,
      expectedLockVersion: 4,
      idempotencyKey,
      replyEnabled: true,
    });
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: uuid,
      outboxEventId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expectRefreshed();
  });

  it("answers a replay as queued without waking the outbox again", async () => {
    mocks.requestLinkedInTriageReply.mockResolvedValue({
      lockVersion: 5,
      outboxEventId,
      outcome: "queued",
      replayed: true,
      sendId,
    });

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual({
      status: "queued",
    });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("passes a null latest message through", async () => {
    mocks.requestLinkedInTriageReply.mockResolvedValue({
      outcome: "not_found",
    });

    await sendLinkedInTriageReplyAction({
      ...input,
      expectedLatestMessageId: null,
    });
    expect(mocks.requestLinkedInTriageReply).toHaveBeenCalledWith(
      expect.objectContaining({ expectedLatestMessageId: null }),
    );
  });

  it.each<readonly [Record<string, unknown>, Record<string, unknown>]>([
    [{ lockVersion: 6, outcome: "lock_conflict" }, { status: "changed" }],
    [
      { latestMessageId: sendId, outcome: "thread_changed" },
      { status: "changed" },
    ],
    [
      { outcome: "reply_disabled" },
      { reason: "reply_disabled", status: "blocked" },
    ],
    [
      { outcome: "send_in_flight", sendId },
      { reason: "send_in_flight", status: "blocked" },
    ],
    ...(
      [
        "thread_binding_unproven",
        "history_unavailable",
        "original_sender_unavailable",
        "sender_incident_open",
        "person_suppressed",
        "inbound_unreviewed",
        "thread_contested",
        "authority_unavailable",
      ] as const
    ).map(
      (refusalCode) =>
        [
          { outcome: "refused", refusalCode },
          { reason: refusalCode, status: "blocked" },
        ] as const,
    ),
    [{ outcome: "thread_closed" }, { status: "stale" }],
    [{ outcome: "thread_unmatched" }, { status: "stale" }],
    [{ outcome: "channel_unsupported" }, { status: "stale" }],
  ])("maps %j and refreshes the read", async (result, state) => {
    mocks.requestLinkedInTriageReply.mockResolvedValue(result);

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual(state);
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expectRefreshed();
  });

  it.each([
    ["invalid_body", "invalid"],
    ["invalid_request", "invalid"],
    ["idempotency_conflict", "idempotency_conflict"],
    ["actor_forbidden", "unavailable"],
  ])("refuses %s as %s without a refresh", async (outcome, code) => {
    mocks.requestLinkedInTriageReply.mockResolvedValue({ outcome });

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual({
      code,
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("refreshes after not_found so the thread pane redraws", async () => {
    mocks.requestLinkedInTriageReply.mockResolvedValue({
      outcome: "not_found",
    });

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual({
      code: "not_found",
      status: "error",
    });
    expectRefreshed();
  });

  it("reads a thrown command as unavailable, never as sent, and logs no body", async () => {
    mocks.requestLinkedInTriageReply.mockRejectedValue(new Error("boom"));

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain("Tuesday");
  });

  it("keeps the stored answer when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close"));
    mocks.requestLinkedInTriageReply.mockResolvedValue({
      lockVersion: 5,
      outboxEventId,
      outcome: "queued",
      replayed: false,
      sendId,
    });

    await expect(sendLinkedInTriageReplyAction(input)).resolves.toEqual({
      status: "queued",
    });
  });
});
