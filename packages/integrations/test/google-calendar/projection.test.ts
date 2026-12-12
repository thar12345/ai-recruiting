import { describe, expect, it } from "vitest";

import {
  meetingBookingChangeSchema,
  type MeetingBookingChange,
} from "@provena/contracts";

import {
  projectGoogleCalendarEvent,
  projectGoogleCalendarPage,
  type GoogleCalendarEventInput,
  type GoogleCalendarSyncFilter,
} from "../../src/google-calendar/projection.ts";

const candidate = "candidate.one@example.com";
const otherCandidate = "candidate.two@example.test";
const manager = "hiring.manager@example.com";
const colleague = "colleague@example.com";
const room = "room-4a@resource.example.com";

const filter: GoogleCalendarSyncFilter = {
  candidateEmails: new Set([candidate, otherCandidate]),
};

const event = (
  overrides: Partial<GoogleCalendarEventInput> = {},
): GoogleCalendarEventInput => ({
  id: "evt0001abc",
  status: "confirmed",
  start: { dateTime: "2026-12-14T15:00:00-05:00" },
  end: { dateTime: "2026-12-14T15:30:00-05:00" },
  updated: "2026-12-10T12:00:00.000Z",
  organizer: { email: manager, self: true },
  attendees: [
    { email: manager, self: true, responseStatus: "accepted" },
    { email: candidate, responseStatus: "accepted" },
  ],
  ...overrides,
});

function project(
  input: GoogleCalendarEventInput,
  sync: GoogleCalendarSyncFilter = filter,
): MeetingBookingChange | null {
  const change = projectGoogleCalendarEvent(input, sync);
  if (change !== null) {
    expect(meetingBookingChangeSchema.parse(change)).toEqual(change);
  }
  return change;
}

const tombstone = { uid: "evt0001abc", status: "cancelled" };

describe("projectGoogleCalendarEvent", () => {
  it("projects a confirmed event with an accepted candidate", () => {
    expect(project(event())).toEqual({
      uid: "evt0001abc",
      previousUid: null,
      status: "accepted",
      startAt: "2026-12-14T15:00:00-05:00",
      endAt: "2026-12-14T15:30:00-05:00",
      eventTypeRef: null,
      attendeeEmails: [candidate],
      declinedAttendeeEmails: [],
      provenaRef: null,
      providerUpdatedAt: "2026-12-10T12:00:00.000Z",
    });
  });

  it("maps a tentative event to pending", () => {
    expect(project(event({ status: "tentative" }))).toMatchObject({
      status: "pending",
    });
  });

  it("cancels when the hiring manager's own copy is declined", () => {
    const change = project(
      event({
        attendees: [
          { email: manager, self: true, responseStatus: "declined" },
          { email: candidate, responseStatus: "accepted" },
        ],
      }),
    );
    expect(change).toMatchObject({
      status: "cancelled",
      attendeeEmails: [candidate],
      declinedAttendeeEmails: [],
    });
  });

  it("lists a declined candidate and stays live while another accepts", () => {
    const change = project(
      event({
        attendees: [
          { email: manager, self: true, responseStatus: "accepted" },
          { email: candidate, responseStatus: "declined" },
          { email: otherCandidate, responseStatus: "needsAction" },
        ],
      }),
    );
    expect(change).toMatchObject({
      status: "accepted",
      attendeeEmails: [candidate, otherCandidate],
      declinedAttendeeEmails: [candidate],
    });
  });

  it("cancels when every candidate declined", () => {
    const change = project(
      event({
        attendees: [
          { email: manager, self: true, responseStatus: "accepted" },
          { email: candidate, responseStatus: "declined" },
          { email: otherCandidate, responseStatus: "declined" },
        ],
      }),
    );
    expect(change).toMatchObject({
      status: "cancelled",
      attendeeEmails: [candidate, otherCandidate],
      declinedAttendeeEmails: [candidate, otherCandidate],
    });
  });

  it("matches a candidate who organised the event and counts them as not declined", () => {
    expect(
      project(
        event({
          organizer: { email: candidate, self: false },
          attendees: [
            { email: manager, self: true, responseStatus: "accepted" },
          ],
        }),
      ),
    ).toMatchObject({
      status: "accepted",
      attendeeEmails: [candidate],
      declinedAttendeeEmails: [],
    });
    expect(
      project(
        event({
          organizer: { email: candidate, self: false },
          attendees: [
            { email: manager, self: true, responseStatus: "accepted" },
            { email: candidate, responseStatus: "declined" },
          ],
        }),
      ),
    ).toMatchObject({ status: "accepted", declinedAttendeeEmails: [] });
  });

  it("does not count an organiser who is the hiring manager", () => {
    expect(
      project(
        event({
          organizer: { email: candidate, self: true },
          attendees: [
            { email: manager, self: true, responseStatus: "accepted" },
          ],
        }),
      ),
    ).toEqual(tombstone);
  });

  it("excludes room attendees", () => {
    expect(
      project(
        event({
          attendees: [
            { email: manager, self: true, responseStatus: "accepted" },
            { email: room, resource: true, responseStatus: "accepted" },
          ],
        }),
        { candidateEmails: new Set([room]) },
      ),
    ).toEqual(tombstone);
  });

  it("turns a timed event with no candidate into a tombstone", () => {
    expect(
      project(
        event({
          attendees: [
            { email: manager, self: true, responseStatus: "accepted" },
            { email: colleague, responseStatus: "accepted" },
          ],
        }),
      ),
    ).toEqual(tombstone);
  });

  it("never books an event whose attendees Google omitted, and cancels it only on the hiring manager's decline", () => {
    const truncated = {
      attendees: [{ email: manager, self: true, responseStatus: "accepted" }],
      attendeesOmitted: true,
    };
    expect(project(event(truncated))).toBeNull();
    expect(
      project(
        event({
          ...truncated,
          organizer: { email: candidate },
        }),
      ),
    ).toBeNull();
    expect(
      project({
        id: "evt0001abc",
        status: "cancelled",
        attendeesOmitted: true,
      }),
    ).toEqual(tombstone);
    expect(
      project(
        event({
          attendees: [
            { email: manager, self: true, responseStatus: "declined" },
          ],
          attendeesOmitted: true,
        }),
      ),
    ).toEqual(tombstone);
  });

  it("turns a bare cancelled event into a tombstone", () => {
    expect(project({ id: "evt0001abc", status: "cancelled" })).toEqual(
      tombstone,
    );
  });

  it("turns a full cancelled event into a tombstone", () => {
    expect(project(event({ status: "cancelled" }))).toEqual(tombstone);
  });

  it("drops a recurring master and a recurring instance", () => {
    expect(
      project(event({ recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"] })),
    ).toBeNull();
    expect(
      project(
        event({
          id: "evt0001abc_20261214T200000Z",
          recurringEventId: "evt0001abc",
        }),
      ),
    ).toBeNull();
  });

  it("drops an all-day event", () => {
    expect(
      project(
        event({ start: { date: "2026-12-14" }, end: { date: "2026-12-15" } }),
      ),
    ).toBeNull();
  });

  it("drops a truncated recurring or all-day event even when the hiring manager declined it", () => {
    const truncatedDecline = {
      attendees: [{ email: manager, self: true, responseStatus: "declined" }],
      attendeesOmitted: true,
    };
    expect(
      project(
        event({ ...truncatedDecline, recurrence: ["RRULE:FREQ=WEEKLY"] }),
      ),
    ).toBeNull();
    expect(
      project(
        event({
          ...truncatedDecline,
          id: "evt0001abc_20261214T200000Z",
          recurringEventId: "evt0001abc",
        }),
      ),
    ).toBeNull();
    expect(
      project(
        event({
          ...truncatedDecline,
          start: { date: "2026-12-14" },
          end: { date: "2026-12-15" },
        }),
      ),
    ).toBeNull();
  });

  it("drops an event whose times are missing or have no offset", () => {
    expect(project(event({ start: null, end: null }))).toBeNull();
    expect(
      project(
        event({
          start: { dateTime: "2026-12-14T15:00:00" },
          end: { dateTime: "2026-12-14T15:30:00" },
        }),
      ),
    ).toBeNull();
  });

  it("drops an event with an unknown status", () => {
    expect(project(event({ status: undefined }))).toBeNull();
  });

  it("lower-cases, trims and de-duplicates candidate emails", () => {
    const change = project(
      event({
        attendees: [
          { email: manager, self: true, responseStatus: "accepted" },
          { email: "  CANDIDATE.ONE@Example.com ", responseStatus: "declined" },
          { email: candidate, responseStatus: "declined" },
          { email: otherCandidate, responseStatus: "accepted" },
        ],
      }),
    );
    expect(change).toMatchObject({
      status: "accepted",
      attendeeEmails: [candidate, otherCandidate],
      declinedAttendeeEmails: [candidate],
    });
  });

  it("caps attendee lists at the schema maximum", () => {
    const many = Array.from(
      { length: 60 },
      (_, index) => `candidate.${index}@example.test`,
    );
    const change = project(
      event({
        attendees: many.map((email) => ({ email, responseStatus: "declined" })),
      }),
      { candidateEmails: new Set(many) },
    );
    expect(change).toMatchObject({
      status: "cancelled",
      attendeeEmails: many.slice(0, 50),
      declinedAttendeeEmails: many.slice(0, 50),
    });
  });

  it("never emits a non-candidate address", () => {
    const change = project(
      event({
        organizer: { email: colleague, self: false },
        attendees: [
          { email: manager, self: true, responseStatus: "accepted" },
          { email: candidate, responseStatus: "accepted" },
          { email: colleague, responseStatus: "declined" },
          { email: room, resource: true, responseStatus: "accepted" },
        ],
      }),
    );
    const json = JSON.stringify(change);
    expect(json).toContain(candidate);
    for (const address of [manager, colleague, room]) {
      expect(json).not.toContain(address);
    }
  });

  it("does not carry unknown event fields into the change", () => {
    const withExtras = {
      ...event(),
      summary: "Interview with a synthetic candidate",
      description: "private notes",
      location: "Room 4A",
      hangoutLink: "https://meet.example.com/abc",
      attendees: [
        { email: manager, self: true, responseStatus: "accepted" },
        {
          email: candidate,
          responseStatus: "accepted",
          displayName: "Synthetic Candidate",
          comment: "see you then",
        },
      ],
    };
    const change = project(withExtras);
    expect(Object.keys(change ?? {}).sort()).toEqual(
      [
        "attendeeEmails",
        "declinedAttendeeEmails",
        "endAt",
        "eventTypeRef",
        "previousUid",
        "provenaRef",
        "providerUpdatedAt",
        "startAt",
        "status",
        "uid",
      ].sort(),
    );
    const json = JSON.stringify(change);
    for (const leaked of [
      "Interview",
      "private notes",
      "Room 4A",
      "meet.example.com",
      "Synthetic Candidate",
      "see you then",
    ]) {
      expect(json).not.toContain(leaked);
    }
  });
});

describe("projectGoogleCalendarPage", () => {
  it("returns the projected changes and a count of dropped events", () => {
    expect(
      projectGoogleCalendarPage(
        [
          event(),
          event({ id: "evt0002abc", recurrence: ["RRULE:FREQ=DAILY"] }),
          event({ id: "evt0003abc", start: { date: "2026-12-14" } }),
          { id: "evt0004abc", status: "cancelled" },
        ],
        filter,
      ),
    ).toEqual({
      changes: [
        expect.objectContaining({ uid: "evt0001abc", status: "accepted" }),
        { uid: "evt0004abc", status: "cancelled" },
      ],
      dropped: 2,
    });
  });
});
