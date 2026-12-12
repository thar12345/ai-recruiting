import { cron, type Inngest } from "inngest";

import type { GoogleCalendarRuntime } from "../lib/google-calendar";

export const sweepGoogleCalendarSyncsSchedule = "*/5 * * * *";
/**
 * A retry repeats one statement that never requests a connection twice
 * within fifteen minutes, and the next sweep is five minutes away.
 */
export const sweepGoogleCalendarSyncsRetries = 3;
/**
 * Each requested connection syncs in its own run, so a sweep asks for up to
 * 600 syncs an hour: enough for that many connections on their hourly spread.
 */
export const sweepGoogleCalendarSyncsLimit = 50;

/**
 * Requests a sync for each Google Calendar connection that is due: never
 * synced, reconnected, left with a lapsed claim, past its jittered hourly
 * interval, or holding a request whose event was lost fifteen minutes ago.
 * `private.request_due_google_calendar_syncs` decides, records the pending
 * request and writes one outbox row per connection in the same transaction;
 * `sync-google-calendar-v1` does the sync. Its output is a count only.
 */
export function createSweepGoogleCalendarSyncs(
  inngest: Inngest,
  runtime: GoogleCalendarRuntime,
) {
  return inngest.createFunction(
    {
      id: "sweep-google-calendar-syncs-v1",
      name: "Request due Google Calendar syncs",
      retries: sweepGoogleCalendarSyncsRetries,
      concurrency: 1,
      triggers: [cron(sweepGoogleCalendarSyncsSchedule)],
    },
    async ({ step }) => {
      const deps = runtime.sync;
      // Where no worker can sync, a request would only wait.
      if (!runtime.available || deps === null) return { available: false };
      const requested = await step.run(
        "request-due-google-calendar-syncs",
        async () => {
          try {
            return await deps.store.requestDueGoogleCalendarSyncs(
              sweepGoogleCalendarSyncsLimit,
            );
          } catch {
            // Run history keeps the code only: a driver error can carry values.
            throw new Error("google_calendar_sync_request_failed");
          }
        },
      );
      return { available: true, requested };
    },
  );
}
