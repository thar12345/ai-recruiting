import { describe, expect, it } from "vitest";

import {
  projectCalcomWebhook,
  readProvenaBookingRef,
} from "../src/calcom-webhooks.ts";

const ref = "AbCdEfGhIjKlMnOpQrStUv";

function body(
  overrides: Record<string, unknown> = {},
  payload: Record<string, unknown> = {},
) {
  return {
    triggerEvent: "BOOKING_CREATED",
    createdAt: "2026-11-25T10:00:00.000Z",
    ...overrides,
    payload: {
      uid: "booking-uid-1",
      title: "Intro call between Ada and Lee",
      description: "Private notes the candidate wrote",
      startTime: "2026-12-01T15:00:00.000Z",
      endTime: "2026-12-01T15:30:00.000Z",
      status: "ACCEPTED",
      eventTypeId: 7,
      attendees: [
        { email: " Ada@Example.test ", name: "Ada Synthetic", timeZone: "UTC" },
      ],
      responses: { name: "Ada Synthetic", notes: "hello" },
      metadata: { provena_ref: ref, videoCallUrl: "https://meet.example/abc" },
      ...payload,
    },
  };
}

describe("cal.com webhook projection", () => {
  it("keeps only the fields Provena reads", () => {
    const projected = projectCalcomWebhook(body());
    expect(projected).toEqual({
      ok: true,
      trigger: "BOOKING_CREATED",
      createdAt: "2026-11-25T10:00:00.000Z",
      booking: {
        uid: "booking-uid-1",
        previousUid: null,
        status: "accepted",
        startAt: "2026-12-01T15:00:00.000Z",
        endAt: "2026-12-01T15:30:00.000Z",
        eventTypeId: 7,
        attendeeEmails: ["ada@example.test"],
        provenaRef: ref,
        providerUpdatedAt: null,
      },
    });
    const serialized = JSON.stringify(projected);
    for (const secret of [
      "Ada Synthetic",
      "Private notes",
      "hello",
      "meet.example",
      "Intro call",
    ])
      expect(serialized).not.toContain(secret);
  });

  it("maps a cancellation and links a reschedule to its original", () => {
    expect(
      projectCalcomWebhook(body({ triggerEvent: "BOOKING_CANCELLED" })),
    ).toMatchObject({
      booking: { status: "cancelled" },
    });
    expect(
      projectCalcomWebhook(
        body(
          { triggerEvent: "BOOKING_RESCHEDULED" },
          { uid: "new-uid", rescheduleUid: "old-uid" },
        ),
      ),
    ).toMatchObject({
      trigger: "BOOKING_RESCHEDULED",
      booking: { uid: "new-uid", previousUid: "old-uid" },
    });
  });

  it("acknowledges triggers Provena did not subscribe to without projecting them", () => {
    expect(
      projectCalcomWebhook(body({ triggerEvent: "MEETING_ENDED" })),
    ).toEqual({
      ok: false,
      reason: "unsupported_trigger",
    });
    expect(projectCalcomWebhook({ triggerEvent: "PING" })).toEqual({
      ok: false,
      reason: "unsupported_trigger",
    });
    expect(projectCalcomWebhook({ payload: {} })).toEqual({
      ok: false,
      reason: "invalid_payload",
    });
  });

  it("refuses malformed bookings and ignores a malformed reference", () => {
    expect(projectCalcomWebhook(body({}, { uid: "../x" }))).toMatchObject({
      ok: false,
    });
    expect(
      projectCalcomWebhook(body({}, { startTime: "tomorrow" })),
    ).toMatchObject({ ok: false });
    expect(readProvenaBookingRef({ provena_ref: "short" })).toBeNull();
    expect(readProvenaBookingRef(null)).toBeNull();
    expect(
      projectCalcomWebhook(body({}, { metadata: { provena_ref: 42 } })),
    ).toMatchObject({
      booking: { provenaRef: null },
    });
  });
});
