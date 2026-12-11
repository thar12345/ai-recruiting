import type {
  GoogleCalendarSyncFilter,
  GoogleCalendarSyncStore,
} from "@provena/application";

import { document, identifier } from "./booking-repository-values.ts";
import {
  fail,
  normalizeUuidInput,
  readInteger,
  readMember,
  readRecord,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

/** `private.booking_identifier_is_valid('google_calendar', 'subscription', …)`. */
const channelIdPattern = /^[A-Za-z0-9_-]{1,64}$/u;
/** `private.booking_identifier_is_valid('google_calendar', 'booking_uid', …)`. */
const eventIdPattern = /^[A-Za-z0-9_-]{1,1024}$/u;

/** `private.request_due_google_calendar_syncs` requests 1 to 100 per call. */
const maximumDueRequestLimit = 100;

/** The sync doors this repository owns. The booking sync claim, apply and
 * finish doors and the token lease belong to the provider-neutral
 * repositories. */
export type GoogleCalendarWorkerRepository = Omit<
  GoogleCalendarSyncStore,
  "loadBookingSyncClaim" | "applyMeetingBooking" | "finishBookingSync"
>;

function readList(value: unknown, limit: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > limit) fail();
  return value;
}

/** A lowercased address the filter can match, or null: a contact method has
 * no format constraint, and one bad address must not stop a connection's
 * sync. Never echoed into an error. */
function candidateEmail(value: unknown): string | null {
  if (typeof value !== "string") fail();
  return value.length > 0 &&
    value.length <= 254 &&
    value === value.toLowerCase()
    ? value
    : null;
}
function eventId(value: unknown): string {
  if (typeof value !== "string" || !eventIdPattern.test(value)) fail();
  return value;
}

function syncFilter(value: unknown): GoogleCalendarSyncFilter | null {
  if (value === null) return null;
  const row = readRecord(value, ["candidateEmails", "storedUids"]);
  if (!Array.isArray(row.candidateEmails) || !Array.isArray(row.storedUids))
    fail();
  return {
    candidateEmails: row.candidateEmails.flatMap((email) => {
      const usable = candidateEmail(email);
      return usable === null ? [] : [usable];
    }),
    storedUids: row.storedUids.map(eventId),
  };
}

export function createGoogleCalendarWorkerRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): GoogleCalendarWorkerRepository {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    // The door keeps a limit argument from when it also swept; a claim by
    // id takes at most one connection.
    claimGoogleCalendarSync: (connectionId, claimToken) =>
      run(async () => {
        const requested = identifier(connectionId);
        const value = document(
          await execute`select private.claim_google_calendar_sync(${requested}::uuid, ${identifier(claimToken)}::uuid, ${1}::integer) as value`,
        );
        return readList(value, 1).map((item) => {
          const claimed = readUuid(
            readRecord(item, ["connectionId"]).connectionId,
          );
          if (claimed !== requested) fail();
          return { connectionId: claimed };
        });
      }),
    requestDueGoogleCalendarSyncs: (limit) =>
      run(async () => {
        const bound = readInteger(limit, 1, maximumDueRequestLimit);
        return readInteger(
          document(
            await execute`select private.request_due_google_calendar_syncs(${bound}::integer) as value`,
          ),
          0,
          bound,
        );
      }),
    loadGoogleCalendarSyncFilter: (connectionId, claimToken) =>
      run(async () =>
        syncFilter(
          document(
            await execute`select private.load_google_calendar_sync_filter(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid) as value`,
          ),
        ),
      ),
    resetGoogleCalendarSyncToken: (connectionId, claimToken) =>
      run(async () =>
        readMember(
          document(
            await execute`select private.reset_google_calendar_sync_token(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid) as value`,
          ),
          ["reset", "claim_lost"] as const,
        ),
      ),
    // Both values come from Google's request. The door answers unknown for a
    // malformed one, so the same answer is given without a query.
    requestBookingSync: (connectionPublicId, pingChannelId) =>
      run(async () => {
        const publicId = normalizeUuidInput(connectionPublicId);
        if (publicId === null || !channelIdPattern.test(pingChannelId))
          return "unknown";
        return readMember(
          document(
            await execute`select private.request_booking_sync(${publicId}::uuid, ${pingChannelId}::text) as value`,
          ),
          ["requested", "already_pending", "unknown"] as const,
        );
      }),
  };
}
