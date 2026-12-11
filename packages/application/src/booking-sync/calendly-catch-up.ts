import type { MeetingBookingChange } from "@provena/contracts";

import type {
  BookingChangePage,
  BookingChangeQuery,
  BookingProviderResult,
  BookingRateLimit,
} from "./ports.ts";

/** One page of a Calendly collection. The page token stays inside one
 * `listCalendlyChanges` call and is never returned from it. */
export type CalendlyPage<T> = Readonly<{
  items: readonly T[];
  nextPageToken: string | null;
}>;

/** One Calendly request as the catch-up reads it: `rate_limited` is a 429. */
export type CalendlyCallResult<T> =
  | Readonly<{ outcome: "ok"; value: T; rateLimit: BookingRateLimit | null }>
  | Readonly<{ outcome: "rate_limited"; rateLimit: BookingRateLimit | null }>
  | Readonly<{ outcome: "unauthorized"; status: 401 | 403 }>
  | Readonly<{ outcome: "failed"; errorCode: string; retryable: boolean }>;

/**
 * The Calendly requests the catch-up makes. Offsets in the returned page token
 * count events in the order Calendly lists them, so `listScheduledEvents` must
 * sort by start time and keep one page size, and it must not filter by status:
 * omitting status returns cancelled events too (PRO-825 C4).
 */
export interface CalendlyCatchUpClient<
  TEvent extends Readonly<{ uri: string }>,
  TInvitee,
> {
  listScheduledEvents(
    query: Readonly<{
      userUri: string;
      inviteeEmail: string;
      minStartTime: string;
      pageToken: string | null;
    }>,
  ): Promise<CalendlyCallResult<CalendlyPage<TEvent>>>;
  listEventInvitees(
    query: Readonly<{
      eventUri: string;
      inviteeEmail: string;
      pageToken: string | null;
    }>,
  ): Promise<CalendlyCallResult<CalendlyPage<TInvitee>>>;
  /** The invitee on its event in the common shape, or null when it carries no
   * booking Provena reads. */
  project(event: TEvent, invitee: TInvitee): MeetingBookingChange | null;
}

export type CalendlyCatchUpLimits = Readonly<{
  /** Requests one call may make, so one step stays well inside its budget. */
  maxRequests: number;
  /** Requests left in Calendly's window at which the call stops. The limit is
   * per user and shared with the hiring manager's other integrations. */
  reserve: number;
}>;

export const calendlyCatchUpLimits: CalendlyCatchUpLimits = Object.freeze({
  maxRequests: 20,
  reserve: 5,
});

/** Where a catch-up stopped: the candidate email by its index in the sorted
 * list, and the events of that email already read. Numbers only, so the token
 * that carries it can never hold an email address. */
export type CalendlyCatchUpPosition = Readonly<{
  emailIndex: number;
  eventOffset: number;
}>;

const tokenPrefix = "calendly.v1";
const tokenPattern = /^calendly\.v1\.(\d{1,6})\.(\d{1,6})$/u;

export function encodeCalendlyCatchUpToken(
  position: CalendlyCatchUpPosition,
): string {
  if (!isPositionIndex(position.emailIndex)) {
    throw new RangeError("Calendly catch-up email index is out of range.");
  }
  if (!isPositionIndex(position.eventOffset)) {
    throw new RangeError("Calendly catch-up event offset is out of range.");
  }
  return `${tokenPrefix}.${position.emailIndex}.${position.eventOffset}`;
}

/** The start for a null token, the position for a valid one, otherwise null. */
export function decodeCalendlyCatchUpToken(
  token: string | null,
): CalendlyCatchUpPosition | null {
  if (token === null) return { emailIndex: 0, eventOffset: 0 };
  const match = tokenPattern.exec(token);
  if (match === null) return null;
  return { emailIndex: Number(match[1]), eventOffset: Number(match[2]) };
}

function isPositionIndex(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= 999_999;
}

/** Trimmed, lowercased, unique and sorted, so an index names the same
 * address on every call that receives the same candidates. */
export function calendlyCatchUpEmails(
  emails: readonly string[],
): readonly string[] {
  const unique = new Set<string>();
  for (const email of emails) {
    const normalised = email.trim().toLowerCase();
    if (normalised.length > 0) unique.add(normalised);
  }
  return [...unique].sort();
}

/** Whether the allowance a response reported leaves room for another request. */
export function hasCalendlyRequestRoom(
  rateLimit: BookingRateLimit | null,
  reserve: number,
): boolean {
  return rateLimit?.remaining == null || rateLimit.remaining > reserve;
}

export type CalendlyRateLimitPause =
  | Readonly<{ action: "continue" }>
  | Readonly<{ action: "wait"; seconds: number }>
  | Readonly<{ action: "stop" }>;

export type CalendlyRateLimitPauseOptions = Readonly<{
  reserve: number;
  /** A longer wait stops the run; the next hourly run resumes it. */
  maxWaitSeconds: number;
  /** Used when Calendly gave no reset time: its window is one minute. */
  defaultWaitSeconds: number;
}>;

export const calendlyRateLimitPauseOptions: CalendlyRateLimitPauseOptions =
  Object.freeze({ reserve: 5, maxWaitSeconds: 90, defaultWaitSeconds: 60 });

/**
 * What the catch-up loop does after a page or a rate-limited failure: carry on,
 * sleep until the window resets, or stop and resume next hour.
 */
export function calendlyRateLimitPause(
  rateLimit: BookingRateLimit | null | undefined,
  now: Date,
  options: CalendlyRateLimitPauseOptions = calendlyRateLimitPauseOptions,
): CalendlyRateLimitPause {
  if (rateLimit == null || hasCalendlyRequestRoom(rateLimit, options.reserve)) {
    return { action: "continue" };
  }
  const resetMs =
    rateLimit.resetAt === null ? Number.NaN : Date.parse(rateLimit.resetAt);
  const seconds = Number.isNaN(resetMs)
    ? options.defaultWaitSeconds
    : Math.max(1, Math.ceil((resetMs - now.getTime()) / 1000));
  return seconds > options.maxWaitSeconds
    ? { action: "stop" }
    : { action: "wait", seconds };
}

type CalendlyStep = "list_scheduled_events" | "list_event_invitees";

/**
 * One page of the hourly Calendly catch-up, run inside the adapter's
 * `listChanges`. For each candidate email it lists the connected user's events
 * with that invitee from `windowStart` (inclusive, PRO-825 C5), then that
 * invitee on each event, so it never requests an unrelated meeting. It stops
 * at `maxRequests` once it has read at least one event, when Calendly's
 * allowance reaches the reserve, or on a 429 after progress, and returns a page
 * token holding only its position: Calendly's own page tokens are not kept,
 * since nothing shows they cannot encode the invitee email they were issued
 * for. An event is the unit of progress: one cut short is read again from its
 * start, which the booking door absorbs.
 */
export async function listCalendlyChanges<
  TEvent extends Readonly<{ uri: string }>,
  TInvitee,
>(
  client: CalendlyCatchUpClient<TEvent, TInvitee>,
  query: BookingChangeQuery,
  limits: CalendlyCatchUpLimits = calendlyCatchUpLimits,
): Promise<BookingProviderResult<BookingChangePage>> {
  if (query.providerUserId === null) {
    return failed("calendly_user_missing", false);
  }
  const start = decodeCalendlyCatchUpToken(query.pageToken);
  if (start === null) return failed("calendly_page_token_invalid", false);

  const userUri = query.providerUserId;
  const emails = calendlyCatchUpEmails(query.candidateEmails);
  const changes: MeetingBookingChange[] = [];
  let emailIndex = start.emailIndex;
  let eventOffset = start.eventOffset;
  let requests = 0;
  let rateLimit: BookingRateLimit | null = null;

  const progressed = () =>
    emailIndex !== start.emailIndex || eventOffset !== start.eventOffset;
  // The cap applies once the call has moved: skipping back to a resumed
  // offset re-reads earlier event pages, and a call that could not get past
  // them would never progress. Calendly's own allowance always applies.
  const hasRoom = () =>
    (requests < limits.maxRequests || !progressed()) &&
    hasCalendlyRequestRoom(rateLimit, limits.reserve);

  const page = (
    pageRateLimit: BookingRateLimit | null,
  ): BookingProviderResult<BookingChangePage> => ({
    outcome: "ok",
    value: {
      changes,
      nextPageToken:
        emailIndex < emails.length
          ? encodeCalendlyCatchUpToken({ emailIndex, eventOffset })
          : null,
      nextCursor: null,
      rateLimit: pageRateLimit,
    },
  });

  const refused = (
    result: Exclude<CalendlyCallResult<unknown>, { outcome: "ok" }>,
    step: CalendlyStep,
  ): BookingProviderResult<BookingChangePage> => {
    if (result.outcome === "unauthorized") {
      return { outcome: "unauthorized", status: result.status, step };
    }
    if (result.outcome === "failed") {
      return failed(result.errorCode, result.retryable);
    }
    const exhausted: BookingRateLimit = {
      remaining: 0,
      resetAt: result.rateLimit?.resetAt ?? null,
    };
    return progressed()
      ? page(exhausted)
      : { ...failed("calendly_rate_limited", true), rateLimit: exhausted };
  };

  emails: while (emailIndex < emails.length) {
    const inviteeEmail = emails[emailIndex]!;
    let eventsPageToken: string | null = null;
    let pageStartOffset = 0;
    for (;;) {
      if (!hasRoom()) break emails;
      requests += 1;
      const events = await client.listScheduledEvents({
        userUri,
        inviteeEmail,
        minStartTime: query.windowStart,
        pageToken: eventsPageToken,
      });
      if (events.outcome !== "ok") {
        return refused(events, "list_scheduled_events");
      }
      rateLimit = events.rateLimit ?? rateLimit;

      const items = events.value.items;
      for (
        let index = Math.max(0, eventOffset - pageStartOffset);
        index < items.length;
        index += 1
      ) {
        const event = items[index]!;
        const eventChanges: MeetingBookingChange[] = [];
        let inviteesPageToken: string | null = null;
        do {
          if (!hasRoom()) break emails;
          requests += 1;
          const invitees = await client.listEventInvitees({
            eventUri: event.uri,
            inviteeEmail,
            pageToken: inviteesPageToken,
          });
          if (invitees.outcome !== "ok") {
            return refused(invitees, "list_event_invitees");
          }
          rateLimit = invitees.rateLimit ?? rateLimit;
          for (const invitee of invitees.value.items) {
            const change = client.project(event, invitee);
            if (change !== null) eventChanges.push(change);
          }
          inviteesPageToken = invitees.value.nextPageToken;
        } while (inviteesPageToken !== null);
        changes.push(...eventChanges);
        eventOffset = pageStartOffset + index + 1;
      }

      if (events.value.nextPageToken === null) break;
      pageStartOffset += items.length;
      eventsPageToken = events.value.nextPageToken;
    }
    emailIndex += 1;
    eventOffset = 0;
  }

  return page(rateLimit);
}

function failed(
  errorCode: string,
  retryable: boolean,
): Readonly<{ outcome: "failed"; errorCode: string; retryable: boolean }> {
  return { outcome: "failed", errorCode, retryable };
}
