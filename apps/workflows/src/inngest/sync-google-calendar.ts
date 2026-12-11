import { randomUUID } from "node:crypto";

import {
  googleCalendarFirstSyncPageCap,
  syncGoogleCalendarPage,
  type GoogleCalendarSyncPageResult,
} from "@provena/application";
import {
  bookingSyncRequestedEnvelopeSchema,
  bookingSyncRequestedEventName,
} from "@provena/contracts";
import { eventType, RetryAfterError, type Inngest } from "inngest";

import type { GoogleCalendarRuntime } from "../lib/google-calendar";
import { workflowsLogger } from "../observability";

export const bookingSyncRequestedEvent = eventType(
  bookingSyncRequestedEventName,
  { schema: bookingSyncRequestedEnvelopeSchema, version: "1" },
);

/**
 * A page re-applies idempotently and the claim fences a second run, so a
 * retried page is harmless; three retries ride out Google's transient 429s
 * and 5xx before the last attempt settles the connection degraded.
 */
export const syncGoogleCalendarRetries = 3;
/** A refresh lease lasts a minute; a busy one is retried after it lapses. */
const busyRetryDelay = "65s";
/** Runs across every connection at once, so a sweep that requests many syncs
 * paces them rather than sending a burst of Google calls and database
 * claims. */
export const syncGoogleCalendarConcurrency = 4;

type PageStepOutput = Readonly<{
  pageToken: string | null;
  done: boolean;
  restartFull: boolean;
}>;

/**
 * Reads one Google Calendar's changes since its sync token, page by page, and
 * applies the ones about candidates through `private.apply_meeting_booking`.
 * A connection without a sync token gets a first sync of the last 30 days,
 * capped at 40 pages; a 410 clears the token and runs that first sync once.
 *
 * Every run answers a `provena/booking.sync.requested.v1` row, written by a
 * push ping or by `sweep-google-calendar-syncs-v1` for a due connection. The
 * debounce makes a burst of pings one run, 30 seconds after the last and at
 * most five minutes behind a steady stream; one run per connection and four
 * in all at a time, and the database claim fences a run against any other. Each page is one
 * step: the candidate emails, events and tokens stay inside it, and its
 * output is only the next page token and two flags.
 */
export function createSyncGoogleCalendar(
  inngest: Inngest,
  runtime: GoogleCalendarRuntime,
) {
  return inngest.createFunction(
    {
      id: "sync-google-calendar-v1",
      name: "Sync Google Calendar bookings",
      retries: syncGoogleCalendarRetries,
      concurrency: [
        { limit: syncGoogleCalendarConcurrency },
        { key: "event.data.recordId", limit: 1 },
      ],
      debounce: { key: "event.data.recordId", period: "30s", timeout: "5m" },
      triggers: [bookingSyncRequestedEvent],
    },
    async ({ attempt, event, step }) => {
      const deps = runtime.sync;
      if (!runtime.available || deps === null) return { available: false };
      const connectionId = event.data.recordId;
      // Minted inside the step: the body re-runs for every step and only a
      // step's result is memoized. `startedAt` keeps the 30-day window fixed
      // across a run's pages.
      const { claimToken, claimed, startedAt } = await step.run(
        "claim-google-calendar-sync",
        async () => {
          const token = randomUUID();
          try {
            const claims = await deps.store.claimGoogleCalendarSync(
              connectionId,
              token,
            );
            return {
              claimToken: token,
              claimed: claims.length === 1,
              startedAt: deps.now().toISOString(),
            };
          } catch {
            throw new Error("google_calendar_sync_claim_failed");
          }
        },
      );
      // Not claimable: another run holds it, or it waits for a reconnect.
      // A pending request stays for the sweep to ask again.
      if (!claimed) return { available: true, claimed: false, pages: 0 };

      const syncPage = (
        stepId: string,
        pageToken: string | null,
        pageNumber: number,
      ) =>
        step.run(stepId, async (): Promise<PageStepOutput> => {
          let result: GoogleCalendarSyncPageResult;
          try {
            result = await syncGoogleCalendarPage(deps, {
              connectionId,
              claimToken,
              pageToken,
              pageNumber,
              startedAt,
              lastAttempt: attempt >= syncGoogleCalendarRetries,
            });
          } catch {
            // Run history keeps the code only: a driver error can carry values.
            if (attempt < syncGoogleCalendarRetries)
              throw new Error("google_calendar_sync_failed");
            // The last attempt settles the connection degraded rather than
            // leaving its claim to lapse into the same failure.
            await deps.store
              .finishBookingSync(connectionId, claimToken, {
                outcome: "failed",
                errorCode: "google_calendar_sync_failed",
                revoked: false,
              })
              .catch(() => "claim_lost");
            return { pageToken: null, done: true, restartFull: false };
          }
          workflowsLogger.info(
            {
              applied: result.applied,
              connection_id: connectionId,
              dropped: result.dropped,
              error_code: result.errorCode,
              outcome: result.outcome,
              page_number: pageNumber,
            },
            "google_calendar_sync_page",
          );
          // A lease still busy after the last retry leaves the claim to lapse;
          // the sweep requests the connection again ten minutes later.
          if (result.outcome === "retry" && attempt < syncGoogleCalendarRetries)
            throw result.errorCode === "google_calendar_token_busy"
              ? new RetryAfterError(result.errorCode, busyRetryDelay)
              : new Error(result.errorCode ?? "google_calendar_sync_retry");
          return {
            pageToken: result.nextPageToken,
            done: result.done || result.outcome === "retry",
            restartFull: result.restartFull,
          };
        });

      let pages = 0;
      let restarted = false;
      let pageToken: string | null = null;
      // The page use case fails the sync at the cap, so the bound only guards
      // against a contract break.
      for (
        let pageNumber = 1;
        pageNumber <= googleCalendarFirstSyncPageCap;
        pageNumber += 1
      ) {
        const page: PageStepOutput = await syncPage(
          `${restarted ? "full-page" : "page"}-${pageNumber}`,
          pageToken,
          pageNumber,
        );
        pages += 1;
        if (page.restartFull && !restarted) {
          restarted = true;
          pageToken = null;
          pageNumber = 0;
          continue;
        }
        if (page.done) break;
        pageToken = page.pageToken;
      }
      return { available: true, claimed: true, pages };
    },
  );
}
