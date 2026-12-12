import {
  meetingBookingChangeSchema,
  type MeetingBookingChange,
} from "@provena/contracts";

type Optional<T> = T | null | undefined;

interface GoogleCalendarEventTimeInput {
  readonly dateTime?: Optional<string>;
  readonly date?: Optional<string>;
}

interface GoogleCalendarAttendeeInput {
  readonly email?: Optional<string>;
  readonly self?: Optional<boolean>;
  readonly resource?: Optional<boolean>;
  readonly responseStatus?: Optional<string>;
}

/**
 * The event fields the projection reads. The parsed `GoogleCalendarEvent`
 * is assignable to it; nothing else on an event can reach a booking.
 */
export interface GoogleCalendarEventInput {
  readonly id: string;
  readonly status?: Optional<string>;
  readonly start?: Optional<GoogleCalendarEventTimeInput>;
  readonly end?: Optional<GoogleCalendarEventTimeInput>;
  readonly updated?: Optional<string>;
  readonly recurrence?: Optional<ReadonlyArray<string>>;
  readonly recurringEventId?: Optional<string>;
  readonly organizer?: Optional<{
    readonly email?: Optional<string>;
    readonly self?: Optional<boolean>;
  }>;
  readonly attendees?: Optional<ReadonlyArray<GoogleCalendarAttendeeInput>>;
  readonly attendeesOmitted?: Optional<boolean>;
}

/** The candidate emails (lower-cased) one sync run matches against. */
export type GoogleCalendarSyncFilter = {
  readonly candidateEmails: ReadonlySet<string>;
};

const maxEmails = 50;

function normalizeEmail(email: Optional<string>): string | null {
  const normalized = email?.trim().toLowerCase();
  return normalized ? normalized : null;
}

function validated(change: MeetingBookingChange): MeetingBookingChange | null {
  const parsed = meetingBookingChangeSchema.safeParse(change);
  return parsed.success ? parsed.data : null;
}

/**
 * Projects one Google Calendar event onto the common booking shape, or
 * returns null when it must be dropped in memory. Only addresses already in
 * `candidateEmails` can appear in the result, so the hiring manager's other
 * contacts never leave this function. Tombstones are emitted whatever the
 * uid; the caller keeps only those for stored bookings.
 */
export function projectGoogleCalendarEvent(
  event: GoogleCalendarEventInput,
  filter: GoogleCalendarSyncFilter,
): MeetingBookingChange | null {
  const tombstone = () => validated({ uid: event.id, status: "cancelled" });

  if (event.status === "cancelled") return tombstone();

  if (
    (event.recurrence !== undefined && event.recurrence !== null) ||
    (event.recurringEventId !== undefined && event.recurringEventId !== null)
  ) {
    return null;
  }

  const startAt = event.start?.dateTime;
  const endAt = event.end?.dateTime;
  if (!startAt || !endAt || event.start?.date || event.end?.date) {
    return null;
  }

  // Past `maxAttendees` Google returns only the calendar's own attendee, so a
  // missing candidate proves nothing and the event never books. The hiring
  // manager's own decline is still visible and cancels a stored booking.
  if (event.attendeesOmitted === true) {
    const declined = (event.attendees ?? []).some(
      (attendee) =>
        attendee.self === true && attendee.responseStatus === "declined",
    );
    return declined ? tombstone() : null;
  }

  let status: "accepted" | "pending";
  if (event.status === "confirmed") {
    status = "accepted";
  } else if (event.status === "tentative") {
    status = "pending";
  } else {
    return null;
  }

  const candidates = new Set<string>();
  const declined = new Set<string>();
  let managerDeclined = false;

  for (const attendee of event.attendees ?? []) {
    if (attendee.self === true) {
      if (attendee.responseStatus === "declined") managerDeclined = true;
      continue;
    }
    if (attendee.resource === true) continue;
    const email = normalizeEmail(attendee.email);
    if (email === null || !filter.candidateEmails.has(email)) continue;
    candidates.add(email);
    if (attendee.responseStatus === "declined") declined.add(email);
  }

  if (event.organizer?.self !== true) {
    const email = normalizeEmail(event.organizer?.email);
    if (email !== null && filter.candidateEmails.has(email)) {
      candidates.add(email);
      declined.delete(email);
    }
  }

  // A timed event with no candidate cancels a stored booking: its candidate
  // was removed from the invite.
  if (candidates.size === 0) return tombstone();

  const everyCandidateDeclined = [...candidates].every((email) =>
    declined.has(email),
  );
  const attendeeEmails = [...candidates].slice(0, maxEmails);
  const declinedAttendeeEmails = attendeeEmails.filter((email) =>
    declined.has(email),
  );

  return validated({
    uid: event.id,
    previousUid: null,
    status: managerDeclined || everyCandidateDeclined ? "cancelled" : status,
    startAt,
    endAt,
    eventTypeRef: null,
    attendeeEmails,
    declinedAttendeeEmails,
    provenaRef: null,
    providerUpdatedAt: event.updated ?? null,
  });
}

/** Projects one events.list page; `dropped` is a count only, never content. */
export function projectGoogleCalendarPage(
  events: ReadonlyArray<GoogleCalendarEventInput>,
  filter: GoogleCalendarSyncFilter,
): { changes: MeetingBookingChange[]; dropped: number } {
  const changes: MeetingBookingChange[] = [];
  let dropped = 0;
  for (const event of events) {
    const change = projectGoogleCalendarEvent(event, filter);
    if (change === null) dropped += 1;
    else changes.push(change);
  }
  return { changes, dropped };
}
