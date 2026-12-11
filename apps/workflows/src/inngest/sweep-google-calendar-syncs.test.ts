// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type {
  BookingSecretCipher,
  BookingTokenLeaseStore,
  GoogleCalendarSyncStore,
} from "@provena/application";

import type { GoogleCalendarRuntime } from "../lib/google-calendar";
import {
  createSweepGoogleCalendarSyncs,
  sweepGoogleCalendarSyncsLimit,
  sweepGoogleCalendarSyncsRetries,
  sweepGoogleCalendarSyncsSchedule,
} from "./sweep-google-calendar-syncs";

const cipher: BookingSecretCipher = {
  provider: "google_calendar",
  encrypt: (_purpose, plaintext) => plaintext,
  decrypt: (_purpose, envelope) => envelope,
};

function rig(
  requestDue: GoogleCalendarSyncStore["requestDueGoogleCalendarSyncs"],
) {
  const store: GoogleCalendarSyncStore & BookingTokenLeaseStore = {
    claimGoogleCalendarSync: vi.fn(),
    requestDueGoogleCalendarSyncs: vi.fn(requestDue),
    requestBookingSync: vi.fn(),
    loadBookingSyncClaim: vi.fn(),
    loadGoogleCalendarSyncFilter: vi.fn(),
    applyMeetingBooking: vi.fn(),
    resetGoogleCalendarSyncToken: vi.fn(),
    finishBookingSync: vi.fn(),
    takeBookingTokenLease: vi.fn(),
    storeBookingTokens: vi.fn(),
    releaseBookingTokenLease: vi.fn(),
  };
  const provider = { refreshTokens: vi.fn(), listChanges: vi.fn() };
  const runtime: GoogleCalendarRuntime = {
    available: true,
    sync: {
      store,
      provider,
      cipher,
      newLeaseToken: () => "00000000-0000-4000-8000-000000000f01",
      newCorrelationId: () => "00000000-0000-4000-8000-000000000f02",
      now: () => new Date("2026-12-10T12:00:00.000Z"),
    },
    renewal: null,
  };
  const fn = createSweepGoogleCalendarSyncs(
    new Inngest({ id: "t", isDev: true }),
    runtime,
  );
  return { store, provider, fn };
}

const tick = {
  name: "inngest/scheduled.timer",
  data: { cron: sweepGoogleCalendarSyncsSchedule },
};

function execute(fn: ReturnType<typeof rig>["fn"]) {
  return new InngestTestEngine({ function: fn }).execute({
    events: [tick as never],
    transformCtx: mockCtx,
  });
}

describe("sweep-google-calendar-syncs-v1", () => {
  it("runs every five minutes, one at a time, with explicit retries and no debounce", () => {
    const options = (
      rig(async () => 0).fn as unknown as { opts: Record<string, unknown> }
    ).opts;
    expect(options.id).toBe("sweep-google-calendar-syncs-v1");
    expect(options.retries).toBe(sweepGoogleCalendarSyncsRetries);
    expect(options.concurrency).toBe(1);
    expect(options.debounce).toBeUndefined();
    expect(
      (options.triggers as { event?: string; cron?: string }[]).map(
        (trigger) => trigger.event ?? trigger.cron,
      ),
    ).toEqual(["*/5 * * * *"]);
  });

  it("requests the due syncs in one step and returns only the count", async () => {
    const r = rig(async () => 7);
    const run = await execute(r.fn);
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({ available: true, requested: 7 });
    expect(r.store.requestDueGoogleCalendarSyncs).toHaveBeenCalledWith(
      sweepGoogleCalendarSyncsLimit,
    );
    expect(r.store.claimGoogleCalendarSync).not.toHaveBeenCalled();
    expect(r.provider.listChanges).not.toHaveBeenCalled();
  });

  it("keeps only a code when the door throws", async () => {
    const r = rig(async () => {
      throw new Error("connection refused for ada@example.test");
    });
    const run = await execute(r.fn);
    expect(run.error).toMatchObject({
      message: "google_calendar_sync_request_failed",
    });
    expect(JSON.stringify(run.error)).not.toContain("example.test");
  });

  it("requests nothing where Google Calendar is unavailable", async () => {
    const fn = createSweepGoogleCalendarSyncs(
      new Inngest({ id: "t", isDev: true }),
      { available: false, sync: null, renewal: null },
    );
    const run = await new InngestTestEngine({ function: fn }).execute({
      events: [tick as never],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ available: false });
  });
});
