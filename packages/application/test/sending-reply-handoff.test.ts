import { replyHandoffRetryDelaysMs } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  acknowledgeReplyHandoff,
  dispatchReplyHandoffs,
  type PendingReplyHandoff,
  type ReplyHandoffAcknowledgementOutcome,
  type ReplyHandoffAnnouncerPort,
  type ReplyHandoffSettlement,
  type ReplyHandoffStorePort,
} from "../src/index.ts";

const now = new Date("2026-09-08T12:00:00.000Z");

function handoff(
  overrides: Partial<PendingReplyHandoff> = {},
): PendingReplyHandoff {
  return {
    candidacyId: "2b7d9e10-3f4a-4b5c-8d6e-7f8a9b0c1d2e",
    companyId: "5e0f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b",
    correlationId: "3f1a5c7e-9b2d-4a6f-8c11-0d2e4f6a8b3c",
    dispatchAttempt: 0,
    dispatchGeneration: 1,
    messageId: "9f8e7d6c-5b4a-4392-8172-635445362718",
    roleId: "b68118bf-023e-42e9-9a16-4018e7c23f26",
    ...overrides,
  };
}

type Harness = Readonly<{
  /** Every acknowledgement the subject asked for. Dispatch must ask for none. */
  acknowledgements: { dispatchGeneration: number; messageId: string }[];
  announced: PendingReplyHandoff[];
  claims: { batchSize: number }[];
  settlements: (ReplyHandoffSettlement & { now: Date })[];
  announcer: ReplyHandoffAnnouncerPort;
  store: ReplyHandoffStorePort;
}>;

function harness(
  options: Readonly<{
    acknowledgement?: ReplyHandoffAcknowledgementOutcome;
    due?: readonly PendingReplyHandoff[];
    announce?: (
      handoff: PendingReplyHandoff,
    ) => Promise<Readonly<{ ok: true } | { errorCode: string; ok: false }>>;
  }> = {},
): Harness {
  const acknowledgements: { dispatchGeneration: number; messageId: string }[] =
    [];
  const announced: PendingReplyHandoff[] = [];
  const claims: { batchSize: number }[] = [];
  const settlements: (ReplyHandoffSettlement & { now: Date })[] = [];

  return {
    acknowledgements,
    announced,
    announcer: {
      announce: async (given) => {
        announced.push(given);
        return options.announce
          ? await options.announce(given)
          : { ok: true as const };
      },
    },
    claims,
    settlements,
    store: {
      acknowledge: async ({ dispatchGeneration, messageId }) => {
        acknowledgements.push({ dispatchGeneration, messageId });
        return options.acknowledgement ?? "accepted";
      },
      claimDue: async ({ batchSize }) => {
        claims.push({ batchSize });
        return options.due ?? [];
      },
      settle: async (settlement) => {
        settlements.push(settlement);
      },
    },
  };
}

describe("dispatchReplyHandoffs", () => {
  it("announces every claimed handoff and settles each one", async () => {
    const due = [
      handoff({ messageId: "11111111-1111-4111-8111-111111111111" }),
      handoff({ messageId: "22222222-2222-4222-8222-222222222222" }),
    ];
    const test = harness({ due });

    await expect(
      dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { now },
      ),
    ).resolves.toEqual({
      announced: 2,
      claimed: 2,
      exhausted: 0,
      retryScheduled: 0,
    });

    expect(test.announced).toHaveLength(2);
    expect(test.settlements.map(({ outcome }) => outcome)).toEqual([
      "announced",
      "announced",
    ]);
  });

  it("leaves an announced handoff pending, because publication is not acceptance", async () => {
    const test = harness({ due: [handoff()] });

    await dispatchReplyHandoffs(
      { announcer: test.announcer, store: test.store },
      { now },
    );

    // Asserted positively so an empty settlement list cannot pass this by
    // iterating nothing.
    expect(test.settlements.map(({ outcome }) => outcome)).toEqual([
      "announced",
    ]);
    // The actual claim. That a settlement cannot say `accepted` is guaranteed
    // by `ReplyHandoffSettlement`'s union, not by any assertion here, so
    // restating it at runtime would prove nothing. What a type cannot prevent
    // is this function reaching for the one port method that does grant
    // acceptance, and that is what publication-is-not-acknowledgement means in
    // code: dispatch announces, and only Triage's own acknowledgement accepts.
    expect(test.acknowledgements).toEqual([]);
  });

  it("schedules a bounded retry when the announcement fails", async () => {
    const test = harness({
      announce: async () => ({ errorCode: "transport_unavailable", ok: false }),
      due: [handoff({ dispatchAttempt: 0 })],
    });

    await expect(
      dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { now },
      ),
    ).resolves.toEqual({
      announced: 0,
      claimed: 1,
      exhausted: 0,
      retryScheduled: 1,
    });

    expect(test.settlements[0]).toMatchObject({
      errorCode: "transport_unavailable",
      nextRetryAt: new Date(now.getTime() + replyHandoffRetryDelaysMs[0]!),
      outcome: "retry_scheduled",
    });
  });

  it("exhausts rather than retrying a handoff past its budget", async () => {
    const test = harness({
      announce: async () => ({ errorCode: "transport_unavailable", ok: false }),
      due: [handoff({ dispatchAttempt: 7 })],
    });

    await expect(
      dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { now },
      ),
    ).resolves.toEqual({
      announced: 0,
      claimed: 1,
      exhausted: 1,
      retryScheduled: 0,
    });

    expect(test.settlements[0]).toMatchObject({
      errorCode: "reply_handoff_attempt_budget_exhausted",
      outcome: "exhausted",
    });
  });

  it("treats a thrown announcer as an opaque failure, not a crash", async () => {
    // A thrown publisher may carry transport detail in its message. Letting it
    // escape would lose every remaining handoff in the page as well as leaking
    // the detail into whatever logs the throw.
    const test = harness({
      announce: async () => {
        throw new Error("connect ECONNREFUSED 10.0.0.5:443");
      },
      due: [
        handoff(),
        handoff({ messageId: "33333333-3333-4333-8333-333333333333" }),
      ],
    });

    await expect(
      dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { now },
      ),
    ).resolves.toMatchObject({ claimed: 2, retryScheduled: 2 });

    for (const settlement of test.settlements) {
      expect(JSON.stringify(settlement)).not.toContain("ECONNREFUSED");
      expect(settlement).toMatchObject({
        errorCode: "reply_handoff_announce_failed",
      });
    }
  });

  it("keeps going after one handoff fails so a wedged reply cannot hold the page", async () => {
    const failing = "44444444-4444-4444-8444-444444444444";
    const test = harness({
      announce: async (given) =>
        given.messageId === failing
          ? { errorCode: "transport_unavailable", ok: false }
          : { ok: true },
      due: [
        handoff({ messageId: failing }),
        handoff({ messageId: "55555555-5555-4555-8555-555555555555" }),
      ],
    });

    await expect(
      dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { now },
      ),
    ).resolves.toEqual({
      announced: 1,
      claimed: 2,
      exhausted: 0,
      retryScheduled: 1,
    });
  });

  it("settles a failure as well as a success, so nothing silently stalls", async () => {
    const test = harness({
      announce: async () => ({ errorCode: "transport_unavailable", ok: false }),
      due: [handoff()],
    });

    await dispatchReplyHandoffs(
      { announcer: test.announcer, store: test.store },
      { now },
    );

    expect(test.settlements).toHaveLength(1);
  });

  describe("bounds", () => {
    it("caps a caller's oversized batch at the domain bound", async () => {
      const test = harness();
      await dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { batchSize: 10_000, now },
      );

      expect(test.claims[0]?.batchSize).toBe(50);
    });

    it("honours a smaller caller bound", async () => {
      const test = harness();
      await dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { batchSize: 5, now },
      );

      expect(test.claims[0]?.batchSize).toBe(5);
    });

    it("uses the domain bound when the caller states none", async () => {
      const test = harness();
      await dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { now },
      );

      expect(test.claims[0]?.batchSize).toBe(50);
    });
  });

  it("counts from the settlements performed, not from the page size", async () => {
    // The tally is derived, never incremented against an expectation formed
    // before the loop ran. A mixed page is the case where the two diverge.
    const test = harness({
      announce: async (given) =>
        given.dispatchAttempt === 7
          ? { errorCode: "transport_unavailable", ok: false }
          : given.dispatchAttempt === 1
            ? { errorCode: "transport_unavailable", ok: false }
            : { ok: true },
      due: [
        handoff({ dispatchAttempt: 0 }),
        handoff({
          dispatchAttempt: 1,
          messageId: "66666666-6666-4666-8666-666666666666",
        }),
        handoff({
          dispatchAttempt: 7,
          messageId: "77777777-7777-4777-8777-777777777777",
        }),
      ],
    });

    await expect(
      dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { now },
      ),
    ).resolves.toEqual({
      announced: 1,
      claimed: 3,
      exhausted: 1,
      retryScheduled: 1,
    });
  });

  it("reports an empty page as zero work rather than as a failure", async () => {
    const test = harness({ due: [] });

    await expect(
      dispatchReplyHandoffs(
        { announcer: test.announcer, store: test.store },
        { now },
      ),
    ).resolves.toEqual({
      announced: 0,
      claimed: 0,
      exhausted: 0,
      retryScheduled: 0,
    });
    expect(test.announced).toEqual([]);
  });
});

describe("acknowledgeReplyHandoff", () => {
  const messageId = "9f8e7d6c-5b4a-4392-8172-635445362718";

  it("accepts an acknowledgement of the current generation", async () => {
    const test = harness({ acknowledgement: "accepted" });

    await expect(
      acknowledgeReplyHandoff(
        { store: test.store },
        {
          dispatchGeneration: 3,
          messageId,
          now,
          observed: { currentGeneration: 3, state: "pending" },
        },
      ),
    ).resolves.toEqual({ outcome: "accepted" });
  });

  it("refuses a stale generation before it reaches the database", async () => {
    // The store here would say `accepted` if it were called. The refusal has to
    // come from the decision, not from the store's cooperation.
    const test = harness({ acknowledgement: "accepted" });

    await expect(
      acknowledgeReplyHandoff(
        { store: test.store },
        {
          dispatchGeneration: 2,
          messageId,
          now,
          observed: { currentGeneration: 5, state: "pending" },
        },
      ),
    ).resolves.toEqual({
      outcome: "refused",
      reasonCode: "reply_handoff_generation_stale",
    });
  });

  it("refuses a second acknowledgement of an accepted handoff", async () => {
    const test = harness({ acknowledgement: "accepted" });

    await expect(
      acknowledgeReplyHandoff(
        { store: test.store },
        {
          dispatchGeneration: 3,
          messageId,
          now,
          observed: { currentGeneration: 3, state: "accepted" },
        },
      ),
    ).resolves.toEqual({
      outcome: "refused",
      reasonCode: "reply_handoff_already_accepted",
    });
  });

  describe("the database is the authority, not the caller's read", () => {
    it("refuses when the database finds the generation stale", async () => {
      // The caller's observation says current; the row says otherwise, because
      // a redispatch bumped it between the read and the write. The database
      // wins, and this is the check that actually holds under a race.
      const test = harness({ acknowledgement: "stale_generation" });

      await expect(
        acknowledgeReplyHandoff(
          { store: test.store },
          {
            dispatchGeneration: 3,
            messageId,
            now,
            observed: { currentGeneration: 3, state: "pending" },
          },
        ),
      ).resolves.toEqual({
        outcome: "refused",
        reasonCode: "reply_handoff_generation_stale",
      });
    });

    it("refuses when the database has already accepted", async () => {
      const test = harness({ acknowledgement: "already_accepted" });

      await expect(
        acknowledgeReplyHandoff(
          { store: test.store },
          {
            dispatchGeneration: 3,
            messageId,
            now,
            observed: { currentGeneration: 3, state: "pending" },
          },
        ),
      ).resolves.toEqual({
        outcome: "refused",
        reasonCode: "reply_handoff_already_accepted",
      });
    });

    it("refuses a handoff the database does not hold", async () => {
      const test = harness({ acknowledgement: "not_found" });

      await expect(
        acknowledgeReplyHandoff(
          { store: test.store },
          { dispatchGeneration: 1, messageId, now, observed: null },
        ),
      ).resolves.toEqual({
        outcome: "refused",
        reasonCode: "reply_handoff_not_found",
      });
    });
  });

  it("acknowledges without a prior read and lets the database decide", async () => {
    const test = harness({ acknowledgement: "accepted" });

    await expect(
      acknowledgeReplyHandoff(
        { store: test.store },
        { dispatchGeneration: 1, messageId, now, observed: null },
      ),
    ).resolves.toEqual({ outcome: "accepted" });
  });

  it("accepts an answer to a handoff whose redispatch budget ran out", async () => {
    const test = harness({ acknowledgement: "accepted" });

    await expect(
      acknowledgeReplyHandoff(
        { store: test.store },
        {
          dispatchGeneration: 8,
          messageId,
          now,
          observed: { currentGeneration: 8, state: "failed" },
        },
      ),
    ).resolves.toEqual({ outcome: "accepted" });
  });
});
