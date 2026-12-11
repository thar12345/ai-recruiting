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
  /** The allowance a run assumes when Calendly sends no rate-limit headers,
   * as on the free sandbox the spike used: the run then counts its own
   * requests against it, less the reserve. */
  assumedAllowance: number;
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
  assumedAllowance: 50,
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
 * (or, without rate-limit headers, `assumedAllowance` counted by the run)
 * reaches the reserve, or on a 429, after waiting once for a reset no more than
 * `maxWaitSeconds` away. Stopping is never a failure: the page carries what was
 * read and, as `nextCursor`, the position to resume from next hour. A run
 * carries on past the last candidate to the first and tries each candidate at
 * most once, so it covers at most the whole list and, when it does, stores the
 * position it began at. `nextPageToken` is always null: one run is one page.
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
  // A stored position past a list that has since shrunk starts the list over.
  const resumeAt = from.emailIndex < emails.length ? from : start;
  let emailIndex = resumeAt.emailIndex;
  let eventOffset = resumeAt.eventOffset;
  /** Candidates this run has finished with, read to the end or skipped. */
  let visited = 0;
  let requests = 0;
  let waited = false;
  let rateLimit: BookingRateLimit | null = null;
  let skippedCandidates = 0;
  let answered = false;
  let faultStreak: Readonly<{
    errorCode: string;
    candidates: number;
  }> | null = null;

  const progressed = () => visited > 0 || eventOffset !== resumeAt.eventOffset;
  // The cap applies once the run has moved: skipping back to a resumed offset
  // re-reads earlier event pages, and a run that could not get past them would
  // never progress. Calendly's own allowance always applies; without one, the
  // run counts its own requests against the assumed allowance.
  const hasRoom = () =>
    (requests < limits.maxRequests || !progressed()) &&
    (rateLimit?.remaining == null
      ? requests < limits.assumedAllowance - limits.reserve
      : hasRequestRoom(rateLimit, limits.reserve));

  /** Notes whether Calendly has answered any request of this run. */
  const answer = <T>(result: CalendlyCallResult<T>): CalendlyCallResult<T> => {
    if (result.outcome === "ok") answered = true;
    return result;
  };
  /** Sends one request, and once per run sends it again after a short wait
   * for Calendly's window to reset. */
  const send = async <T>(
    request: () => Promise<CalendlyCallResult<T>>,
  ): Promise<CalendlyCallResult<T>> => {
    requests += 1;
    const result = await request();
    if (result.outcome !== "rate_limited" || waited) return answer(result);
    const seconds = secondsUntilReset(result.rateLimit, options.now());
    if (seconds === null || seconds > limits.maxWaitSeconds) return result;
    waited = true;
    await options.sleep(seconds * 1000);
    requests += 1;
    return answer(await request());
  };

  /** What was read, the position to resume from and, when the run stopped
   * on a failure that should mark the connection unhealthy, that failure. */
  const page = (
    failure: Readonly<{ errorCode: string }> | null = null,
  ): BookingProviderResult<BookingChangePage> => ({
    outcome: "ok",
    value: {
      changes,
      nextPageToken: null,
      nextCursor: encodeCalendlyCatchUpToken(
        emails.length > 0 ? { emailIndex, eventOffset } : start,
      ),
      rateLimit,
      skippedCandidates,
      answered,
      failure,
    },
  });

  const refused = (
    result: Exclude<CalendlyCallResult<unknown>, { outcome: "ok" | "failed" }>,
    step: CalendlyStep,
  ): BookingProviderResult<BookingChangePage> => {
    if (result.outcome === "unauthorized") {
      return { outcome: "unauthorized", status: result.status, step };
    }
    if (result.outcome === "refused") return failed(result.errorCode, false);
    rateLimit = { remaining: 0, resetAt: result.rateLimit?.resetAt ?? null };
    return page();
  };

  // Any other failure of one candidate's request, retryable or not, skips
  // that candidate, keeps the events read before it and carries on in the same
  // run; a later run tries it again. A refusal of the credential (401) or of
  // the connection (403) and a 429 keep their own handling above.
  //
  // One candidate failing is about that candidate: a 400 for an address
  // Calendly will not filter on, an answer that does not parse, or a request
  // that keeps timing out. Reconnecting cannot fix any of them, so the
  // connection stays healthy and the candidate only counts in
  // `skippedCandidates`. The same code on three candidates in a row is a fault
  // of the whole connection instead (an outage fails every request, a
  // response Calendly changed shape for fails every candidate): the run ends
  // degraded with that code, storing the position past the third, so the next
  // run moves on while a lasting fault fails the next three as well and keeps
  // the connection degraded. Because a run carries on past the end of the
  // list, the streak sees three candidates from any starting point once the
  // Company has three; one or two failing candidates never degrade it.
  /** Moves to the next candidate, past the end of the list to its start. */
  const skipEmail = () => {
    visited += 1;
    emailIndex = (emailIndex + 1) % emails.length;
    eventOffset = 0;
  };
  /** Skips the candidate, and answers the page that ends the run when one
   * code has now failed `runWideFaultCandidates` candidates in a row. */
  const skipForFault = (
    fault: Extract<CalendlyCallResult<unknown>, { outcome: "failed" }>,
  ): BookingProviderResult<BookingChangePage> | null => {
    const { errorCode } = fault;
    skippedCandidates += 1;
    skipEmail();
    faultStreak =
      faultStreak?.errorCode === errorCode
        ? { ...faultStreak, candidates: faultStreak.candidates + 1 }
        : { errorCode, candidates: 1 };
    return faultStreak.candidates >= runWideFaultCandidates
      ? page({ errorCode })
      : null;
  };

  // One run tries each candidate at most once: from where the last run
  // stopped, past the end of the list to its start, until it is back where it
  // began or its budget runs out.
  emails: while (visited < emails.length) {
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
        if (events.outcome !== "failed")
          return refused(events, "list_scheduled_events");
        const stopped = skipForFault(events);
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
            if (invitees.outcome !== "failed")
              return refused(invitees, "list_event_invitees");
            const stopped = skipForFault(invitees);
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
