import { describe, expect, it, vi } from "vitest";

import { backfillReplyHandoff, recoverReplyHandoffs } from "../../src/index.ts";

const now = new Date("2026-09-09T12:00:00Z");

describe("reply handoff recovery", () => {
  it("asks the store for one bounded page and reports durable outcomes", async () => {
    const recoverDue = vi.fn().mockResolvedValue([
      {
        dispatchGeneration: 2,
        messageId: "m1",
        outcome: "queued",
        outboxEventId: "o1",
      },
      {
        dispatchGeneration: 8,
        messageId: "m2",
        outcome: "exhausted",
        outboxEventId: null,
      },
    ]);
    await expect(
      recoverReplyHandoffs(
        { recoverDue, backfill: vi.fn() },
        {
          batchSize: 500,
          now,
        },
      ),
    ).resolves.toEqual({ exhausted: 1, queued: 1, scanned: 2 });
    expect(recoverDue).toHaveBeenCalledWith({ batchSize: 50, now });
  });

  it("does no publication itself", async () => {
    const store = {
      recoverDue: vi.fn().mockResolvedValue([]),
      backfill: vi.fn(),
    };
    await recoverReplyHandoffs(store, { now });
    expect(Object.keys(store).sort()).toEqual(["backfill", "recoverDue"]);
  });

  it("rejects a non-positive page before reaching storage", async () => {
    const recoverDue = vi.fn();
    await expect(
      recoverReplyHandoffs(
        { recoverDue, backfill: vi.fn() },
        {
          batchSize: 0,
          now,
        },
      ),
    ).rejects.toThrow("reply_handoff_recovery_invalid_batch_size");
    expect(recoverDue).not.toHaveBeenCalled();
  });

  it("exposes explicit backfill without publishing", async () => {
    const backfill = vi.fn().mockResolvedValue({
      dispatchGeneration: 9,
      outcome: "queued",
      outboxEventId: "outbox-9",
    });
    await expect(
      backfillReplyHandoff(
        { recoverDue: vi.fn(), backfill },
        { correlationId: "correlation", messageId: "message", now },
      ),
    ).resolves.toMatchObject({ outcome: "queued" });
    expect(backfill).toHaveBeenCalledOnce();
  });
});
