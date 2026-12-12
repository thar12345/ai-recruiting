// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import {
  createFakeSlackPort,
  type MeetingBookingAlertStore,
} from "@provena/application";

import {
  createNotifyMeetingBooking,
  notifyMeetingBookingRetries,
  notifyMeetingBookingSchedule,
} from "./notify-meeting-booking";

const ids = {
  alert: "00000000-0000-4000-8000-000000000e01",
  company: "00000000-0000-4000-8000-000000000e02",
  role: "00000000-0000-4000-8000-000000000e03",
  outbox: "00000000-0000-4000-8000-000000000e04",
  correlation: "00000000-0000-4000-8000-000000000e05",
} as const;

function rig(channelId: string | null = "C0BOOKINGS") {
  const store: MeetingBookingAlertStore = {
    claimMeetingBookingAlert: vi
      .fn()
      .mockResolvedValueOnce(
        channelId === null
          ? {
              outcome: "refused",
              alertId: ids.alert,
              errorCode: "channel_not_configured",
            }
          : {
              outcome: "claimed",
              alertId: ids.alert,
              kind: "booked",
              candidateName: "Ada Synthetic",
              roleTitle: "Engineer",
              companyName: "Alerts Co",
              roleId: ids.role,
              startAt: "2026-12-01T15:00:00.000Z",
              timeZone: "UTC",
            },
      )
      .mockResolvedValue(null),
    settleMeetingBookingAlert: vi.fn().mockResolvedValue("settled"),
  };
  const slack = createFakeSlackPort();
  const fn = createNotifyMeetingBooking(new Inngest({ id: "t", isDev: true }), {
    store,
    slack,
    channelId,
    appOrigin: "https://app.example.test",
    claimToken: () => ids.correlation,
  });
  return { store, slack, fn };
}

const event = (data: Record<string, unknown> = {}) => ({
  name: "provena/calcom.booking.alert.requested.v1",
  data: {
    candidacyId: null,
    causationId: null,
    companyId: ids.company,
    correlationId: ids.correlation,
    outboxEventId: ids.outbox,
    recordId: ids.alert,
    roleId: null,
    schemaVersion: 1,
    ...data,
  },
});

describe("notify-calcom-booking-v1", () => {
  it("declares its id, retries, concurrency and triggers", () => {
    const options = (rig().fn as unknown as { opts: Record<string, unknown> })
      .opts;
    expect(options.id).toBe("notify-calcom-booking-v1");
    expect(options.retries).toBe(notifyMeetingBookingRetries);
    expect(options.concurrency).toEqual([
      { limit: 4 },
      { key: "event.data.recordId", limit: 1 },
    ]);
    expect(options.triggers).toEqual([
      expect.objectContaining({
        event: "provena/calcom.booking.alert.requested.v1",
      }),
      { cron: notifyMeetingBookingSchedule },
    ]);
  });

  it("posts once to the internal channel and keeps names out of run history", async () => {
    const r = rig();
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ outcome: "posted", reasonCode: null });
    expect(JSON.stringify(run.result)).not.toContain("Ada");
    expect(r.slack.calls).toHaveLength(1);
    expect(r.store.claimMeetingBookingAlert).toHaveBeenCalledWith(
      ids.alert,
      ids.correlation,
      "C0BOOKINGS",
    );
  });

  it("skips without a channel and refuses a malformed event", async () => {
    const skipped = rig(null);
    const run = await new InngestTestEngine({ function: skipped.fn }).execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({
      outcome: "skipped",
      reasonCode: "channel_not_configured",
    });
    expect(skipped.slack.calls).toHaveLength(0);
    expect(skipped.store.settleMeetingBookingAlert).not.toHaveBeenCalled();
    const bad = await new InngestTestEngine({ function: rig().fn }).execute({
      events: [event({ candidateName: "Ada" })],
      transformCtx: mockCtx,
    });
    expect(bad.error).toBeDefined();
  });

  it("sweeps due alerts on the cron", async () => {
    const r = rig();
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [
        {
          name: "inngest/scheduled.timer",
          data: { cron: notifyMeetingBookingSchedule },
        },
      ],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ outcomes: { posted: 1 } });
  });
});
