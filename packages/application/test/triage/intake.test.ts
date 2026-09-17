import { describe, expect, it, vi } from "vitest";

import {
  acceptDueReplyHandoffs,
  acceptReplyHandoff,
  replyHandoffDueForTriageBatchLimit,
  type AcceptReplyHandoffCommand,
  type AcceptReplyHandoffOutcome,
  type ReplyHandoffDueForTriage,
} from "../../src/index.ts";

const now = new Date("2026-09-17T09:00:00.000Z");
const messageIds = [
  "00000000-0000-4000-8000-000000000a01",
  "00000000-0000-4000-8000-000000000a02",
  "00000000-0000-4000-8000-000000000a03",
] as const;
const correlationIds = [
  "00000000-0000-4000-8000-000000000c01",
  "00000000-0000-4000-8000-000000000c02",
  "00000000-0000-4000-8000-000000000c03",
] as const;

function outcome(
  overrides: Partial<AcceptReplyHandoffOutcome> = {},
): AcceptReplyHandoffOutcome {
  return {
    acknowledgement: "accepted",
    classificationState: "not_enabled",
    dispatchGeneration: 1,
    outcome: "accepted",
    ...overrides,
  };
}

function ports(
  due: readonly ReplyHandoffDueForTriage[],
  accept: (command: AcceptReplyHandoffCommand) => AcceptReplyHandoffOutcome,
) {
  let next = 0;
  return {
    due: {
      listReplyHandoffsDueForTriage: vi.fn().mockResolvedValue(due),
    },
    newCorrelationId: vi.fn(() => correlationIds[next++]!),
    now: vi.fn(() => now),
    store: {
      acceptReplyHandoff: vi.fn(async (command: AcceptReplyHandoffCommand) =>
        accept(command),
      ),
    },
  };
}

describe("acceptReplyHandoff", () => {
  it("passes the exact generation and gate to the store and returns its answer", async () => {
    const store = {
      acceptReplyHandoff: vi.fn().mockResolvedValue(
        outcome({
          acknowledgement: "stale_generation",
          dispatchGeneration: 2,
          outcome: "already_accepted",
        }),
      ),
    };
    const command = {
      classifierEnabled: true,
      correlationId: correlationIds[0],
      dispatchGeneration: 2,
      messageId: messageIds[0],
      now,
    };

    await expect(acceptReplyHandoff({ store }, command)).resolves.toEqual(
      outcome({
        acknowledgement: "stale_generation",
        dispatchGeneration: 2,
        outcome: "already_accepted",
      }),
    );
    expect(store.acceptReplyHandoff).toHaveBeenCalledExactlyOnceWith(command);
  });
});

describe("acceptDueReplyHandoffs", () => {
  it("accepts each due row in its own call with its published generation", async () => {
    const fakes = ports(
      [
        { dispatchGeneration: 3, messageId: messageIds[0] },
        { dispatchGeneration: null, messageId: messageIds[1] },
      ],
      (command) =>
        command.dispatchGeneration === null
          ? outcome({
              acknowledgement: "stale_generation",
              dispatchGeneration: null,
            })
          : outcome({ dispatchGeneration: command.dispatchGeneration }),
    );

    const result = await acceptDueReplyHandoffs(fakes, {
      classifierEnabled: false,
    });

    expect(fakes.due.listReplyHandoffsDueForTriage).toHaveBeenCalledWith({
      limit: replyHandoffDueForTriageBatchLimit,
      now,
    });
    expect(fakes.store.acceptReplyHandoff.mock.calls).toEqual([
      [
        {
          classifierEnabled: false,
          correlationId: correlationIds[0],
          dispatchGeneration: 3,
          messageId: messageIds[0],
          now,
        },
      ],
      [
        {
          classifierEnabled: false,
          correlationId: correlationIds[1],
          dispatchGeneration: null,
          messageId: messageIds[1],
          now,
        },
      ],
    ]);
    expect(result).toEqual({
      acknowledgement: {
        accepted: 1,
        already_accepted: 0,
        not_found: 0,
        stale_generation: 1,
      },
      attemptedMessageIds: [messageIds[0], messageIds[1]],
      deferred: 0,
      failed: 0,
      outcome: { accepted: 2, already_accepted: 0, not_found: 0 },
      scanned: 2,
    });
  });

  it("never runs two acceptances at once", async () => {
    let inFlight = 0;
    let peak = 0;
    const fakes = ports(
      messageIds.map((messageId) => ({ dispatchGeneration: 1, messageId })),
      () => outcome(),
    );
    fakes.store.acceptReplyHandoff.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return outcome();
    });

    await acceptDueReplyHandoffs(fakes, { classifierEnabled: true });

    expect(peak).toBe(1);
    expect(fakes.store.acceptReplyHandoff).toHaveBeenCalledTimes(3);
  });

  it("skips rows the caller already attempted", async () => {
    const fakes = ports(
      messageIds.map((messageId) => ({ dispatchGeneration: 1, messageId })),
      () => outcome(),
    );

    const result = await acceptDueReplyHandoffs(fakes, {
      classifierEnabled: false,
      excludeMessageIds: new Set([messageIds[0], messageIds[2]]),
    });

    expect(fakes.store.acceptReplyHandoff).toHaveBeenCalledOnce();
    expect(result.attemptedMessageIds).toEqual([messageIds[1]]);
    expect(result.scanned).toBe(3);
  });

  it("counts a failing row and keeps accepting the rows behind it", async () => {
    const fakes = ports(
      messageIds.map((messageId) => ({ dispatchGeneration: 1, messageId })),
      () => outcome(),
    );
    fakes.store.acceptReplyHandoff.mockRejectedValueOnce(
      new Error("Triage intake database unavailable."),
    );

    const result = await acceptDueReplyHandoffs(fakes, {
      classifierEnabled: false,
    });

    expect(
      fakes.store.acceptReplyHandoff.mock.calls.map(([c]) => c.messageId),
    ).toEqual([...messageIds]);
    expect(result).toEqual({
      acknowledgement: {
        accepted: 2,
        already_accepted: 0,
        not_found: 0,
        stale_generation: 0,
      },
      attemptedMessageIds: [...messageIds],
      deferred: 0,
      failed: 1,
      outcome: { accepted: 2, already_accepted: 0, not_found: 0 },
      scanned: 3,
    });
  });

  it("stops between rows once the caller's budget is spent and defers the rest", async () => {
    const fakes = ports(
      messageIds.map((messageId) => ({ dispatchGeneration: 1, messageId })),
      () => outcome(),
    );
    const budget = [true, false, true];
    const shouldContinue = vi.fn(() => budget.shift() ?? true);

    const result = await acceptDueReplyHandoffs(fakes, {
      classifierEnabled: false,
      shouldContinue,
    });

    expect(fakes.store.acceptReplyHandoff).toHaveBeenCalledOnce();
    expect(result).toEqual({
      acknowledgement: {
        accepted: 1,
        already_accepted: 0,
        not_found: 0,
        stale_generation: 0,
      },
      attemptedMessageIds: [messageIds[0]],
      deferred: 2,
      failed: 0,
      outcome: { accepted: 1, already_accepted: 0, not_found: 0 },
      scanned: 3,
    });
  });

  it.each([0, 51, 1.5])(
    "refuses a limit of %s before listing",
    async (limit) => {
      const fakes = ports([], () => outcome());

      await expect(
        acceptDueReplyHandoffs(fakes, { classifierEnabled: false, limit }),
      ).rejects.toThrow("reply_handoff_due_invalid_limit");
      expect(fakes.due.listReplyHandoffsDueForTriage).not.toHaveBeenCalled();
    },
  );
});
