// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type { CalcomInboxStore } from "@provena/application";

import {
  createProcessCalcomInbox,
  processCalcomInboxBatch,
  processCalcomInboxRetries,
  processCalcomInboxSchedule,
} from "./process-calcom-inbox";

const id = (n: number) =>
  `00000000-0000-4000-8000-00000000c${String(n).padStart(3, "0")}`;
const now = new Date("2026-11-25T10:00:00.000Z");

function store(results: unknown[]): CalcomInboxStore {
  return {
    claimCalcomWebhooks: vi.fn().mockResolvedValue(
      results.map((_, index) => ({
        id: id(index + 1),
        providerConnectionId: id(100),
        attemptCount: 1,
      })),
    ),
    processCalcomWebhook: vi
      .fn()
      .mockImplementation(async (delivery: string) => {
        const result = results[Number(delivery.slice(-3)) - 1];
        if (result instanceof Error) throw result;
        return result;
      }),
    recordCalcomWebhookFailure: vi.fn().mockResolvedValue("recorded"),
  };
}

describe("process-calcom-inbox-v1", () => {
  it("declares its id, retries, concurrency and triggers", () => {
    const fn = createProcessCalcomInbox(
      new Inngest({ id: "t", isDev: true }),
      store([]),
    );
    const options = (fn as unknown as { opts: Record<string, unknown> }).opts;
    expect(options.id).toBe("process-calcom-inbox-v1");
    expect(options.retries).toBe(processCalcomInboxRetries);
    expect(options.concurrency).toEqual({ limit: 4 });
    expect(options.triggers).toEqual([
      { event: "provena/webhook.process.requested.v1" },
      { cron: processCalcomInboxSchedule },
    ]);
  });

  it("counts kept, dropped and lost deliveries and retries a thrown one", async () => {
    const s = store([
      {
        outcome: "matched",
        inboxOutcome: "applied",
        bookingId: id(9),
        candidacyId: id(8),
      },
      {
        outcome: "dropped",
        inboxOutcome: "unmatched",
        bookingId: null,
        candidacyId: null,
      },
      { outcome: "claim_lost" },
      new Error("database"),
    ]);
    const summary = await processCalcomInboxBatch(s, {
      claimToken: () => id(50),
      now: () => now,
    });
    expect(summary).toEqual({
      kept: 1,
      dropped: 1,
      ignored: 0,
      retried: 1,
      deadLettered: 0,
      claimLost: 1,
    });
    expect(s.claimCalcomWebhooks).toHaveBeenCalledWith(
      expect.objectContaining({
        claimToken: id(50),
        workerId: "process-calcom-inbox-v1",
      }),
    );
    expect(s.recordCalcomWebhookFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        id: id(4),
        errorCode: "calcom_processor_failed",
        deadLetter: false,
      }),
    );
  });

  it("returns only counts and refuses a malformed event", async () => {
    const s = store([
      {
        outcome: "matched",
        inboxOutcome: "applied",
        bookingId: id(9),
        candidacyId: id(8),
      },
    ]);
    const fn = createProcessCalcomInbox(
      new Inngest({ id: "t", isDev: true }),
      s,
      {
        claimToken: () => id(50),
        now: () => now,
      },
    );
    const engine = new InngestTestEngine({ function: fn });
    const run = await engine.execute({
      events: [
        {
          name: "inngest/scheduled.timer",
          data: { cron: processCalcomInboxSchedule },
        },
      ],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({
      kept: 1,
      dropped: 0,
      ignored: 0,
      retried: 0,
      deadLettered: 0,
      claimLost: 0,
    });
    const bad = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: "provena/webhook.process.requested.v1",
          data: { recordId: "x" },
        },
      ],
      transformCtx: mockCtx,
    });
    expect(bad.error).toBeDefined();
  });
});
