import { describe, expect, it, vi } from "vitest";

import {
  ambiguousTriageReplySendPageBudget,
  recoverStuckTriageReplySends,
  sendingHistoryMaximumCooldownMs,
  settleAmbiguousTriageReplySends,
  type AmbiguousTriageReplySendDue,
  type SentReplyListOutcome,
  type SentReplyListRequest,
  type SentReplyObservation,
  type SettleAmbiguousTriageReplySendsPorts,
  type SettleUnmatchedAmbiguousTriageReplySendPortResult,
  type TriageReplySendStorePort,
} from "../../src/index.ts";

const now = new Date("2026-09-17T12:30:00.000Z");
const deadlineAt = new Date(now.valueOf() + 60_000);
const runId = "88888888-8888-4888-8888-888888888888";
const threadId = "0199a1b2-0000-7000-8000-000000000003";
/** The slice the reconcile worker holds back from Sending for this lane. */
const endpointBudget = ambiguousTriageReplySendPageBudget;

function due(
  overrides: Partial<AmbiguousTriageReplySendDue> = {},
): AmbiguousTriageReplySendDue {
  return Object.freeze({
    ambiguousAt: "2026-09-17T12:00:10.000Z",
    bodyText: "Happy to share more about the team.",
    isIntro: false,
    companyName: "Warp",
    expectedProviderThreadId: threadId,
    mailboxAddress: "sam@warp-talent.example",
    reconcilePassCount: 0,
    sendId: "77777777-7777-4777-8777-777777777777",
    sender: Object.freeze({
      firstName: "Sam",
      lastName: "Lee",
      title: "Head of Talent",
    }),
    sendingInboxId: "55555555-5555-4555-8555-555555555555",
    subject: "Re: A Staff role at Warp",
    windowStartedAt: "2026-09-17T12:00:00.000Z",
    ...overrides,
  });
}

function sent(
  overrides: Partial<SentReplyObservation> = {},
): SentReplyObservation {
  return Object.freeze({
    bodyText:
      "<p>Happy to share more about the team.</p><p>Sam Lee<br/>Head of Talent @ Warp</p>",
    createdAt: "2026-09-17T12:00:05.000Z",
    emailId: "0199a1b2-0000-7000-8000-000000000002",
    mailboxAddress: "sam@warp-talent.example",
    subject: "Re: A Staff role at Warp",
    threadId,
    ...overrides,
  });
}

function harness(
  options: Readonly<{
    due?: readonly AmbiguousTriageReplySendDue[];
    history?: readonly SentReplyListOutcome[];
    unmatched?: SettleUnmatchedAmbiguousTriageReplySendPortResult;
  }> = {},
) {
  const listRequests: SentReplyListRequest[] = [];
  const pages = [...(options.history ?? [])];
  const store = {
    admitTriageReplyHistoryRead: vi.fn<
      TriageReplySendStorePort["admitTriageReplyHistoryRead"]
    >(async () => ({ outcome: "admitted" })),
    recordTriageReplyHistoryCooldown: vi.fn(async () => undefined),
    listAmbiguousTriageReplySendsDue: vi.fn(async () => options.due ?? [due()]),
    recordAmbiguousTriageReplySent: vi.fn(async () =>
      Object.freeze({ outcome: "recorded" as const }),
    ),
    settleUnmatchedAmbiguousTriageReplySend: vi.fn(
      async () =>
        options.unmatched ??
        Object.freeze({ outcome: "pending_second_pass" as const }),
    ),
  };
  const ports: SettleAmbiguousTriageReplySendsPorts = {
    reply: {
      listSentReplies: async (request) => {
        listRequests.push(request);
        return (
          pages.shift() ??
          Object.freeze({ items: [], nextCursor: null, outcome: "listed" })
        );
      },
    },
    store,
  };
  return { listRequests, ports, store };
}

const listed = (
  items: readonly SentReplyObservation[],
  nextCursor: string | null = null,
): SentReplyListOutcome =>
  Object.freeze({ items, nextCursor, outcome: "listed" });

describe("settleAmbiguousTriageReplySends", () => {
  it("settles escaped formatted replies with literal angle brackets from history without another send", async () => {
    const bodyText = "R&D uses < and >; \"quoted\" & 'literal'.";
    const observation = sent({
      bodyText:
        "R&amp;D uses &lt; and &gt;; &quot;quoted&quot; &amp; &#39;literal&#39;.<br/><br/>Sam Lee<br/>Head of Talent @ Warp",
    });
    const { ports, store, listRequests } = harness({
      due: [due({ bodyText })],
      history: [listed([observation])],
    });
    await settleAmbiguousTriageReplySends(ports, {
      now: () => now,
      deadlineAt,
      endpointBudget,
      reconcileRunId: runId,
    });
    expect(listRequests).toHaveLength(1);
    expect(store.recordAmbiguousTriageReplySent).toHaveBeenCalledOnce();
    expect(store.recordAmbiguousTriageReplySent).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveredBodyText: `${bodyText}\n\nSam Lee\nHead of Talent @ Warp`,
        providerEmailId: observation.emailId,
        providerThreadId: threadId,
        sendId: due().sendId,
      }),
    );
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });

  it("stops all rows if admission throws", async () => {
    const { ports, store, listRequests } = harness({
      due: [due(), due({ sendId: "other" })],
    });
    store.admitTriageReplyHistoryRead.mockRejectedValue(
      new Error("quota unavailable"),
    );
    expect(
      await settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      }),
    ).toMatchObject({ deferred: 1, rowFailures: 1, stopReason: "row_failure" });
    expect(listRequests).toHaveLength(0);
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });
  it("does not read after the deadline expires while admission waits", async () => {
    let clock = now;
    const { ports, store, listRequests } = harness();
    store.admitTriageReplyHistoryRead.mockImplementation(async () => {
      clock = deadlineAt;
      return { outcome: "admitted" };
    });
    expect(
      await settleAmbiguousTriageReplySends(ports, {
        now: () => clock,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      }),
    ).toMatchObject({ deferred: 1 });
    expect(listRequests).toHaveLength(0);
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });
  it("rechecks caller cancellation after admission without issuing HTTP", async () => {
    let proceed = true;
    const { ports, store, listRequests } = harness();
    store.admitTriageReplyHistoryRead.mockImplementation(async () => {
      proceed = false;
      return { outcome: "admitted" };
    });
    await settleAmbiguousTriageReplySends(ports, {
      now: () => now,
      deadlineAt,
      endpointBudget,
      reconcileRunId: runId,
      shouldContinue: () => proceed,
    });
    expect(listRequests).toHaveLength(0);
  });
  it("does not admit a page or settle absence after an already expired deadline", async () => {
    const { ports, store, listRequests } = harness();
    await settleAmbiguousTriageReplySends(ports, {
      now: () => deadlineAt,
      deadlineAt,
      endpointBudget,
      reconcileRunId: runId,
    });
    expect(store.admitTriageReplyHistoryRead).not.toHaveBeenCalled();
    expect(listRequests).toHaveLength(0);
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });
  it("discards a completed read when its await exhausted the run deadline", async () => {
    let clock = now;
    const { ports, store } = harness();
    const scoped: SettleAmbiguousTriageReplySendsPorts = {
      ...ports,
      reply: {
        listSentReplies: async () => {
          clock = deadlineAt;
          return listed([]);
        },
      },
    };
    expect(
      await settleAmbiguousTriageReplySends(scoped, {
        now: () => clock,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      }),
    ).toMatchObject({ deferred: 1 });
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });
  it("never settles an early match when a later page loses admission", async () => {
    const { ports, store, listRequests } = harness({
      history: [listed([sent()], "next")],
      due: [due(), due({ sendId: "other" })],
    });
    store.admitTriageReplyHistoryRead
      .mockResolvedValueOnce({ outcome: "admitted" })
      .mockResolvedValue({ outcome: "deferred", retryAt: deadlineAt });
    expect(
      await settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      }),
    ).toMatchObject({ deferred: 2, recorded: 0 });
    expect(listRequests).toHaveLength(1);
    expect(store.recordAmbiguousTriageReplySent).not.toHaveBeenCalled();
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });
  // A real quota limiter answers `Retry-After: 2592000`. The shared row is the
  // one no committed page clears, so guidance past the horizon is bounded on
  // the way in rather than stalling both lanes until someone edits the row.
  it.each([null, 172800000, 9007199254740000])(
    "persists response-clock cooldown %s within the horizon and stops the rest",
    async (delay) => {
      let clock = now;
      const { ports, store, listRequests } = harness({
        history: [{ outcome: "rate_limited", retryAfterMs: delay }],
        due: [due(), due({ sendId: "other" })],
      });
      const read = ports.reply.listSentReplies;
      const scoped: SettleAmbiguousTriageReplySendsPorts = {
        ...ports,
        reply: {
          listSentReplies: async (request) => {
            clock = new Date(now.valueOf() + 70000);
            return read(request);
          },
        },
      };
      expect(
        await settleAmbiguousTriageReplySends(scoped, {
          now: () => clock,
          deadlineAt,
          endpointBudget,
          reconcileRunId: runId,
        }),
      ).toMatchObject({
        deferred: 1,
        historyUnavailable: 1,
        stopReason: "provider_cooldown",
      });
      expect(store.recordTriageReplyHistoryCooldown).toHaveBeenCalledWith({
        sendId: due().sendId,
        retryAt: new Date(
          Math.min(
            clock.valueOf() + (delay ?? 60000),
            clock.valueOf() + sendingHistoryMaximumCooldownMs,
          ),
        ),
      });
      expect(listRequests).toHaveLength(1);
      expect(
        store.settleUnmatchedAmbiguousTriageReplySend,
      ).not.toHaveBeenCalled();
    },
  );
  it("does not continue or count absence if recording the429 cooldown fails", async () => {
    const { ports, store, listRequests } = harness({
      history: [{ outcome: "rate_limited", retryAfterMs: 60000 }],
      due: [due(), due({ sendId: "other" })],
    });
    store.recordTriageReplyHistoryCooldown.mockRejectedValue(
      new Error("database unavailable"),
    );
    expect(
      await settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      }),
    ).toMatchObject({
      deferred: 1,
      historyUnavailable: 1,
      rowFailures: 1,
      stopReason: "row_failure",
    });
    expect(listRequests).toHaveLength(1);
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });
  it("admits every physical page with exact send scope before reading it", async () => {
    const { ports, store, listRequests } = harness({
      history: [listed([], "next"), listed([sent()])],
    });
    const read = ports.reply.listSentReplies;
    const guarded: SettleAmbiguousTriageReplySendsPorts = {
      ...ports,
      reply: {
        listSentReplies: async (request) => {
          expect(store.admitTriageReplyHistoryRead).toHaveBeenCalledTimes(
            listRequests.length + 1,
          );
          return read(request);
        },
      },
    };
    await settleAmbiguousTriageReplySends(guarded, {
      now: () => now,
      deadlineAt,
      endpointBudget,
      reconcileRunId: runId,
    });
    expect(store.admitTriageReplyHistoryRead).toHaveBeenCalledTimes(2);
    // The database judges the wait on the shared budget row against its own
    // clock, so it is sent the budget still left, never this worker's deadline.
    expect(store.admitTriageReplyHistoryRead).toHaveBeenCalledWith({
      sendId: due().sendId,
      mailboxAddress: due().mailboxAddress,
      threadId,
      budgetMs: deadlineAt.valueOf() - now.valueOf(),
    });
  });

  it("sends the budget left rather than a wall-clock deadline", async () => {
    let clock = new Date(now.valueOf() + 25_000);
    const { ports, store } = harness();
    const scoped: SettleAmbiguousTriageReplySendsPorts = {
      ...ports,
      reply: {
        listSentReplies: async () => {
          clock = new Date(clock.valueOf() + 5_000);
          return listed([], "next");
        },
      },
    };
    await settleAmbiguousTriageReplySends(scoped, {
      now: () => clock,
      deadlineAt,
      endpointBudget: 2,
      reconcileRunId: runId,
    });
    expect(
      store.admitTriageReplyHistoryRead.mock.calls.map(
        ([request]) => request.budgetMs,
      ),
    ).toStrictEqual([35_000, 30_000]);
  });

  it("skips one send whose admission is refused and settles the next", async () => {
    const { ports, store, listRequests } = harness({
      due: [due(), due({ sendId: "other" })],
    });
    store.admitTriageReplyHistoryRead.mockResolvedValueOnce({
      outcome: "unavailable",
    });
    expect(
      await settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      }),
    ).toMatchObject({
      admissionRefused: 1,
      deferred: 0,
      pendingSecondPass: 1,
      stopReason: null,
    });
    expect(listRequests).toHaveLength(1);
    expect(store.settleUnmatchedAmbiguousTriageReplySend).toHaveBeenCalledTimes(
      1,
    );
  });

  it("ends the pass when the run budget elapsed inside the database", async () => {
    const { ports, store, listRequests } = harness({
      due: [due(), due({ sendId: "other" })],
    });
    store.admitTriageReplyHistoryRead.mockResolvedValue({ outcome: "expired" });
    expect(
      await settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      }),
    ).toMatchObject({
      admissionRefused: 0,
      deferred: 2,
      stopReason: "deadline",
    });
    expect(listRequests).toHaveLength(0);
    expect(store.admitTriageReplyHistoryRead).toHaveBeenCalledTimes(1);
  });

  it("spends no more of the shared window than its reserved slice", async () => {
    const { ports, store } = harness({
      due: Array.from({ length: 4 }, (_value, index) =>
        due({ sendId: `77777777-7777-4777-8777-77777777777${index}` }),
      ),
    });
    expect(
      await settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        deadlineAt,
        endpointBudget: 2,
        reconcileRunId: runId,
      }),
    ).toMatchObject({
      deferred: 2,
      endpointCalls: 2,
      pendingSecondPass: 2,
      stopReason: "budget_spent",
    });
    expect(store.admitTriageReplyHistoryRead).toHaveBeenCalledTimes(2);
  });

  it("names the other lane holding the window, not its own slice", async () => {
    const { ports, store } = harness({
      due: [due(), due({ sendId: "other" })],
    });
    const retryAt = new Date(now.valueOf() + 45_000);
    store.admitTriageReplyHistoryRead.mockResolvedValue({
      outcome: "deferred",
      retryAt,
    });
    expect(
      await settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      }),
    ).toMatchObject({
      deferred: 2,
      endpointCalls: 0,
      retryAt,
      stopReason: "window_held",
    });
  });

  it.each([0, -1, 1.5, Number.NaN])(
    "refuses an unusable endpoint budget %s",
    async (budget) => {
      const { ports, store } = harness();
      await expect(
        settleAmbiguousTriageReplySends(ports, {
          now: () => now,
          deadlineAt,
          endpointBudget: budget,
          reconcileRunId: runId,
        }),
      ).rejects.toThrow("invalid_history_endpoint_budget");
      expect(store.listAmbiguousTriageReplySendsDue).not.toHaveBeenCalled();
    },
  );
  // A connection-scoped refusal ends the pass; a send-scoped one skips that
  // send. Conflating them let one row the listing keeps offering, but the
  // admission never accepts, block every row behind it on every run.
  it.each([
    {
      admissions: 1,
      expected: { admissionRefused: 0, deferred: 2, stopReason: "window_held" },
      name: "the shared window is held",
      outcome: { outcome: "deferred", retryAt: deadlineAt } as const,
    },
    {
      admissions: 2,
      expected: {
        admissionRefused: 2,
        deferred: 0,
        stopReason: null,
      },
      name: "this send alone is refused",
      outcome: { outcome: "unavailable" } as const,
    },
  ])(
    "records no absence evidence when $name",
    async ({ admissions, expected, outcome }) => {
      const { ports, store, listRequests } = harness({
        due: [due(), due({ sendId: "other" })],
      });
      store.admitTriageReplyHistoryRead.mockResolvedValue(outcome);
      const result = await settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        deadlineAt,
        endpointBudget,
        reconcileRunId: runId,
      });
      expect(result).toMatchObject({
        ...expected,
        pendingSecondPass: 0,
        failedLost: 0,
      });
      expect(listRequests).toHaveLength(0);
      expect(store.admitTriageReplyHistoryRead).toHaveBeenCalledTimes(
        admissions,
      );
      expect(
        store.settleUnmatchedAmbiguousTriageReplySend,
      ).not.toHaveBeenCalled();
    },
  );
  it("records the one email matching thread, subject, text and window", async () => {
    const { listRequests, ports, store } = harness({
      history: [
        listed([
          sent({ emailId: "other-thread", threadId: "another-thread" }),
          sent({ emailId: "other-subject", subject: "Re: Something else" }),
          sent({ emailId: "other-text", bodyText: "Different words" }),
          sent({ emailId: "too-early", createdAt: "2026-09-17T11:50:00.000Z" }),
          sent({ emailId: "other-mailbox", mailboxAddress: "x@warp.example" }),
          sent(),
        ]),
      ],
    });

    await expect(
      settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ listed: 1, recorded: 1, pendingSecondPass: 0 });

    expect(store.recordAmbiguousTriageReplySent).toHaveBeenCalledWith({
      deliveredBodyText:
        "Happy to share more about the team.\n\nSam Lee\nHead of Talent @ Warp",
      providerEmailId: "0199a1b2-0000-7000-8000-000000000002",
      providerThreadId: threadId,
      sendId: due().sendId,
      sentAt: new Date("2026-09-17T12:00:05.000Z"),
    });
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
    expect(listRequests[0]).toStrictEqual({
      createdFrom: new Date("2026-09-17T11:58:00.000Z"),
      createdThrough: new Date("2026-09-17T12:32:00.000Z"),
      cursor: null,
      mailboxAddress: "sam@warp-talent.example",
      threadId,
    });
    expect(store.listAmbiguousTriageReplySendsDue).toHaveBeenCalledWith({
      limit: 50,
      now,
    });
  });

  it("matches and records an intro verbatim without another sender closing", async () => {
    const introBody =
      "Hi Dana,\nBook here: https://cal.example/intro\nLooking forward to it, Sam";
    const intro = due({ bodyText: introBody, isIntro: true });
    const { ports, store } = harness({
      due: [intro],
      history: [listed([sent({ bodyText: introBody })])],
    });

    await expect(
      settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ recorded: 1 });
    expect(store.recordAmbiguousTriageReplySent).toHaveBeenCalledWith(
      expect.objectContaining({ deliveredBodyText: introBody }),
    );
  });

  it("follows pages to the end before deciding", async () => {
    const { listRequests, ports, store } = harness({
      history: [listed([], "cursor-2"), listed([sent()])],
    });

    await settleAmbiguousTriageReplySends(ports, {
      now: () => now,
      reconcileRunId: runId,
      deadlineAt,
      endpointBudget,
    });

    expect(listRequests.map((request) => request.cursor)).toStrictEqual([
      null,
      "cursor-2",
    ]);
    expect(store.recordAmbiguousTriageReplySent).toHaveBeenCalledTimes(1);
  });

  it("counts a pass without a match, and the database fails the second", async () => {
    const first = harness();
    await expect(
      settleAmbiguousTriageReplySends(first.ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ failedLost: 0, pendingSecondPass: 1 });
    expect(
      first.store.settleUnmatchedAmbiguousTriageReplySend,
    ).toHaveBeenCalledWith({
      now,
      reconcileRunId: runId,
      sendId: due().sendId,
    });

    const second = harness({
      due: [due({ reconcilePassCount: 1 })],
      unmatched: { errorCode: "provider_lost_no_evidence", outcome: "failed" },
    });
    await expect(
      settleAmbiguousTriageReplySends(second.ports, {
        now: () => now,
        reconcileRunId: "99999999-9999-4999-8999-999999999999",
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ failedLost: 1, pendingSecondPass: 0 });
    expect(second.store.recordAmbiguousTriageReplySent).not.toHaveBeenCalled();
  });

  it.each([
    [
      "quoted history below the reply",
      sent({
        bodyText:
          "Happy to share more about the team.\n\nSam Lee\nHead of Talent @ Warp\n\nOn Tue, the candidate wrote:\n> Tell me more",
      }),
    ],
    [
      "a signature the mailbox added",
      sent({
        bodyText:
          "Happy to share more about the team.\n\nSam Lee\nHead of Talent @ Warp\n--\nSent from Warp",
      }),
    ],
    ["an added Re: prefix", sent({ subject: "Re: Re: A Staff role at Warp" })],
    [
      "an item without a thread identifier",
      sent({ threadId: null, subject: "Other" }),
    ],
  ])(
    "keeps the send ambiguous and counts no pass for %s",
    async (_name, item) => {
      const { ports, store } = harness({ history: [listed([item])] });

      await expect(
        settleAmbiguousTriageReplySends(ports, {
          now: () => now,
          reconcileRunId: runId,
          deadlineAt,
          endpointBudget,
        }),
      ).resolves.toMatchObject({
        inconclusiveEvidence: 1,
        pendingSecondPass: 0,
        recorded: 0,
      });
      expect(
        store.settleUnmatchedAmbiguousTriageReplySend,
      ).not.toHaveBeenCalled();
      expect(store.recordAmbiguousTriageReplySent).not.toHaveBeenCalled();
    },
  );

  it("counts a pass when the mailbox sent nothing into the thread inside the window", async () => {
    const { ports, store } = harness({
      history: [
        listed([
          sent({ threadId: "another-thread" }),
          sent({ mailboxAddress: "other@warp-talent.example" }),
          sent({ createdAt: "2026-09-17T11:50:00.000Z" }),
        ]),
      ],
    });

    await expect(
      settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ inconclusiveEvidence: 0, pendingSecondPass: 1 });
    expect(store.settleUnmatchedAmbiguousTriageReplySend).toHaveBeenCalledTimes(
      1,
    );
  });

  it.each([
    ["an unreadable listing", [{ outcome: "unavailable" as const }]],
    [
      "history longer than the page budget",
      Array.from({ length: 6 }, (_value, index) =>
        listed([], `cursor-${index}`),
      ),
    ],
  ])("counts no pass for %s", async (_name, history) => {
    const { ports, store } = harness({ history });

    await expect(
      settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ historyUnavailable: 1 });
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
    expect(store.recordAmbiguousTriageReplySent).not.toHaveBeenCalled();
  });

  it("records nothing and counts no pass when two emails match", async () => {
    const { ports, store } = harness({
      history: [listed([sent(), sent({ emailId: "second" })])],
    });

    await expect(
      settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ duplicateEvidence: 1 });
    expect(store.recordAmbiguousTriageReplySent).not.toHaveBeenCalled();
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });

  it("skips a send whose thread is not bound to the provider yet", async () => {
    const { listRequests, ports, store } = harness({
      due: [due({ expectedProviderThreadId: null })],
    });

    await expect(
      settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ threadUnbound: 1 });
    expect(listRequests).toHaveLength(0);
    expect(
      store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
  });

  it("bounds the batch at fifty, stops when the budget is spent and isolates a failing row", async () => {
    const rows = Array.from({ length: 3 }, (_value, index) =>
      due({ sendId: `77777777-7777-4777-8777-77777777777${index}` }),
    );
    const { ports, store } = harness({ due: rows });
    store.settleUnmatchedAmbiguousTriageReplySend.mockRejectedValueOnce(
      new Error("database unavailable"),
    );
    await expect(
      settleAmbiguousTriageReplySends(ports, {
        limit: 500,
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
        shouldContinue: () =>
          store.settleUnmatchedAmbiguousTriageReplySend.mock.calls.length < 2,
      }),
    ).resolves.toMatchObject({
      deferred: 1,
      listed: 3,
      pendingSecondPass: 1,
      rowFailures: 1,
    });
    expect(store.listAmbiguousTriageReplySendsDue).toHaveBeenCalledWith({
      limit: 50,
      now,
    });
  });

  /**
   * A live Instantly run on 2026-09-17 proved that a reply submitted to
   * `POST /api/v2/emails/reply` as `body.text` is stored only as `body.html`,
   * re-wrapped as a whole document with the subject in `<title>` and the
   * submitted blank lines flattened to one space. Before the shared
   * normalisation this matched nothing, so an ambiguous send stayed ambiguous
   * with its task open and was re-listed on every reconcile run.
   */
  const wrappedByInstantly = (body: string) => `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <title>Re: A Staff role at Warp</title>
  </head>
  <body>
  ${body}</body>
</html>`;

  it("records the reply Instantly re-wrapped as a whole HTML document", async () => {
    const { ports, store } = harness({
      history: [
        listed([
          sent({
            bodyText: wrappedByInstantly(
              "Happy to share more about the team. Sam Lee Head of Talent @ Warp",
            ),
          }),
        ]),
      ],
    });

    await expect(
      settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ inconclusiveEvidence: 0, recorded: 1 });
    expect(store.recordAmbiguousTriageReplySent).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveredBodyText:
          "Happy to share more about the team.\n\nSam Lee\nHead of Talent @ Warp",
      }),
    );
  });

  it("leaves a differently worded reply in that wrapper unmatched", async () => {
    const { ports, store } = harness({
      history: [
        listed([
          sent({
            bodyText: wrappedByInstantly(
              "Happy to share more about the role. Sam Lee Head of Talent @ Warp",
            ),
          }),
        ]),
      ],
    });

    await expect(
      settleAmbiguousTriageReplySends(ports, {
        now: () => now,
        reconcileRunId: runId,
        deadlineAt,
        endpointBudget,
      }),
    ).resolves.toMatchObject({ inconclusiveEvidence: 1, recorded: 0 });
    expect(store.recordAmbiguousTriageReplySent).not.toHaveBeenCalled();
  });
});

describe("recoverStuckTriageReplySends", () => {
  const stuck = (index: number, status: "claimed" | "queued") =>
    Object.freeze({
      candidacyId: "11111111-1111-4111-8111-111111111111",
      companyId: "33333333-3333-4333-8333-333333333333",
      createdAt: "2026-09-17T11:00:00.000Z",
      leaseExpiresAt: status === "claimed" ? "2026-09-17T11:02:00.000Z" : null,
      outboxEventId: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${index}`,
      roleId: "66666666-6666-4666-8666-666666666666",
      sendId: `77777777-7777-4777-8777-77777777777${index}`,
      status,
    });

  function recovery(claims: readonly string[]) {
    const replyToEmail = vi.fn(async () =>
      Object.freeze({
        emailId: "0199a1b2-0000-7000-8000-000000000002",
        messageId: "<m@warp-talent.example>",
        outcome: "accepted" as const,
        threadId,
      }),
    );
    const store = {
      claimTriageReplySend: vi.fn(async ({ sendId }: { sendId: string }) => {
        const outcome = claims[Number(sendId.at(-1))];
        if (outcome === "claimed") {
          return Object.freeze({
            claim: Object.freeze({
              ...due(),
              candidacyId: "11111111-1111-4111-8111-111111111111",
              claimToken: "22222222-2222-4222-8222-222222222222",
              companyId: "33333333-3333-4333-8333-333333333333",
              conversationId: "44444444-4444-4444-8444-444444444444",
              isIntro: false,
              leaseExpiresAt: "2026-09-17T12:32:00.000Z",
              replyToExternalEmailId: "0199a1b2-0000-7000-8000-000000000001",
              roleId: "66666666-6666-4666-8666-666666666666",
              sendId,
            }),
            outcome: "claimed" as const,
          });
        }
        if (outcome === "throw") throw new Error("database unavailable");
        return Object.freeze({ outcome: "stale" as const });
      }),
      listTriageReplySendsDue: vi.fn(async () =>
        claims.map((_claim, index) =>
          stuck(index, index % 2 === 0 ? "queued" : "claimed"),
        ),
      ),
      recordTriageReplySent: vi.fn(async () =>
        Object.freeze({ outcome: "recorded" as const }),
      ),
      settleTriageReplySend: vi.fn(async () =>
        Object.freeze({ outcome: "settled" as const }),
      ),
    };
    const idempotency = {
      claim: vi.fn(async () => Object.freeze({ outcome: "claimed" as const })),
      complete: vi.fn(async () => undefined),
      fail: vi.fn(async () => undefined),
      markAmbiguous: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    };
    return {
      ports: { idempotency, now: () => now, reply: { replyToEmail }, store },
      replyToEmail,
      store,
    };
  }

  it("recovery honors the exact-send restriction before claiming unrelated queued rows", async () => {
    const { ports, replyToEmail, store } = recovery(["claimed", "claimed"]);
    const target = stuck(0, "queued").sendId;
    const guarded = {
      ...ports,
      reply: {
        ...ports.reply,
        canDispatch: (sendId: string) => sendId === target,
      },
    };
    await expect(recoverStuckTriageReplySends(guarded)).resolves.toMatchObject({
      outcomes: { sent: 1, not_enabled: 1 },
      rowFailures: 0,
    });
    expect(store.claimTriageReplySend).toHaveBeenCalledTimes(1);
    expect(store.claimTriageReplySend).toHaveBeenCalledWith({
      sendId: target,
      now,
    });
    expect(replyToEmail).toHaveBeenCalledTimes(1);
  });
  it("drives each stuck send through the worker's claim, sending only what it claims", async () => {
    const { ports, replyToEmail, store } = recovery([
      "claimed",
      "stale",
      "throw",
    ]);

    await expect(recoverStuckTriageReplySends(ports)).resolves.toStrictEqual({
      deferred: 0,
      listed: 3,
      outcomes: { sent: 1, stale: 1 },
      rowFailures: 1,
    });
    expect(store.listTriageReplySendsDue).toHaveBeenCalledWith({
      limit: 50,
      now,
    });
    expect(replyToEmail).toHaveBeenCalledTimes(1);
  });

  it("caps the batch at fifty and stops once the budget is spent", async () => {
    const { ports, replyToEmail } = recovery(["claimed", "claimed"]);

    await expect(
      recoverStuckTriageReplySends(ports, {
        limit: 100,
        shouldContinue: () => false,
      }),
    ).resolves.toMatchObject({ deferred: 2, listed: 2 });
    expect(ports.store.listTriageReplySendsDue).toHaveBeenCalledWith({
      limit: 50,
      now,
    });
    expect(replyToEmail).not.toHaveBeenCalled();
  });
});
