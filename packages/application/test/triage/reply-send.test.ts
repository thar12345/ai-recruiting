import { describe, expect, it, vi } from "vitest";

import {
  composeTriageReplyDeliveredText,
  sendTriageReply,
  TriageReplySendRetryableError,
  type ClaimTriageReplySendPortResult,
  type ProviderIdempotencyClaim,
  type ProviderIdempotencyPort,
  type RecordTriageReplySentPortResult,
  type SendingReplyOutcome,
  type SendingReplyRequest,
  type SendTriageReplyPorts,
  type SettleTriageReplySendCommand,
  type TriageReplySendClaim,
  type TriageReplySendStorePort,
} from "../../src/index.ts";

const ids = {
  candidacy: "11111111-1111-4111-8111-111111111111",
  claimToken: "22222222-2222-4222-8222-222222222222",
  company: "33333333-3333-4333-8333-333333333333",
  conversation: "44444444-4444-4444-8444-444444444444",
  inbox: "55555555-5555-4555-8555-555555555555",
  role: "66666666-6666-4666-8666-666666666666",
  send: "77777777-7777-4777-8777-777777777777",
} as const;

const now = new Date("2026-09-17T12:00:00.000Z");

const claim: TriageReplySendClaim = Object.freeze({
  bodyText: "Happy to share more about the team.",
  candidacyId: ids.candidacy,
  claimToken: ids.claimToken,
  companyId: ids.company,
  companyName: "Warp",
  conversationId: ids.conversation,
  isIntro: false,
  leaseExpiresAt: "2026-09-17T12:02:00.000Z",
  mailboxAddress: "sam@warp-talent.example",
  replyToExternalEmailId: "0199a1b2-0000-7000-8000-000000000001",
  roleId: ids.role,
  sendId: ids.send,
  sender: Object.freeze({
    firstName: "Sam",
    lastName: "Lee",
    title: "Head of Talent",
  }),
  sendingInboxId: ids.inbox,
  subject: "Re: A Staff role at Warp",
});

const delivered =
  "Happy to share more about the team.\n\nSam Lee\nHead of Talent @ Warp";

function harness(
  options: Readonly<{
    answer?: SendingReplyOutcome;
    claim?: ClaimTriageReplySendPortResult;
    effectClaim?: ProviderIdempotencyClaim;
    recorded?: RecordTriageReplySentPortResult["outcome"];
  }> = {},
) {
  const replyRequests: SendingReplyRequest[] = [];
  const settlements: SettleTriageReplySendCommand[] = [];
  const idempotency = {
    claim: vi.fn<ProviderIdempotencyPort["claim"]>(async () =>
      Object.freeze(options.effectClaim ?? { outcome: "claimed" as const }),
    ),
    complete: vi.fn<ProviderIdempotencyPort["complete"]>(async () => {}),
    fail: vi.fn<ProviderIdempotencyPort["fail"]>(async () => {}),
    markAmbiguous: vi.fn<ProviderIdempotencyPort["markAmbiguous"]>(
      async () => {},
    ),
    release: vi.fn<ProviderIdempotencyPort["release"]>(async () => {}),
  };
  const store = {
    claimTriageReplySend: vi.fn(
      async (): Promise<ClaimTriageReplySendPortResult> =>
        options.claim ?? Object.freeze({ claim, outcome: "claimed" }),
    ),
    recordTriageReplySent: vi.fn(async () =>
      Object.freeze({ outcome: options.recorded ?? "recorded" }),
    ),
    settleTriageReplySend: vi.fn<
      TriageReplySendStorePort["settleTriageReplySend"]
    >(async (command: SettleTriageReplySendCommand) => {
      settlements.push(command);
      return Object.freeze({ outcome: "settled" as const });
    }),
  };
  const ports: SendTriageReplyPorts = {
    idempotency,
    now: () => now,
    reply: {
      replyToEmail: async (request) => {
        replyRequests.push(request);
        return (
          options.answer ??
          Object.freeze({
            emailId: "0199a1b2-0000-7000-8000-000000000002",
            messageId: "<reply-1@warp-talent.example>",
            outcome: "accepted" as const,
            threadId: "0199a1b2-0000-7000-8000-000000000003",
          })
        );
      },
    },
    store,
  };
  return { idempotency, ports, replyRequests, settlements, store };
}

describe("composeTriageReplyDeliveredText", () => {
  it("delivers an intro template with its sender name exactly once", () => {
    expect(
      composeTriageReplyDeliveredText({
        ...claim,
        bodyText: "Looking forward to it, Sam",
        isIntro: true,
      }),
    ).toBe("Looking forward to it, Sam");
  });
  it("lays the text out exactly as private.triage_reply_delivered_text does", () => {
    // SQL: body, two newlines, first and last name, newline, title " @ "
    // Company, each part's whitespace runs collapsed and trimmed. A takeover
    // recorded in SQL and a match found by reconciliation compare this text.
    expect(
      composeTriageReplyDeliveredText({
        bodyText: "Line one.\n\nLine two.",
        companyName: "  Warp\tLabs ",
        sender: {
          firstName: " Sam ",
          lastName: "Lee",
          title: "Head  of\nTalent",
        },
      }),
    ).toBe("Line one.\n\nLine two.\n\nSam Lee\nHead of Talent @ Warp Labs");
  });
});

describe("sendTriageReply", () => {
  it("withholds a restricted send before claiming and before creating an effect", async () => {
    const { ports, store, idempotency, replyRequests } = harness();
    const restricted = {
      ...ports,
      reply: { ...ports.reply, canDispatch: () => false },
    };
    await expect(
      sendTriageReply(restricted, { sendId: ids.send }),
    ).resolves.toEqual({ outcome: "not_enabled" });
    expect(store.claimTriageReplySend).not.toHaveBeenCalled();
    expect(idempotency.claim).not.toHaveBeenCalled();
    expect(replyRequests).toHaveLength(0);
  });
  it("rechecks admission after an awaited claim before acquiring the effect", async () => {
    const { ports, idempotency, replyRequests } = harness();
    const canDispatch = vi
      .fn()
      .mockReturnValueOnce(true)
      .mockReturnValue(false);
    await expect(
      sendTriageReply(
        { ...ports, reply: { ...ports.reply, canDispatch } },
        { sendId: ids.send },
      ),
    ).resolves.toEqual({ outcome: "not_enabled" });
    expect(idempotency.claim).not.toHaveBeenCalled();
    expect(replyRequests).toHaveLength(0);
  });
  it("sends once from the thread's mailbox with the closing appended once, then records it sent", async () => {
    const { idempotency, ports, replyRequests, store } = harness();

    await expect(
      sendTriageReply(ports, { sendId: ids.send }),
    ).resolves.toStrictEqual({ outcome: "sent", replayed: false });

    expect(replyRequests).toStrictEqual([
      {
        bodyText: delivered,
        eaccount: "sam@warp-talent.example",
        replyToUuid: "0199a1b2-0000-7000-8000-000000000001",
        subject: "Re: A Staff role at Warp",
      },
    ]);
    expect(
      replyRequests[0]?.bodyText.split("Head of Talent @ Warp"),
    ).toHaveLength(2);
    expect(idempotency.claim).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: `v1|instantly_email_reply|${ids.send}`,
        scope: "provider_effect:instantly",
      }),
    );
    expect(idempotency.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: "0199a1b2-0000-7000-8000-000000000002",
        resourceType: "email",
      }),
    );
    expect(store.recordTriageReplySent).toHaveBeenCalledWith({
      claimToken: ids.claimToken,
      deliveredBodyText: delivered,
      providerEmailId: "0199a1b2-0000-7000-8000-000000000002",
      providerThreadId: "0199a1b2-0000-7000-8000-000000000003",
      sendId: ids.send,
      sentAt: now,
    });
    expect(store.settleTriageReplySend).not.toHaveBeenCalled();
  });

  it.each([
    "provider_conflict",
    "provider_rate_limited",
    "provider_request_invalid",
    "provider_unauthorized",
  ] as const)(
    "settles a %s rejection failed and marks the effect failed, never released",
    async (code) => {
      const { idempotency, ports, replyRequests, settlements, store } = harness(
        {
          answer: { code, outcome: "rejected" },
        },
      );

      await expect(
        sendTriageReply(ports, { sendId: ids.send }),
      ).resolves.toStrictEqual({ code, outcome: "failed" });
      expect(replyRequests).toHaveLength(1);
      expect(settlements).toStrictEqual([
        {
          claimToken: ids.claimToken,
          errorCode: code,
          sendId: ids.send,
          status: "failed",
        },
      ]);
      expect(idempotency.fail).toHaveBeenCalledTimes(1);
      expect(idempotency.release).not.toHaveBeenCalled();
      expect(store.recordTriageReplySent).not.toHaveBeenCalled();
    },
  );

  it.each([
    "provider_response_malformed",
    "provider_timeout",
    "provider_unavailable",
  ] as const)(
    "settles a %s answer ambiguous, holds the effect and never resends",
    async (code) => {
      const { idempotency, ports, replyRequests, settlements } = harness({
        answer: { code, outcome: "ambiguous" },
      });

      await expect(
        sendTriageReply(ports, { sendId: ids.send }),
      ).resolves.toStrictEqual({ code, outcome: "ambiguous" });
      expect(replyRequests).toHaveLength(1);
      expect(settlements).toStrictEqual([
        {
          claimToken: ids.claimToken,
          errorCode: code,
          sendId: ids.send,
          status: "ambiguous",
        },
      ]);
      expect(idempotency.markAmbiguous).toHaveBeenCalledTimes(1);
      expect(idempotency.release).not.toHaveBeenCalled();
    },
  );

  it("reconciles an expired effect claim as indeterminate and never calls the provider", async () => {
    const { idempotency, ports, replyRequests, settlements } = harness({
      effectClaim: { outcome: "expired_claim" },
    });

    await expect(
      sendTriageReply(ports, { sendId: ids.send }),
    ).resolves.toStrictEqual({
      code: "provider_timeout",
      outcome: "ambiguous",
    });
    expect(replyRequests).toHaveLength(0);
    expect(idempotency.markAmbiguous).toHaveBeenCalledTimes(1);
    expect(idempotency.release).not.toHaveBeenCalled();
    expect(settlements[0]?.status).toBe("ambiguous");
  });

  it("settles an effect already completed by a lost attempt ambiguous without calling", async () => {
    const { ports, replyRequests, settlements } = harness({
      effectClaim: { externalId: "email-1", outcome: "completed" },
    });

    await expect(
      sendTriageReply(ports, { sendId: ids.send }),
    ).resolves.toStrictEqual({
      code: "provider_response_malformed",
      outcome: "ambiguous",
    });
    expect(replyRequests).toHaveLength(0);
    expect(settlements[0]?.status).toBe("ambiguous");
  });

  it.each([
    [{ outcome: "person_suppressed" }, "person_suppressed"],
    [{ outcome: "mailbox_unusable" }, "mailbox_unusable"],
    [{ outcome: "provider_disconnected" }, "provider_disconnected"],
    [{ outcome: "recipient_unverified" }, "recipient_unverified"],
    [{ outcome: "send_expired" }, "send_expired"],
  ] as const)(
    "returns the claim's %s refusal without touching the effect or the provider",
    async (_label, code) => {
      const { idempotency, ports, replyRequests, store } = harness({
        claim: { code, outcome: "refused" },
      });

      await expect(
        sendTriageReply(ports, { sendId: ids.send }),
      ).resolves.toStrictEqual({ code, outcome: "refused" });
      expect(replyRequests).toHaveLength(0);
      expect(idempotency.claim).not.toHaveBeenCalled();
      expect(store.settleTriageReplySend).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ outcome: "stale" as const }, { outcome: "stale" }],
    [{ outcome: "not_found" as const }, { outcome: "not_found" }],
    [
      { outcome: "busy" as const, retryAt: "2026-09-17T12:02:00.000Z" },
      { outcome: "busy", retryAt: "2026-09-17T12:02:00.000Z" },
    ],
  ])("returns a %o claim without sending", async (claimResult, expected) => {
    const { idempotency, ports, replyRequests } = harness({
      claim: claimResult,
    });

    await expect(
      sendTriageReply(ports, { sendId: ids.send }),
    ).resolves.toStrictEqual(expected);
    expect(replyRequests).toHaveLength(0);
    expect(idempotency.claim).not.toHaveBeenCalled();
  });

  it("reports a send settled elsewhere after the provider accepted it", async () => {
    const { ports } = harness({ recorded: "stale" });

    await expect(
      sendTriageReply(ports, { sendId: ids.send }),
    ).resolves.toStrictEqual({ outcome: "sent_after_settlement" });
  });

  // The arm a retried worker lands on: the send was already recorded sent, so
  // it reports success rather than delivering a second email, and says the
  // success was a replay so nothing reads it as a fresh delivery.
  it("reports a recording replayed as sent, replayed, without a second call", async () => {
    const { ports, replyRequests, store } = harness({ recorded: "replayed" });

    await expect(
      sendTriageReply(ports, { sendId: ids.send }),
    ).resolves.toStrictEqual({ outcome: "sent", replayed: true });
    expect(replyRequests).toHaveLength(1);
    expect(store.recordTriageReplySent).toHaveBeenCalledTimes(1);
    expect(store.settleTriageReplySend).not.toHaveBeenCalled();
  });

  it("returns stale when a settlement loses its claim token", async () => {
    const { ports, store } = harness({
      answer: { code: "provider_timeout", outcome: "ambiguous" },
    });
    store.settleTriageReplySend.mockResolvedValueOnce({ outcome: "stale" });

    await expect(
      sendTriageReply(ports, { sendId: ids.send }),
    ).resolves.toStrictEqual({ outcome: "stale" });
  });

  it("throws a retryable error rather than calling while another holder has the effect", async () => {
    const { ports, replyRequests } = harness({
      effectClaim: { outcome: "in_flight" },
    });

    await expect(
      sendTriageReply(ports, { sendId: ids.send }),
    ).rejects.toBeInstanceOf(TriageReplySendRetryableError);
    expect(replyRequests).toHaveLength(0);
  });

  it("puts no candidate text in its result", async () => {
    for (const answer of [
      undefined,
      { code: "provider_timeout" as const, outcome: "ambiguous" as const },
      { code: "provider_conflict" as const, outcome: "rejected" as const },
    ]) {
      const { ports } = harness(answer === undefined ? {} : { answer });
      const result = JSON.stringify(
        await sendTriageReply(ports, { sendId: ids.send }),
      );
      expect(result).not.toContain("Happy to share");
      expect(result).not.toContain("warp-talent");
    }
  });
});
