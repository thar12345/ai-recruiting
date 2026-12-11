import { describe, expect, it } from "vitest";

import {
  calendlyWebhookEvents,
  isCalendlyWebhookEvent,
  parseCalendlyWebhookEnvelope,
  projectCalendlyInvitee,
} from "../src/calendly-webhooks.ts";
import canceledRescheduled from "./fixtures/calendly/invitee-canceled-rescheduled.json" with { type: "json" };
import canceled from "./fixtures/calendly/invitee-canceled.json" with { type: "json" };
import createdSuccessor from "./fixtures/calendly/invitee-created-successor.json" with { type: "json" };
import created from "./fixtures/calendly/invitee-created.json" with { type: "json" };

const ref = "AbCdEfGhIjKlMnOpQrStUv";
const original =
  "https://api.calendly.com/scheduled_events/SYNTHEVENT000001/invitees/SYNTHINVITEE0001";
const successor =
  "https://api.calendly.com/scheduled_events/SYNTHEVENT000002/invitees/SYNTHINVITEE0002";
const eventType = "https://api.calendly.com/event_types/SYNTHTYPE0000001";

type Payload = Record<string, unknown>;
const payloadOf = (fixture: { payload: unknown }): Payload =>
  structuredClone(fixture.payload) as Payload;

const personalValues = [
  "Ada Synthetic",
  "Host Synthetic",
  "host@example.test",
  "guest@example.test",
  "Synthetic private answer",
  "Synthetic private meeting note",
  "Synthetic private reason",
  "+15555550100",
  "calendly.com/cancellations",
  "calendly.com/reschedulings",
  "synthetic-join",
  "Europe/London",
  "Synthetic intro call",
];

describe("Calendly webhook envelope", () => {
  it("reads the delivery envelope and drops unknown keys", () => {
    const envelope = parseCalendlyWebhookEnvelope({
      ...created,
      future_field: "kept out",
    });
    expect(envelope).toMatchObject({
      event: "invitee.created",
      created_by: "https://api.calendly.com/users/SYNTHUSER0000001",
      created_at: "2026-11-25T10:00:02.000000Z",
    });
    expect(envelope).not.toHaveProperty("future_field");
  });

  it("refuses an envelope without its required keys", () => {
    expect(parseCalendlyWebhookEnvelope({ ...created, event: 7 })).toBeNull();
    const withoutCreator: Record<string, unknown> = structuredClone(created);
    delete withoutCreator.created_by;
    expect(parseCalendlyWebhookEnvelope(withoutCreator)).toBeNull();
    expect(parseCalendlyWebhookEnvelope([])).toBeNull();
  });

  it("knows only the two subscribed events", () => {
    expect(calendlyWebhookEvents).toEqual([
      "invitee.created",
      "invitee.canceled",
    ]);
    expect(isCalendlyWebhookEvent("invitee.created")).toBe(true);
    expect(isCalendlyWebhookEvent("invitee.canceled")).toBe(true);
    expect(isCalendlyWebhookEvent("invitee_no_show.created")).toBe(false);
    expect(isCalendlyWebhookEvent("routing_form_submission.created")).toBe(
      false,
    );
  });
});

describe("projectCalendlyInvitee", () => {
  it("projects a new booking into the common shape", () => {
    expect(projectCalendlyInvitee(created.payload)).toStrictEqual({
      uid: original,
      previousUid: null,
      successorUid: null,
      status: "accepted",
      startAt: "2026-12-01T15:00:00.000000Z",
      endAt: "2026-12-01T15:30:00.000000Z",
      eventTypeRef: eventType,
      attendeeEmails: ["ada.synthetic@example.test"],
      declinedAttendeeEmails: [],
      provenaRef: ref,
      providerUpdatedAt: "2026-11-25T10:00:01.000000Z",
    });
  });

  it("marks a rescheduled cancellation and names its successor without an update time", () => {
    expect(projectCalendlyInvitee(canceledRescheduled.payload)).toStrictEqual({
      uid: original,
      previousUid: null,
      successorUid: successor,
      status: "rescheduled",
      startAt: "2026-12-01T15:00:00.000000Z",
      endAt: "2026-12-01T15:30:00.000000Z",
      eventTypeRef: eventType,
      attendeeEmails: ["ada.synthetic@example.test"],
      declinedAttendeeEmails: [],
      provenaRef: ref,
      providerUpdatedAt: null,
    });
  });

  it("treats any other cancellation as cancelled and ignores a stray new_invitee", () => {
    const payload = payloadOf(canceled);
    expect(projectCalendlyInvitee(payload)).toMatchObject({
      uid: original,
      successorUid: null,
      status: "cancelled",
      providerUpdatedAt: "2026-11-26T08:00:01.000000Z",
    });
    expect(
      projectCalendlyInvitee({ ...payload, new_invitee: successor }),
    ).toMatchObject({ successorUid: null, status: "cancelled" });
    expect(
      projectCalendlyInvitee({
        ...payloadOf(created),
        rescheduled: true,
        new_invitee: successor,
      }),
    ).toMatchObject({ successorUid: null, status: "accepted" });
  });

  it("links a successor to the invitee it replaces", () => {
    expect(projectCalendlyInvitee(createdSuccessor.payload)).toStrictEqual({
      uid: successor,
      previousUid: original,
      successorUid: null,
      status: "accepted",
      startAt: "2026-12-03T09:00:00.000000Z",
      endAt: "2026-12-03T09:30:00.000000Z",
      eventTypeRef: eventType,
      attendeeEmails: ["ada.synthetic@example.test"],
      declinedAttendeeEmails: [],
      provenaRef: ref,
      providerUpdatedAt: "2026-11-26T08:00:00.500000Z",
    });
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["too short", "spike-1"],
    ["not base64url", "AbCdEfGhIjKlMnOpQrSt+/"],
    ["not a string", 42],
  ])(
    "keeps the booking but no reference when utm_content is %s",
    (_, value) => {
      const payload = payloadOf(created);
      payload.tracking = {
        ...(payload.tracking as Payload),
        utm_content: value,
      };
      expect(projectCalendlyInvitee(payload)).toMatchObject({
        uid: original,
        provenaRef: null,
      });
      expect(
        projectCalendlyInvitee({ ...payloadOf(created), tracking: null }),
      ).toMatchObject({ provenaRef: null });
    },
  );

  it("ignores guests and hosts: only the invitee is an attendee", () => {
    const projected = projectCalendlyInvitee(created.payload);
    expect(projected?.attendeeEmails).toEqual(["ada.synthetic@example.test"]);
    expect(projected?.declinedAttendeeEmails).toEqual([]);
  });

  it("never carries personal fields into the projection", () => {
    for (const fixture of [
      created,
      canceledRescheduled,
      createdSuccessor,
      canceled,
    ]) {
      const projected = projectCalendlyInvitee(fixture.payload);
      expect(projected).not.toBeNull();
      const text = JSON.stringify(projected);
      for (const value of personalValues) expect(text).not.toContain(value);
      expect(Object.keys(projected ?? {}).sort()).toEqual([
        "attendeeEmails",
        "declinedAttendeeEmails",
        "endAt",
        "eventTypeRef",
        "previousUid",
        "provenaRef",
        "providerUpdatedAt",
        "startAt",
        "status",
        "successorUid",
        "uid",
      ]);
    }
  });

  it.each([
    ["a scheduled event URI", "https://api.calendly.com/scheduled_events/E1"],
    [
      "another host",
      "https://api.calendly.example/scheduled_events/E1/invitees/I1",
    ],
    ["plain http", "http://api.calendly.com/scheduled_events/E1/invitees/I1"],
    [
      "a trailing path",
      "https://api.calendly.com/scheduled_events/E1/invitees/I1/extra",
    ],
    ["a query", "https://api.calendly.com/scheduled_events/E1/invitees/I1?x=1"],
    [
      "an over-long id",
      `https://api.calendly.com/scheduled_events/${"E".repeat(65)}/invitees/I1`,
    ],
  ])("refuses %s as a uid, previous or successor", (_, uri) => {
    expect(projectCalendlyInvitee({ ...payloadOf(created), uri })).toBeNull();
    expect(
      projectCalendlyInvitee({
        ...payloadOf(createdSuccessor),
        old_invitee: uri,
      }),
    ).toBeNull();
    expect(
      projectCalendlyInvitee({
        ...payloadOf(canceledRescheduled),
        new_invitee: uri,
      }),
    ).toBeNull();
  });

  it("refuses a payload missing what a booking needs", () => {
    const withoutEvent = payloadOf(created);
    delete withoutEvent.scheduled_event;
    expect(projectCalendlyInvitee(withoutEvent)).toBeNull();
    expect(
      projectCalendlyInvitee({ ...payloadOf(created), status: "pending" }),
    ).toBeNull();
    expect(
      projectCalendlyInvitee({ ...payloadOf(created), email: "   " }),
    ).toBeNull();
    expect(
      projectCalendlyInvitee({
        ...payloadOf(created),
        updated_at: "yesterday",
      }),
    ).toBeNull();
    expect(projectCalendlyInvitee("not an object")).toBeNull();
  });

  it("allows an event without an event type", () => {
    const payload = payloadOf(created);
    payload.scheduled_event = {
      ...(payload.scheduled_event as Payload),
      event_type: null,
    };
    expect(projectCalendlyInvitee(payload)).toMatchObject({
      eventTypeRef: null,
    });
  });
});
