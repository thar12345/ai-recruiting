import { describe, expect, it, vi } from "vitest";

import type {
  RecordAmbiguousTriageReplySentCommand,
  RecordTriageReplySentCommand,
  RequestTriageReplySendCommand,
  SettleTriageReplySendCommand,
} from "@provena/application";

import {
  createTriageReplySendRepository,
  type TriageReplySendQueryExecutor,
} from "../src/triage-reply-send-repository.ts";

const safeDatabaseError = "The runtime database is unavailable.";

const ids = {
  authUser: "11111111-1111-4111-8111-111111111111",
  candidacy: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  claimToken: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  company: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  conversation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  correlation: "88888888-8888-4888-8888-888888888888",
  draft: "33333333-3333-4333-8333-333333333333",
  idempotency: "99999999-9999-4999-8999-999999999999",
  inbox: "44444444-4444-4444-8444-444444444444",
  member: "22222222-2222-4222-8222-222222222222",
  message: "66666666-6666-4666-8666-666666666666",
  outbox: "77777777-7777-4777-8777-777777777777",
  role: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  run: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  send: "55555555-5555-4555-8555-555555555555",
} as const;

const lease = new Date("2026-09-17T10:02:00.000Z");
const now = new Date("2026-09-17T10:00:00.000Z");

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createTriageReplySendRepository(
      execute as unknown as TriageReplySendQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

function sql(execute: ReturnType<typeof vi.fn>) {
  return (execute.mock.calls[0]?.[0] as TemplateStringsArray).join("?");
}

describe("shared Triage history admission", () => {
  const command = {
    sendId: ids.send,
    mailboxAddress: "sender@example.test",
    threadId: "provider-thread",
    budgetMs: 120_000,
  };

  it.each(["admitted", "expired", "unavailable"] as const)(
    "maps %s without a retry time",
    async (outcome) => {
      const { port, execute } = repository([{ outcome, retryAt: null }]);
      await expect(port.admitTriageReplyHistoryRead(command)).resolves.toEqual({
        outcome,
      });
      expect(sql(execute)).toContain("private.admit_triage_reply_history_read");
      // A duration, never a worker timestamp: the database derives the deadline
      // it then judges against `clock_timestamp()`.
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.send,
        command.mailboxAddress,
        command.threadId,
        command.budgetMs,
      ]);
    },
  );

  it("preserves the database cooldown deadline", async () => {
    const { port } = repository([{ outcome: "deferred", retryAt: lease }]);
    await expect(port.admitTriageReplyHistoryRead(command)).resolves.toEqual({
      outcome: "deferred",
      retryAt: lease,
    });
  });

  it.each([
    [{ outcome: "admitted", retryAt: lease }],
    [{ outcome: "deferred", retryAt: null }],
    [{ outcome: "deferred", retryAt: new Date(NaN) }],
    [{ outcome: "deferred", retryAt: lease.toISOString() }],
    [{ outcome: "unknown", retryAt: null }],
    [{ outcome: "admitted", retryAt: null, extra: true }],
    [],
  ])("refuses malformed admission results %#", async (...rows) => {
    const { port } = repository(rows);
    await expect(port.admitTriageReplyHistoryRead(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it.each([
    { sendId: "invalid" },
    { mailboxAddress: "invalid" },
    { threadId: "" },
    { budgetMs: 0 },
    { budgetMs: -1 },
    { budgetMs: 1.5 },
    { budgetMs: 600_001 },
    { budgetMs: Number.NaN },
  ])("refuses invalid admission input before querying %#", async (change) => {
    const { port, execute } = repository([]);
    await expect(
      port.admitTriageReplyHistoryRead({ ...command, ...change }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("persists the send-scoped cooldown through the protected function", async () => {
    const { port, execute } = repository([{ recorded: true }]);
    await expect(
      port.recordTriageReplyHistoryCooldown({
        sendId: ids.send,
        retryAt: lease,
      }),
    ).resolves.toBeUndefined();
    expect(sql(execute)).toContain(
      "private.record_triage_reply_history_cooldown",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.send, lease]);
  });

  it("redacts a failed cooldown write", async () => {
    const { port, execute } = repository([]);
    execute.mockRejectedValue(new Error("private provider response"));
    await expect(
      port.recordTriageReplyHistoryCooldown({
        sendId: ids.send,
        retryAt: lease,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

const request: RequestTriageReplySendCommand = Object.freeze({
  actor: {
    actorAuthUserId: ids.authUser.toUpperCase(),
    actorMemberId: ids.member,
  },
  bodyText: "Happy to share more about the team.",
  conversationId: ids.conversation.toUpperCase(),
  correlationId: ids.correlation,
  draftId: ids.draft,
  expectedLockVersion: 4,
  idempotencyKey: ids.idempotency,
  replySendEnabled: true,
});

const refusal = { outboxEventId: null, sendId: null, wasReplayed: false };

describe("requestTriageReplySend", () => {
  it("maps a queued send and sends normalized arguments in order", async () => {
    const { execute, port } = repository([
      {
        outboxEventId: ids.outbox,
        outcome: "queued",
        sendId: ids.send,
        wasReplayed: false,
      },
    ]);

    await expect(port.requestTriageReplySend(request)).resolves.toStrictEqual({
      outboxEventId: ids.outbox,
      outcome: "queued",
      sendId: ids.send,
    });
    expect(sql(execute)).toContain("from private.request_triage_reply_send(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      4,
      ids.idempotency,
      ids.correlation,
      "Happy to share more about the team.",
      ids.draft,
      true,
      false,
    ]);
  });

  it("maps a replay", async () => {
    const { port } = repository([
      {
        outboxEventId: ids.outbox,
        outcome: "replayed",
        sendId: ids.send,
        wasReplayed: true,
      },
    ]);

    await expect(port.requestTriageReplySend(request)).resolves.toMatchObject({
      outcome: "replayed",
      sendId: ids.send,
    });
  });

  it.each([
    "mailbox_unusable",
    "provider_disconnected",
    "reply_send_disabled",
    "person_suppressed",
    "send_in_flight",
    "thread_closed",
    "thread_unmatched",
    "no_inbound_to_answer",
    "recipient_unverified",
    "actor_forbidden",
    "idempotency_conflict",
    "invalid_body",
    "lock_conflict",
    "not_found",
  ])("maps the refusal %s", async (outcome) => {
    const { port } = repository([{ ...refusal, outcome }]);

    await expect(port.requestTriageReplySend(request)).resolves.toStrictEqual({
      outcome,
    });
  });

  it("sends anything but an explicit true as the gate off", async () => {
    const { execute, port } = repository([
      { ...refusal, outcome: "reply_send_disabled" },
    ]);

    await port.requestTriageReplySend({
      ...request,
      replySendEnabled: "1" as unknown as boolean,
    });
    expect(execute.mock.calls[0]?.at(-1)).toBe(false);
  });

  it("refuses malformed input without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.requestTriageReplySend({
        ...request,
        actor: { ...request.actor, actorMemberId: "x" },
      }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    for (const malformed of [
      { conversationId: "x" },
      { idempotencyKey: "x" },
      { correlationId: "x" },
      { draftId: "x" },
      { expectedLockVersion: -1 },
    ]) {
      await expect(
        port.requestTriageReplySend({ ...request, ...malformed }),
      ).resolves.toStrictEqual({ outcome: "not_found" });
    }
    await expect(
      port.requestTriageReplySend({
        ...request,
        bodyText: null as unknown as string,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_body" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", { ...refusal, outcome: "queued_later" }],
    [
      "a refusal with a send",
      { ...refusal, outcome: "send_in_flight", sendId: ids.send },
    ],
    [
      "a queued send marked replayed",
      {
        outboxEventId: ids.outbox,
        outcome: "queued",
        sendId: ids.send,
        wasReplayed: true,
      },
    ],
    ["an extra column", { ...refusal, bodyText: "x", outcome: "not_found" }],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.requestTriageReplySend(request)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("hides a database failure behind the runtime error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("password=secret"));
    const port = createTriageReplySendRepository(
      execute as unknown as TriageReplySendQueryExecutor,
      () => new Error(safeDatabaseError),
    );

    await expect(port.requestTriageReplySend(request)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

const emptyClaim = {
  bodyText: null,
  candidacyId: null,
  claimToken: null,
  companyId: null,
  companyName: null,
  conversationId: null,
  isIntro: null,
  leaseExpiresAt: null,
  mailboxAddress: null,
  outcome: "not_found",
  refusalCode: null,
  replyToExternalEmailId: null,
  roleId: null,
  sendId: null,
  senderFirstName: null,
  senderLastName: null,
  senderTitle: null,
  sendingInboxId: null,
  subject: null,
};

const claimed = {
  bodyText: "Happy to share more about the team.",
  candidacyId: ids.candidacy,
  claimToken: ids.claimToken,
  companyId: ids.company,
  companyName: "Warp",
  conversationId: ids.conversation,
  isIntro: false,
  leaseExpiresAt: lease,
  mailboxAddress: "sam@warp-talent.example",
  outcome: "claimed",
  refusalCode: null,
  replyToExternalEmailId: "instantly-email-1",
  roleId: ids.role,
  sendId: ids.send,
  senderFirstName: "Sam",
  senderLastName: "Lee",
  senderTitle: "Head of Talent",
  sendingInboxId: ids.inbox,
  subject: "Re: A Staff role at Warp",
};

describe("claimTriageReplySend", () => {
  it("maps the frozen inputs and sends only the send", async () => {
    const { execute, port } = repository([claimed]);

    await expect(
      port.claimTriageReplySend({ now, sendId: ids.send.toUpperCase() }),
    ).resolves.toStrictEqual({
      claim: {
        bodyText: "Happy to share more about the team.",
        candidacyId: ids.candidacy,
        claimToken: ids.claimToken,
        companyId: ids.company,
        companyName: "Warp",
        conversationId: ids.conversation,
        isIntro: false,
        leaseExpiresAt: lease.toISOString(),
        mailboxAddress: "sam@warp-talent.example",
        replyToExternalEmailId: "instantly-email-1",
        roleId: ids.role,
        sendId: ids.send,
        sender: { firstName: "Sam", lastName: "Lee", title: "Head of Talent" },
        sendingInboxId: ids.inbox,
        subject: "Re: A Staff role at Warp",
      },
      outcome: "claimed",
    });
    expect(sql(execute)).toContain("from private.claim_triage_reply_send(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([ids.send, ids.send]);
  });

  it("retains an evidenced empty subject for a reply", async () => {
    const { port } = repository([{ ...claimed, subject: "" }]);
    await expect(
      port.claimTriageReplySend({ now, sendId: ids.send }),
    ).resolves.toMatchObject({ outcome: "claimed", claim: { subject: "" } });
  });

  it.each([
    [{ ...emptyClaim }, { outcome: "not_found" }],
    [
      { ...emptyClaim, outcome: "stale", sendId: ids.send },
      { outcome: "stale" },
    ],
    [
      {
        ...emptyClaim,
        leaseExpiresAt: lease,
        outcome: "busy",
        sendId: ids.send,
      },
      { outcome: "busy", retryAt: lease.toISOString() },
    ],
    [
      {
        ...emptyClaim,
        outcome: "refused",
        refusalCode: "person_suppressed",
        sendId: ids.send,
      },
      { code: "person_suppressed", outcome: "refused" },
    ],
  ])("maps %j", async (row, expected) => {
    const { port } = repository([row]);

    await expect(
      port.claimTriageReplySend({ now, sendId: ids.send }),
    ).resolves.toStrictEqual(expected);
  });

  it("refuses a malformed send without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.claimTriageReplySend({ now, sendId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["another send", { ...claimed, sendId: ids.draft }],
    [
      "a refusal code on a claim",
      { ...claimed, refusalCode: "person_suppressed" },
    ],
    [
      "a request-only refusal at claim",
      {
        ...emptyClaim,
        outcome: "refused",
        refusalCode: "send_in_flight",
        sendId: ids.send,
      },
    ],
    [
      "frozen inputs on a stale claim",
      { ...claimed, outcome: "stale", claimToken: null, leaseExpiresAt: null },
    ],
    ["a claim without a sender title", { ...claimed, senderTitle: null }],
    ["a claim without a Company name", { ...claimed, companyName: "" }],
    [
      "a Company name on a stale claim",
      {
        ...emptyClaim,
        companyName: "Warp",
        outcome: "stale",
        sendId: ids.send,
      },
    ],
    ["an empty body", { ...claimed, bodyText: "" }],
    [
      "busy without a lease",
      { ...emptyClaim, outcome: "busy", sendId: ids.send },
    ],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(
      port.claimTriageReplySend({ now, sendId: ids.send }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

const recorded: RecordTriageReplySentCommand = Object.freeze({
  claimToken: ids.claimToken,
  deliveredBodyText: "Happy to share more.\n\nSam Lee\nHead of Talent @ Warp",
  providerEmailId: "instantly-email-2",
  providerThreadId: "instantly-thread-1",
  sendId: ids.send,
  sentAt: now,
});

describe("recordTriageReplySent", () => {
  it("records with the delivered text and provider identifiers", async () => {
    const { execute, port } = repository([
      { messageId: ids.message, outcome: "recorded" },
    ]);

    await expect(port.recordTriageReplySent(recorded)).resolves.toStrictEqual({
      outcome: "recorded",
    });
    expect(sql(execute)).toContain("from private.record_triage_reply_sent(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.send,
      ids.claimToken,
      recorded.deliveredBodyText,
      "instantly-email-2",
      "instantly-thread-1",
      now,
    ]);
  });

  it.each(["stale", "not_found"])("maps %s", async (outcome) => {
    const { port } = repository([{ messageId: null, outcome }]);

    await expect(port.recordTriageReplySent(recorded)).resolves.toStrictEqual({
      outcome,
    });
  });

  it("maps a replay", async () => {
    const { port } = repository([
      { messageId: ids.message, outcome: "replayed" },
    ]);

    await expect(port.recordTriageReplySent(recorded)).resolves.toStrictEqual({
      outcome: "replayed",
    });
  });

  it("throws rather than answering stale for a sent email it cannot record", async () => {
    const { execute, port } = repository([]);

    for (const malformed of [
      { claimToken: "x" },
      { deliveredBodyText: " " },
      { providerEmailId: "" },
      { providerThreadId: "t".repeat(201) },
      { sentAt: new Date(Number.NaN) },
    ]) {
      await expect(
        port.recordTriageReplySent({ ...recorded, ...malformed }),
      ).rejects.toThrow(safeDatabaseError);
    }
    await expect(
      port.recordTriageReplySent({ ...recorded, sendId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a recorded send without a message",
      { messageId: null, outcome: "recorded" },
    ],
    [
      "a stale answer with a message",
      { messageId: ids.message, outcome: "stale" },
    ],
    ["an unknown outcome", { messageId: null, outcome: "sent" }],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.recordTriageReplySent(recorded)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("settleTriageReplySend", () => {
  const settle: SettleTriageReplySendCommand = Object.freeze({
    claimToken: ids.claimToken,
    errorCode: "provider_timeout",
    sendId: ids.send,
    status: "ambiguous",
  });

  it.each(["settled", "replayed", "stale", "not_found"])(
    "maps %s",
    async (outcome) => {
      const { execute, port } = repository([{ outcome }]);

      await expect(port.settleTriageReplySend(settle)).resolves.toStrictEqual({
        outcome,
      });
      expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
        ids.send,
        ids.claimToken,
        "ambiguous",
        "provider_timeout",
      ]);
    },
  );

  it.each([
    { errorCode: "provider_conflict", status: "failed" },
    { errorCode: "person_suppressed", status: "refused" },
    { errorCode: "provider_unavailable", status: "ambiguous" },
  ] as const)("sends the valid pair $status/$errorCode", async (pair) => {
    const { execute, port } = repository([{ outcome: "settled" }]);

    await port.settleTriageReplySend({
      ...settle,
      ...pair,
    } as SettleTriageReplySendCommand);
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "an ambiguity code on a failure",
      { errorCode: "provider_timeout", status: "failed" },
    ],
    [
      "reconciliation's own code",
      { errorCode: "provider_lost_no_evidence", status: "failed" },
    ],
    [
      "a rejection code on an ambiguity",
      { errorCode: "provider_conflict", status: "ambiguous" },
    ],
    ["a sent status", { errorCode: "provider_conflict", status: "sent" }],
    ["a malformed token", { claimToken: "x" }],
  ])("throws without querying on %s", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.settleTriageReplySend({
        ...settle,
        ...overrides,
      } as unknown as SettleTriageReplySendCommand),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("fails closed on an unknown outcome", async () => {
    const { port } = repository([{ outcome: "sent" }]);

    await expect(port.settleTriageReplySend(settle)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("claimTriageReplySend refusing an unverified recipient", () => {
  it("maps send_expired at claim", async () => {
    const { port } = repository([
      {
        ...emptyClaim,
        outcome: "refused",
        refusalCode: "send_expired",
        sendId: ids.send,
      },
    ]);

    await expect(
      port.claimTriageReplySend({ now, sendId: ids.send }),
    ).resolves.toStrictEqual({ code: "send_expired", outcome: "refused" });
  });

  it("maps mailbox_daily_limit at claim", async () => {
    const { port } = repository([
      {
        ...emptyClaim,
        outcome: "refused",
        refusalCode: "mailbox_daily_limit",
        sendId: ids.send,
      },
    ]);

    await expect(
      port.claimTriageReplySend({ now, sendId: ids.send }),
    ).resolves.toStrictEqual({
      code: "mailbox_daily_limit",
      outcome: "refused",
    });
  });

  it("maps recipient_unverified at claim", async () => {
    const { port } = repository([
      {
        ...emptyClaim,
        outcome: "refused",
        refusalCode: "recipient_unverified",
        sendId: ids.send,
      },
    ]);

    await expect(
      port.claimTriageReplySend({ now, sendId: ids.send }),
    ).resolves.toStrictEqual({
      code: "recipient_unverified",
      outcome: "refused",
    });
  });
});

describe("listTriageReplySendsDue", () => {
  const queued = {
    candidacyId: ids.candidacy,
    companyId: ids.company,
    createdAt: new Date("2026-09-17T09:00:00.000Z"),
    leaseExpiresAt: null,
    outboxEventId: ids.outbox,
    roleId: ids.role,
    sendId: ids.send,
    status: "queued",
  };

  it("lists queued and lapsed claimed sends", async () => {
    const { execute, port } = repository([
      queued,
      {
        ...queued,
        leaseExpiresAt: lease,
        sendId: ids.draft,
        status: "claimed",
      },
    ]);

    await expect(
      port.listTriageReplySendsDue({ limit: 100, now }),
    ).resolves.toStrictEqual([
      {
        candidacyId: ids.candidacy,
        companyId: ids.company,
        createdAt: "2026-09-17T09:00:00.000Z",
        leaseExpiresAt: null,
        outboxEventId: ids.outbox,
        roleId: ids.role,
        sendId: ids.send,
        status: "queued",
      },
      {
        candidacyId: ids.candidacy,
        companyId: ids.company,
        createdAt: "2026-09-17T09:00:00.000Z",
        leaseExpiresAt: lease.toISOString(),
        outboxEventId: ids.outbox,
        roleId: ids.role,
        sendId: ids.draft,
        status: "claimed",
      },
    ]);
    expect(sql(execute)).toContain("from private.list_triage_reply_sends_due(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([100, now]);
  });

  it.each([0, 101])(
    "throws without querying for a limit of %s",
    async (limit) => {
      const { execute, port } = repository([]);

      await expect(
        port.listTriageReplySendsDue({ limit, now }),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an ambiguous send", { ...queued, status: "ambiguous" }],
    ["a claimed send without a lease", { ...queued, status: "claimed" }],
    ["a queued send with a lease", { ...queued, leaseExpiresAt: lease }],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(
      port.listTriageReplySendsDue({ limit: 10, now }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("sweepStuckTriageReplySends", () => {
  it("reads the counts the gate-free sweep reports", async () => {
    const { execute, port } = repository([
      { expired: 2, scanned: 5, tasked: 1 },
    ]);

    await expect(
      port.sweepStuckTriageReplySends({ limit: 50, now }),
    ).resolves.toStrictEqual({ expired: 2, scanned: 5, tasked: 1 });
    expect(sql(execute)).toContain(
      "from private.sweep_stuck_triage_reply_sends(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([50, now]);
  });

  it.each([0, 101])(
    "throws without querying for a limit of %s",
    async (limit) => {
      const { execute, port } = repository([]);

      await expect(
        port.sweepStuckTriageReplySends({ limit, now }),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["no row at all", []],
    ["a count above what was scanned", [{ expired: 3, scanned: 2, tasked: 0 }]],
    ["a negative count", [{ expired: -1, scanned: 2, tasked: 0 }]],
    ["a scan beyond the limit", [{ expired: 0, scanned: 51, tasked: 0 }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(
      port.sweepStuckTriageReplySends({ limit: 50, now }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("sweepStaleAmbiguousTriageReplySends", () => {
  it("reads the counts the gate-free ambiguity dwell reports", async () => {
    const { execute, port } = repository([{ resolved: 2, scanned: 5 }]);

    await expect(
      port.sweepStaleAmbiguousTriageReplySends({ limit: 50, now }),
    ).resolves.toStrictEqual({ resolved: 2, scanned: 5 });
    expect(sql(execute)).toContain(
      "from private.sweep_stale_ambiguous_triage_reply_sends(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([50, now]);
  });

  it.each([0, 101])(
    "throws without querying for a limit of %s",
    async (limit) => {
      const { execute, port } = repository([]);

      await expect(
        port.sweepStaleAmbiguousTriageReplySends({ limit, now }),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["no row at all", []],
    ["a count above what was scanned", [{ resolved: 3, scanned: 2 }]],
    ["a negative count", [{ resolved: -1, scanned: 2 }]],
    ["a scan beyond the limit", [{ resolved: 0, scanned: 51 }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(
      port.sweepStaleAmbiguousTriageReplySends({ limit: 50, now }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("reconciliation", () => {
  const found: RecordAmbiguousTriageReplySentCommand = Object.freeze({
    deliveredBodyText: "Happy to share more.",
    providerEmailId: "instantly-email-3",
    providerThreadId: "instantly-thread-1",
    sendId: ids.send,
    sentAt: now,
  });

  it("records a found email", async () => {
    const { execute, port } = repository([
      { messageId: ids.message, outcome: "recorded" },
    ]);

    await expect(
      port.recordAmbiguousTriageReplySent(found),
    ).resolves.toStrictEqual({
      outcome: "recorded",
    });
    expect(sql(execute)).toContain(
      "from private.record_ambiguous_triage_reply_sent(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.send,
      "Happy to share more.",
      "instantly-email-3",
      "instantly-thread-1",
      now,
    ]);
  });

  it.each(["not_ambiguous", "not_found"])(
    "maps %s for a found email",
    async (outcome) => {
      const { port } = repository([{ messageId: null, outcome }]);

      await expect(
        port.recordAmbiguousTriageReplySent(found),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it("throws on a malformed found email", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.recordAmbiguousTriageReplySent({ ...found, providerEmailId: "" }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("counts a pass keyed on the reconcile run", async () => {
    const { execute, port } = repository([
      { errorCode: null, outcome: "pending_second_pass" },
    ]);

    await expect(
      port.settleUnmatchedAmbiguousTriageReplySend({
        now,
        reconcileRunId: ids.run,
        sendId: ids.send,
      }),
    ).resolves.toStrictEqual({ outcome: "pending_second_pass" });
    expect(sql(execute)).toContain(
      "from private.settle_unmatched_ambiguous_triage_reply_send(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.send,
      ids.run,
      now,
    ]);
  });

  it("maps the second pass failing the send", async () => {
    const { port } = repository([
      { errorCode: "provider_lost_no_evidence", outcome: "failed" },
    ]);

    await expect(
      port.settleUnmatchedAmbiguousTriageReplySend({
        now,
        reconcileRunId: ids.run,
        sendId: ids.send,
      }),
    ).resolves.toStrictEqual({
      errorCode: "provider_lost_no_evidence",
      outcome: "failed",
    });
  });

  it.each([
    [
      "a failure with another code",
      { errorCode: "provider_timeout", outcome: "failed" },
    ],
    [
      "a pending pass with a code",
      {
        errorCode: "provider_lost_no_evidence",
        outcome: "pending_second_pass",
      },
    ],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(
      port.settleUnmatchedAmbiguousTriageReplySend({
        now,
        reconcileRunId: ids.run,
        sendId: ids.send,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });

  const due = {
    ambiguousAt: new Date("2026-09-17T09:40:00.000Z"),
    bodyText: "Happy to share more.",
    isIntro: false,
    companyName: "Warp",
    expectedProviderThreadId: null,
    mailboxAddress: "sam@warp-talent.example",
    reconcilePassCount: 1,
    sendId: ids.send,
    senderFirstName: "Sam",
    senderLastName: "Lee",
    senderTitle: "Head of Talent",
    sendingInboxId: ids.inbox,
    subject: "Re: A Staff role at Warp",
    windowStartedAt: new Date("2026-09-17T09:39:00.000Z"),
  };

  it("lists due sends with what recognising the email needs", async () => {
    const { execute, port } = repository([due]);

    await expect(
      port.listAmbiguousTriageReplySendsDue({ limit: 50, now }),
    ).resolves.toStrictEqual([
      {
        ambiguousAt: "2026-09-17T09:40:00.000Z",
        bodyText: "Happy to share more.",
        isIntro: false,
        companyName: "Warp",
        expectedProviderThreadId: null,
        mailboxAddress: "sam@warp-talent.example",
        reconcilePassCount: 1,
        sendId: ids.send,
        sender: { firstName: "Sam", lastName: "Lee", title: "Head of Talent" },
        sendingInboxId: ids.inbox,
        subject: "Re: A Staff role at Warp",
        windowStartedAt: "2026-09-17T09:39:00.000Z",
      },
    ]);
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([now, 50]);
    expect(sql(execute)).toContain(
      'private.triage_reply_send_is_intro(send_id) as "isIntro"',
    );
  });

  it.each([0, 51, 1.5])(
    "throws without querying for a limit of %s",
    async (limit) => {
      const { execute, port } = repository([]);

      await expect(
        port.listAmbiguousTriageReplySendsDue({ limit, now }),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a send already past two passes", { ...due, reconcilePassCount: 2 }],
    ["a row without a window", { ...due, windowStartedAt: null }],
    ["more rows than asked for", null],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository(row === null ? [due, due] : [row]);

    await expect(
      port.listAmbiguousTriageReplySendsDue({ limit: 1, now }),
    ).rejects.toThrow(safeDatabaseError);
  });
});
