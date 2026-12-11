import { describe, expect, it, vi } from "vitest";

import {
  composeMeetingBookingAlert,
  postMeetingBookingAlert,
  type MeetingBookingAlertContent,
  type MeetingBookingAlertStore,
} from "../src/booking-sync/alert.ts";
import { createFakeSlackPort, fakeSlackFailures } from "../src/slack-fakes.ts";

const alertId = "10000000-0000-4000-8000-000000000001";
const roleId = "10000000-0000-4000-8000-000000000002";
const token = "10000000-0000-4000-8000-000000000003";
const content: MeetingBookingAlertContent = {
  alertId,
  kind: "booked",
  candidateName: "Ada Synthetic",
  roleTitle: "Engineer",
  companyName: "Links Co",
  roleId,
  startAt: "2026-12-01T15:00:00.000Z",
  timeZone: "America/New_York",
};

function store(
  claim: Awaited<
    ReturnType<MeetingBookingAlertStore["claimMeetingBookingAlert"]>
  > = { ...content, outcome: "claimed" },
): MeetingBookingAlertStore {
  return {
    claimMeetingBookingAlert: vi.fn().mockResolvedValue(claim),
    settleMeetingBookingAlert: vi.fn().mockResolvedValue("settled"),
  };
}

describe("cal.com booking alert", () => {
  it("states the meeting in the Role's time zone and links the Role", () => {
    expect(
      composeMeetingBookingAlert(content, "https://app.example.test"),
    ).toBe(
      `Ada Synthetic booked a call for Engineer at Links Co: Tue, Dec 1, 10:00 AM EST. https://app.example.test/roles/${roleId}/candidates`,
    );
    expect(
      composeMeetingBookingAlert(
        { ...content, kind: "cancelled" },
        "https://app.example.test",
      ),
    ).toContain("Ada Synthetic cancelled their call");
  });

  it("posts plain text to the booking channel and settles posted", async () => {
    const slack = createFakeSlackPort();
    const s = store();
    const result = await postMeetingBookingAlert(
      {
        store: s,
        slack,
        channelId: "C0BOOKINGS",
        appOrigin: "https://app.example.test",
        claimToken: () => token,
      },
      alertId,
    );
    expect(result).toEqual({ outcome: "posted", alertId, reasonCode: null });
    expect(slack.calls[0]).toMatchObject({
      method: "postMessage",
      input: { channelId: "C0BOOKINGS", plainText: true },
    });
    expect(s.settleMeetingBookingAlert).toHaveBeenCalledWith(alertId, token, {
      outcome: "posted",
      messageTs: expect.any(String),
    });
  });

  it("passes the channel to the claim and posts nothing it refuses", async () => {
    for (const errorCode of [
      "channel_not_configured",
      "client_channel_refused",
    ] as const) {
      const refused = store({ outcome: "refused", alertId, errorCode });
      const slack = createFakeSlackPort();
      await expect(
        postMeetingBookingAlert(
          {
            store: refused,
            slack,
            channelId: "C0CLIENT",
            appOrigin: "https://a.test",
            claimToken: () => token,
          },
          alertId,
        ),
      ).resolves.toEqual({
        outcome: "skipped",
        alertId,
        reasonCode: errorCode,
      });
      expect(refused.claimMeetingBookingAlert).toHaveBeenCalledWith(
        alertId,
        token,
        "C0CLIENT",
      );
      expect(slack.calls).toHaveLength(0);
      expect(refused.settleMeetingBookingAlert).not.toHaveBeenCalled();
    }
  });

  it("skips without a channel and retries a Slack refusal", async () => {
    const skipped = store();
    await expect(
      postMeetingBookingAlert(
        {
          store: skipped,
          slack: createFakeSlackPort(),
          channelId: null,
          appOrigin: "https://a.test",
          claimToken: () => token,
        },
        alertId,
      ),
    ).resolves.toMatchObject({
      outcome: "skipped",
      reasonCode: "channel_not_configured",
    });
    const limited = store();
    await expect(
      postMeetingBookingAlert(
        {
          store: limited,
          slack: createFakeSlackPort({
            postMessage: fakeSlackFailures.ratelimited,
          }),
          channelId: "C0BOOKINGS",
          appOrigin: "https://a.test",
          claimToken: () => token,
        },
        alertId,
      ),
    ).resolves.toMatchObject({ outcome: "retry", reasonCode: "ratelimited" });
    expect(limited.settleMeetingBookingAlert).toHaveBeenCalledWith(
      alertId,
      token,
      {
        outcome: "retry",
        errorCode: "ratelimited",
        retryAfterSeconds: 30,
      },
    );
  });

  it("is idle when nothing is due", async () => {
    await expect(
      postMeetingBookingAlert(
        {
          store: store(null),
          slack: createFakeSlackPort(),
          channelId: "C0BOOKINGS",
          appOrigin: "https://a.test",
          claimToken: () => token,
        },
        null,
      ),
    ).resolves.toEqual({ outcome: "idle", alertId: null, reasonCode: null });
  });
});
