// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type { BookingInboxStore } from "@provena/application";

import {
  createProcessBookingInbox,
  processBookingInboxBatch,
  processBookingInboxRetries,
  processBookingInboxSchedule,
} from "./process-booking-inbox";

const id = (n: number) =>
  `00000000-0000-4000-8000-00000000c${String(n).padStart(3, "0")}`;
const now = new Date("2026-11-25T10:00:00.000Z");

function store(results: unknown[]): BookingInboxStore {
  return {
    // The first provider claimed holds every delivery; the rest hold none.
    claimBookingWebhooks: vi
      .fn()
      .mockResolvedValueOnce(
        results.map((_, index) => ({
          id: id(index + 1),
          providerConnectionId: id(100),
          attemptCount: 1,
        })),
      )
      .mockResolvedValue([]),
    processBookingWebhook: vi
      .fn()
      .mockImplementation(async (delivery: string) => {
        const result = results[Number(delivery.slice(-3)) - 1];
        if (result instanceof Error) throw result;
        return result;
      }),
    recordBookingWebhookFailure: vi.fn().mockResolvedValue("recorded"),
  };
}

describe("process-calcom-inbox-v1", () => {
  it("declares its id, retries, concurrency and triggers", () => {
    const fn = createProcessBookingInbox(
      new Inngest({ id: "t", isDev: true }),
      store([]),
    );
    const options = (fn as unknown as { opts: Record<string, unknown> }).opts;
    expect(options.id).toBe("process-calcom-inbox-v1");
    expect(options.retries).toBe(processBookingInboxRetries);
    expect(options.concurrency).toEqual({ limit: 4 });
    expect(options.triggers).toEqual([
      { event: "provena/webhook.process.requested.v1" },
      { cron: processBookingInboxSchedule },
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
    const summary = await processBookingInboxBatch(s, {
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
    expect(s.claimBookingWebhooks).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "calcom",
        claimToken: id(50),
        workerId: "process-calcom-inbox-v1",
      }),
    );
    expect(s.recordBookingWebhookFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        id: id(4),
        errorCode: "booking_processor_failed",
        deadLetter: false,
      }),
    );
  });

  it("claims cal.com and Calendly deliveries under one claim token", async () => {
    const s = store([]);
    vi.mocked(s.claimBookingWebhooks)
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: id(1), providerConnectionId: id(101), attemptCount: 1 },
      ]);
    vi.mocked(s.processBookingWebhook).mockResolvedValue({
      outcome: "matched",
      inboxOutcome: "applied",
      bookingId: id(9),
      candidacyId: id(8),
    });
    const summary = await processBookingInboxBatch(s, {
      claimToken: () => id(50),
      now: () => now,
    });
    expect(
      vi
        .mocked(s.claimBookingWebhooks)
        .mock.calls.map(([input]) => [input.provider, input.claimToken]),
    ).toEqual([
      ["calcom", id(50)],
      ["calendly", id(50)],
    ]);
    expect(s.processBookingWebhook).toHaveBeenCalledWith(id(1), id(50), now);
    expect(summary).toMatchObject({ kept: 1 });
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
    const fn = createProcessBookingInbox(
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
          data: { cron: processBookingInboxSchedule },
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
