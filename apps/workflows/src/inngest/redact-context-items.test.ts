// @vitest-environment node
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { inngestCheckpoints } from "../test/inngest-checkpoints";
import {
  contextRetentionDeadlineMilliseconds,
  contextRetentionItemBatchSize,
  contextRetentionMaximumCalls,
  contextRetentionRecordBatchSize,
  createRedactContextItems,
} from "./redact-context-items";

const correlationId = "99999999-9999-4999-8999-999999999999";

const idle = {
  processed: {
    outcome: "processed",
    completedCount: 0,
    itemCount: 0,
    purgedCount: 0,
    hasMore: false,
  },
  redacted: {
    outcome: "redacted",
    datedCount: 0,
    clearedCount: 0,
    redactedCount: 0,
    hasMore: false,
  },
  deleted: {
    outcome: "deleted",
    receivingItemCount: 0,
    refusalCount: 0,
    callCount: 0,
    idempotencyRecordCount: 0,
    authorizationRequestCount: 0,
    questionTextCount: 0,
    hasMore: false,
  },
} as const;

function setup(clock: () => number = () => 0) {
  const processContextDeletionRequests = vi
    .fn()
    .mockResolvedValue(idle.processed);
  const redactExpiredContextItems = vi.fn().mockResolvedValue(idle.redacted);
  const deleteExpiredContextRecords = vi.fn().mockResolvedValue(idle.deleted);
  const fn = createRedactContextItems(
    new Inngest({ id: "synthetic-context-retention", isDev: true }),
    {
      processContextDeletionRequests,
      redactExpiredContextItems,
      deleteExpiredContextRecords,
    },
    () => correlationId,
    clock,
  );
  return {
    fn,
    processContextDeletionRequests,
    redactExpiredContextItems,
    deleteExpiredContextRecords,
    run: () =>
      inngestCheckpoints({
        function: fn,
        events: [{ name: "inngest/scheduled.timer", data: {} }],
      }).run(),
  };
}

const quiet = {
  deletionRequests: {
    completedCount: 0,
    itemCount: 0,
    purgedCount: 0,
    hasMore: false,
  },
  retention: {
    datedCount: 0,
    clearedCount: 0,
    redactedCount: 0,
    hasMore: false,
  },
  expiredRecords: {
    receivingItemCount: 0,
    refusalCount: 0,
    callCount: 0,
    idempotencyRecordCount: 0,
    authorizationRequestCount: 0,
    questionTextCount: 0,
    hasMore: false,
  },
};

describe("redact context items", () => {
  it("declares one serialized job every five minutes, with retries and no failure handler", () => {
    const { fn } = setup();
    expect(fn.opts).toMatchObject({
      id: "redact-context-items-v1",
      name: "Redact client context past retention and on request",
      concurrency: 1,
      retries: 3,
      triggers: [{ cron: "*/5 * * * *" }],
    });
    expect(fn.opts).not.toHaveProperty("onFailure");
  });

  it("names its batch sizes and ceilings", () => {
    expect(contextRetentionItemBatchSize).toBe(10);
    expect(contextRetentionRecordBatchSize).toBe(500);
    expect(contextRetentionMaximumCalls).toBe(30);
    expect(contextRetentionDeadlineMilliseconds).toBe(120_000);
  });

  it("calls the three doors once each when nothing is waiting, and changes nothing the second time", async () => {
    const test = setup();
    for (let pass = 0; pass < 2; pass += 1)
      expect(await test.run()).toEqual({ result: quiet, error: undefined });
    expect(test.processContextDeletionRequests).toHaveBeenCalledTimes(2);
    expect(test.processContextDeletionRequests).toHaveBeenCalledWith({
      limit: 10,
      correlationId,
    });
    expect(test.redactExpiredContextItems).toHaveBeenCalledWith({
      limit: 10,
      correlationId,
    });
    expect(test.deleteExpiredContextRecords).toHaveBeenCalledWith({
      limit: 500,
      correlationId,
    });
  });

  it("runs with nothing in its dependencies that mentions MCP Connect", () => {
    const { fn } = setup();
    expect(JSON.stringify(fn.opts)).not.toMatch(/mcp/iu);
  });

  it("drains deletion requests until the door says nothing is left, summing the counts", async () => {
    const test = setup();
    test.processContextDeletionRequests
      .mockResolvedValueOnce({
        outcome: "processed",
        completedCount: 0,
        itemCount: 10,
        purgedCount: 0,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        outcome: "processed",
        completedCount: 1,
        itemCount: 4,
        purgedCount: 0,
        hasMore: false,
      });
    const { result } = await test.run();
    expect(result).toMatchObject({
      deletionRequests: { completedCount: 1, itemCount: 14, hasMore: false },
    });
    expect(test.processContextDeletionRequests).toHaveBeenCalledTimes(2);
  });

  it("drains retention until the door says nothing is left", async () => {
    const test = setup();
    test.redactExpiredContextItems
      .mockResolvedValueOnce({
        outcome: "redacted",
        datedCount: 250,
        clearedCount: 0,
        redactedCount: 10,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        outcome: "redacted",
        datedCount: 0,
        clearedCount: 3,
        redactedCount: 2,
        hasMore: false,
      });
    const { result } = await test.run();
    expect(result).toMatchObject({
      retention: {
        datedCount: 250,
        clearedCount: 3,
        redactedCount: 12,
        hasMore: false,
      },
    });
  });

  it("drains the sweep until the door says nothing is left", async () => {
    const test = setup();
    test.deleteExpiredContextRecords
      .mockResolvedValueOnce({
        outcome: "deleted",
        receivingItemCount: 1,
        refusalCount: 500,
        callCount: 500,
        idempotencyRecordCount: 2,
        authorizationRequestCount: 3,
        questionTextCount: 4,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        outcome: "deleted",
        receivingItemCount: 0,
        refusalCount: 40,
        callCount: 0,
        idempotencyRecordCount: 0,
        authorizationRequestCount: 0,
        questionTextCount: 1,
        hasMore: false,
      });
    const { result } = await test.run();
    expect(result).toMatchObject({
      expiredRecords: {
        receivingItemCount: 1,
        refusalCount: 540,
        callCount: 500,
        idempotencyRecordCount: 2,
        authorizationRequestCount: 3,
        questionTextCount: 5,
        hasMore: false,
      },
    });
  });

  it("stops after a call that changed nothing even when the door says more waits", async () => {
    const test = setup();
    test.redactExpiredContextItems.mockResolvedValue({
      outcome: "redacted",
      datedCount: 0,
      clearedCount: 0,
      redactedCount: 0,
      hasMore: true,
    });
    const { result } = await test.run();
    expect(test.redactExpiredContextItems).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ retention: { hasMore: true } });
  });

  it("counts purged items as progress, so a request of timer-redacted items drains in one tick", async () => {
    const test = setup();
    const purged = {
      outcome: "processed",
      completedCount: 0,
      itemCount: 0,
      purgedCount: 10,
      hasMore: true,
    } as const;
    test.processContextDeletionRequests
      .mockResolvedValueOnce(purged)
      .mockResolvedValueOnce(purged)
      .mockResolvedValueOnce(purged)
      .mockResolvedValueOnce({
        outcome: "processed",
        completedCount: 1,
        itemCount: 0,
        purgedCount: 4,
        hasMore: false,
      });
    const { result } = await test.run();
    expect(test.processContextDeletionRequests).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({
      deletionRequests: {
        completedCount: 1,
        itemCount: 0,
        purgedCount: 34,
        hasMore: false,
      },
    });
  });

  it("stops at the call ceiling and reports the backlog", async () => {
    const test = setup();
    test.processContextDeletionRequests.mockResolvedValue({
      outcome: "processed",
      completedCount: 0,
      itemCount: 10,
      purgedCount: 0,
      hasMore: true,
    });
    const { result } = await test.run();
    expect(test.processContextDeletionRequests).toHaveBeenCalledTimes(30);
    expect(result).toMatchObject({
      deletionRequests: { itemCount: 300, hasMore: true },
    });
  });

  it("stops at the deadline and reports the backlog", async () => {
    let tick = 0;
    const test = setup(() => {
      tick += 50_000;
      return tick;
    });
    test.deleteExpiredContextRecords.mockResolvedValue({
      ...idle.deleted,
      callCount: 500,
      hasMore: true,
    });
    const { result } = await test.run();
    expect(test.deleteExpiredContextRecords.mock.calls.length).toBeLessThan(30);
    expect(result).toMatchObject({ expiredRecords: { hasMore: true } });
  });

  it("treats a refused deletion pass as a failure and does not run the later steps", async () => {
    const test = setup();
    test.processContextDeletionRequests.mockResolvedValue({
      outcome: "invalid_request",
    });
    const outcome = await test.run();
    expect(outcome.error).toBeDefined();
    expect(outcome.result).toBeUndefined();
    expect(test.redactExpiredContextItems).not.toHaveBeenCalled();
    expect(test.deleteExpiredContextRecords).not.toHaveBeenCalled();
  });

  it("treats a refused retention pass as a failure", async () => {
    const test = setup();
    test.redactExpiredContextItems.mockResolvedValue({
      outcome: "invalid_request",
    });
    const outcome = await test.run();
    expect(outcome.error).toBeDefined();
    expect(test.deleteExpiredContextRecords).not.toHaveBeenCalled();
  });

  it("treats a refused sweep as a failure", async () => {
    const test = setup();
    test.deleteExpiredContextRecords.mockResolvedValue({
      outcome: "invalid_request",
    });
    const outcome = await test.run();
    expect(outcome.error).toBeDefined();
    expect(outcome.result).toBeUndefined();
  });

  it("lets a failed door retry without claiming the step completed", async () => {
    const test = setup();
    test.redactExpiredContextItems.mockRejectedValue(
      new Error("synthetic retention failure"),
    );
    const outcome = await test.run();
    expect(outcome.error).toBeDefined();
    expect(outcome.result).toBeUndefined();
  });

  it("returns counts and flags only, never an identifier or text", async () => {
    const test = setup();
    test.processContextDeletionRequests.mockResolvedValue({
      outcome: "processed",
      completedCount: 1,
      itemCount: 2,
      hasMore: false,
      requestId: "must-not-leave",
      title: "Kickoff with Dana at Northwind",
    });
    const { result } = await test.run();
    const text = JSON.stringify(result);
    expect(text).not.toContain("must-not-leave");
    expect(text).not.toContain("Northwind");
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
    for (const step of Object.values(result as Record<string, unknown>))
      for (const value of Object.values(step as Record<string, unknown>))
        expect(["number", "boolean"]).toContain(typeof value);
  });
});
