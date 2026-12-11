import type { MeetingBookingChange } from "@provena/contracts";

import type {
  BookingChangePage,
  BookingChangeQuery,
  BookingCursorInvalid,
  BookingProviderResult,
  BookingRateLimit,
} from "./ports.ts";

/** One page of a Calendly collection. Calendly's page token stays inside one
 * `listCalendlyChanges` call and is never returned from it. */
export type CalendlyPage<T> = Readonly<{
  items: readonly T[];
  nextPageToken: string | null;
}>;

/**
 * One Calendly request as the catch-up reads it: `rate_limited` is a 429,
 * `refused` a refusal of the connection itself (a 403 for a missing scope or a
 * refused account), and `failed` a failure of this one request.
 */
export type CalendlyCallResult<T> =
  | Readonly<{ outcome: "ok"; value: T; rateLimit: BookingRateLimit | null }>
  | Readonly<{ outcome: "rate_limited"; rateLimit: BookingRateLimit | null }>
  | Readonly<{ outcome: "unauthorized"; status: 401 | 403 }>
  | Readonly<{ outcome: "refused"; errorCode: string }>
  | Readonly<{ outcome: "failed"; errorCode: string; retryable: boolean }>;

/**
 * The Calendly requests the catch-up makes. Offsets in the stored position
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
  /** Requests one run may make once it has moved. */
  maxRequests: number;
  /** Requests left in Calendly's window at which the run stops. The limit is
   * per user and shared with the hiring manager's other integrations. */
  reserve: number;
  /** The longest wait for Calendly's window to reset after a 429 before the
   * request is sent again, once per run. A longer or unknown wait stops the
   * run. */
  maxWaitSeconds: number;
}>;

/**
 * Calendly allows 50 requests a minute per user on Free and 500 on paid plans.
 * Forty leaves the hiring manager's other integrations ten of a Free minute
 * and keeps one hourly run far inside its step budget; a short reset is
 * waited for once rather than ending the run.
 */
export const calendlyCatchUpLimits: CalendlyCatchUpLimits = Object.freeze({
  maxRequests: 40,
  reserve: 5,
  maxWaitSeconds: 15,
});

export type CalendlyCatchUpOptions = Readonly<{
  limits?: CalendlyCatchUpLimits;
  now: () => Date;
  sleep: (milliseconds: number) => Promise<void>;
}>;

/** Where a catch-up stopped: the candidate email by its index in the sorted
 * list, and the events of that email already read. Numbers only, so the token
 * that carries it can never hold an email address. */
export type CalendlyCatchUpPosition = Readonly<{
  emailIndex: number;
  eventOffset: number;
}>;

const tokenPrefix = "calendly.v1";
// private.finish_booking_sync stores only a token of this shape.
const tokenPattern = /^calendly\.v1\.(\d{1,6})\.(\d{1,9})$/u;
const maximumEmailIndex = 999_999;
const maximumEventOffset = 999_999_999;
const start: CalendlyCatchUpPosition = Object.freeze({
  emailIndex: 0,
  eventOffset: 0,
});

export function encodeCalendlyCatchUpToken(
  position: CalendlyCatchUpPosition,
): string {
  if (!isPositionIndex(position.emailIndex, maximumEmailIndex)) {
    throw new RangeError("Calendly catch-up email index is out of range.");
  }
  if (!isPositionIndex(position.eventOffset, maximumEventOffset)) {
    throw new RangeError("Calendly catch-up event offset is out of range.");
  }
  return `${tokenPrefix}.${position.emailIndex}.${position.eventOffset}`;
}

/** The start for a null token, the position for a valid one, otherwise null. */
export function decodeCalendlyCatchUpToken(
  token: string | null,
): CalendlyCatchUpPosition | null {
  if (token === null) return start;
  const match = tokenPattern.exec(token);
  if (match === null) return null;
  return { emailIndex: Number(match[1]), eventOffset: Number(match[2]) };
}

function isPositionIndex(value: number, maximum: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

/** Trimmed, lowercased, unique and sorted, so an index names the same
 * address on every run that receives the same candidates. */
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

function hasRequestRoom(
  rateLimit: BookingRateLimit | null,
  reserve: number,
): boolean {
  return rateLimit?.remaining == null || rateLimit.remaining > reserve;
}

/** Whole seconds until Calendly's window resets, at least one; null when
 * Calendly gave no usable reset time. */
function secondsUntilReset(
  rateLimit: BookingRateLimit | null,
  now: Date,
): number | null {
  const resetMs =
    rateLimit?.resetAt == null ? Number.NaN : Date.parse(rateLimit.resetAt);
  if (Number.isNaN(resetMs)) return null;
  return Math.max(1, Math.ceil((resetMs - now.getTime()) / 1000));
}

type CalendlyStep = "list_scheduled_events" | "list_event_invitees";

/** Consecutive candidates failing with one code that make it a fault of the
 * whole connection rather than of their data. */
export const runWideFaultCandidates = 3;

/**
 * One hourly run of the Calendly catch-up, inside the adapter's
 * `listChanges`. It starts where the stored position (`query.cursor`) left
 * off and, for each candidate email, lists the connected user's events with
 * that invitee from `windowStart` (inclusive, PRO-825 C5), then that invitee on
 * each event, so it never requests an unrelated meeting.
 *
 * It stops at `maxRequests` once it has moved, when Calendly's allowance
 * reaches the reserve, or on a 429, after waiting once for a reset no more than
 * `maxWaitSeconds` away. Stopping is never a failure: the page carries what was
 * read and, as `nextCursor`, the position to resume from next hour. Once the
 * last candidate is read the position wraps to the start, so the next run
 * begins a fresh cycle. `nextPageToken` is always null: one run is one page.
 *
 * An event is the unit of progress: one cut short is read again from its
 * start, which the booking door absorbs. The window start moves with the
 * clock, so an event that leaves the window between runs can shift a resumed
 * offset past one event; the next cycle reads it.
 */
export async function listCalendlyChanges<
  TEvent extends Readonly<{ uri: string }>,
  TInvitee,
>(
  client: CalendlyCatchUpClient<TEvent, TInvitee>,
  query: BookingChangeQuery,
  options: CalendlyCatchUpOptions,
): Promise<BookingProviderResult<BookingChangePage> | BookingCursorInvalid> {
  const limits = options.limits ?? calendlyCatchUpLimits;
  if (query.providerUserId === null) {
    return failed("calendly_user_missing", false);
  }
  const from = decodeCalendlyCatchUpToken(query.cursor);
  if (from === null) return { outcome: "cursor_invalid" };

  const userUri = query.providerUserId;
  const emails = calendlyCatchUpEmails(query.candidateEmails);
  const changes: MeetingBookingChange[] = [];
  let emailIndex = from.emailIndex;
  let eventOffset = from.eventOffset;
  let requests = 0;
  let waited = false;
  let rateLimit: BookingRateLimit | null = null;
  let skippedCandidates = 0;
  let faultStreak: Readonly<{
    errorCode: string;
    candidates: number;
    from: CalendlyCatchUpPosition;
  }> | null = null;

  const progressed = () =>
    emailIndex !== from.emailIndex || eventOffset !== from.eventOffset;
  // The cap applies once the run has moved: skipping back to a resumed offset
  // re-reads earlier event pages, and a run that could not get past them would
  // never progress. Calendly's own allowance always applies.
  const hasRoom = () =>
    (requests < limits.maxRequests || !progressed()) &&
    hasRequestRoom(rateLimit, limits.reserve);

  /** Sends one request, and once per run sends it again after a short wait
   * for Calendly's window to reset. */
  const send = async <T>(
    request: () => Promise<CalendlyCallResult<T>>,
  ): Promise<CalendlyCallResult<T>> => {
    requests += 1;
    const result = await request();
    if (result.outcome !== "rate_limited" || waited) return result;
    const seconds = secondsUntilReset(result.rateLimit, options.now());
    if (seconds === null || seconds > limits.maxWaitSeconds) return result;
    waited = true;
    await options.sleep(seconds * 1000);
    requests += 1;
    return request();
  };

  /** What was read, the position to resume from and, when the run stopped
   * on a failure that should mark the connection unhealthy, that failure. */
  const page = (
    failure: Readonly<{ errorCode: string }> | null = null,
    at: CalendlyCatchUpPosition = { emailIndex, eventOffset },
  ): BookingProviderResult<BookingChangePage> => ({
    outcome: "ok",
    value: {
      changes,
      nextPageToken: null,
      nextCursor: encodeCalendlyCatchUpToken(
        at.emailIndex < emails.length ? at : start,
      ),
      rateLimit,
      skippedCandidates,
      failure,
    },
  });

  const refused = (
    result: Exclude<CalendlyCallResult<unknown>, { outcome: "ok" }>,
    step: CalendlyStep,
  ): BookingProviderResult<BookingChangePage> => {
    if (result.outcome === "unauthorized") {
      return { outcome: "unauthorized", status: result.status, step };
    }
    if (result.outcome === "refused") return failed(result.errorCode, false);
    // A failure worth retrying (a 5xx, a timeout) ends the run unhealthy but
    // keeps what was read and where it stopped, so one candidate whose
    // requests keep failing cannot pin every later run to the first email.
    if (result.outcome === "failed")
      return page({ errorCode: result.errorCode });
    rateLimit = { remaining: 0, resetAt: result.rateLimit?.resetAt ?? null };
    return page();
  };

  // A request Calendly will never answer for this candidate (a 400 for an
  // address it will not filter on, an answer that does not parse) is a fault in
  // that candidate's data, not in the connection: reconnecting cannot fix it,
  // so marking the connection unhealthy would ask the hiring manager for the
  // wrong action, and failing the run would resume at the same email every
  // hour and never reach the candidates after it. The email is skipped for this
  // cycle, the events read before it are kept, and the next cycle tries it
  // again. Connection refusals and credential refusals still end the run.
  //
  // A failure worth retrying (a 5xx, a timeout) after the run has moved ends
  // the run at that candidate, keeping its position. The same failure before
  // the run has moved is the candidate the last run stopped at failing again,
  // so it is skipped like a fault in its data: one candidate whose requests
  // keep timing out can then never pin the Company at that email.
  //
  // The same code on several candidates in a row is no longer about their
  // data: a response Calendly changed shape for, or a refusal of the user, fails
  // every candidate alike. Consecutive candidates rather than every candidate
  // of the run decide it, so one bad address never marks a connection with few
  // candidates unhealthy, while a fault for everyone stops at the third
  // candidate it reaches, keeping the position where the streak began.
  const candidateFault = (
    result: Exclude<CalendlyCallResult<unknown>, { outcome: "ok" }>,
  ): result is Extract<CalendlyCallResult<unknown>, { outcome: "failed" }> =>
    result.outcome === "failed" && (!result.retryable || !progressed());
  const skipEmail = () => {
    emailIndex += 1;
    eventOffset = 0;
  };
  /** Skips the candidate, or answers the page that stops the run when the
   * same fault has now failed `runWideFaultCandidates` candidates in a row. */
  const skipForFault = (
    errorCode: string,
  ): BookingProviderResult<BookingChangePage> | null => {
    skippedCandidates += 1;
    faultStreak =
      faultStreak?.errorCode === errorCode
        ? { ...faultStreak, candidates: faultStreak.candidates + 1 }
        : { errorCode, candidates: 1, from: { emailIndex, eventOffset } };
    if (faultStreak.candidates >= runWideFaultCandidates)
      return page({ errorCode }, faultStreak.from);
    skipEmail();
    return null;
  };

  emails: while (emailIndex < emails.length) {
    const inviteeEmail = emails[emailIndex]!;
    let eventsPageToken: string | null = null;
    let pageStartOffset = 0;
    for (;;) {
      if (!hasRoom()) break emails;
      const pageToken: string | null = eventsPageToken;
      const events: CalendlyCallResult<CalendlyPage<TEvent>> = await send(() =>
        client.listScheduledEvents({
          userUri,
          inviteeEmail,
          minStartTime: query.windowStart,
          pageToken,
        }),
      );
      if (events.outcome !== "ok") {
        if (!candidateFault(events))
          return refused(events, "list_scheduled_events");
        const stopped = skipForFault(events.errorCode);
        if (stopped !== null) return stopped;
        continue emails;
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
          const inviteePageToken: string | null = inviteesPageToken;
          const invitees: CalendlyCallResult<CalendlyPage<TInvitee>> =
            await send(() =>
              client.listEventInvitees({
                eventUri: event.uri,
                inviteeEmail,
                pageToken: inviteePageToken,
              }),
            );
          if (invitees.outcome !== "ok") {
            if (!candidateFault(invitees))
              return refused(invitees, "list_event_invitees");
            const stopped = skipForFault(invitees.errorCode);
            if (stopped !== null) return stopped;
            continue emails;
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
    // A candidate read to the end breaks any streak of faults.
    faultStreak = null;
    skipEmail();
  }

  return page();
}

function failed(
  errorCode: string,
  retryable: boolean,
): Readonly<{ outcome: "failed"; errorCode: string; retryable: boolean }> {
  return { outcome: "failed", errorCode, retryable };
}
