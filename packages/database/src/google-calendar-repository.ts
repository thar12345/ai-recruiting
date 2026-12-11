import type {
  GoogleCalendarChannelSettled,
  GoogleCalendarRenewalClaim,
  GoogleCalendarRenewalStore,
  GoogleCalendarSyncFilter,
  GoogleCalendarSyncStore,
} from "@provena/application";

import {
  document,
  envelope,
  identifier,
  outcomeOf,
} from "./booking-repository-values.ts";
import {
  fail,
  normalizeUuidInput,
  readInteger,
  readMember,
  readRecord,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

/** A provider error code, as the doors accept it. */
const errorCodePattern = /^[a-z][a-z0-9_]{0,63}$/u;
/** The renewal claim accepts between 1 and 50 connections per call. */
const maximumClaimLimit = 50;
/** `private.booking_identifier_is_valid('google_calendar', 'subscription', …)`. */
const channelIdPattern = /^[A-Za-z0-9_-]{1,64}$/u;
/** `private.booking_identifier_is_valid('google_calendar', 'booking_uid', …)`. */
const eventIdPattern = /^[A-Za-z0-9_-]{1,1024}$/u;
/** The settle door's `^[[:graph:]]+$`, at most 512 characters. */
const resourceIdPattern = /^[^\s\p{Cc}]{1,512}$/u;
const timestampPattern =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$/u;

/** `private.request_due_google_calendar_syncs` requests 1 to 100 per call. */
const maximumDueRequestLimit = 100;

/** The ping, sync and renewal doors this repository owns. The booking sync
 * claim, apply and finish doors and the token lease belong to the
 * provider-neutral repositories. */
export type GoogleCalendarWorkerRepository = Omit<
  GoogleCalendarSyncStore,
  "loadBookingSyncClaim" | "applyMeetingBooking" | "finishBookingSync"
> &
  Pick<
    GoogleCalendarRenewalStore,
    | "claimGoogleCalendarRenewals"
    | "storeGoogleCalendarChannel"
    | "settleGoogleCalendarChannel"
    | "discardGoogleCalendarChannel"
    | "flagGoogleCalendarChannelAtRisk"
  > &
  Readonly<{
    /** The token envelope of whichever of a live Google connection's live or
     * staged channel is `channelId`, or null. Both values come from a ping. */
    loadGoogleCalendarChannelToken(
      connectionPublicId: string,
      channelId: string,
    ): Promise<string | null>;
  }>;

function channelId(value: unknown): string {
  if (typeof value !== "string" || !channelIdPattern.test(value)) fail();
  return value;
}
function resourceId(value: unknown): string {
  if (typeof value !== "string" || !resourceIdPattern.test(value)) fail();
  return value;
}
function claimLimit(value: number): number {
  return readInteger(value, 1, maximumClaimLimit);
}
function timestamp(value: string): string {
  if (!timestampPattern.test(value) || Number.isNaN(Date.parse(value))) fail();
  return value;
}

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

function channelSettled(value: unknown): GoogleCalendarChannelSettled {
  if (outcomeOf(value) === "settled") {
    const row = readRecord(value, [
      "outcome",
      "previousChannelId",
      "previousResourceId",
    ]);
    return {
      outcome: "settled",
      previousChannelId:
        row.previousChannelId === null
          ? null
          : channelId(row.previousChannelId),
      previousResourceId:
        row.previousResourceId === null
          ? null
          : resourceId(row.previousResourceId),
    };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "superseded",
      "claim_lost",
      "invalid_request",
    ] as const),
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
    // Both values come from Google's request. The door answers null for a
    // malformed one, so the same answer is given without a query.
    loadGoogleCalendarChannelToken: (connectionPublicId, pingChannelId) =>
      run(async () => {
        const publicId = normalizeUuidInput(connectionPublicId);
        if (publicId === null || !channelIdPattern.test(pingChannelId))
          return null;
        const value = document(
          await execute`select private.load_google_calendar_channel_token(${publicId}::uuid, ${pingChannelId}::text) as value`,
        );
        return value === null ? null : envelope(value);
      }),
    claimGoogleCalendarRenewals: (claimToken, limit) =>
      run(async () => {
        const bound = claimLimit(limit);
        const value = document(
          await execute`select private.claim_google_calendar_renewals(${identifier(claimToken)}::uuid, ${bound}::integer) as value`,
        );
        return readList(value, bound).map(
          (item): GoogleCalendarRenewalClaim => {
            const row = readRecord(item, ["connectionId", "publicId"]);
            return {
              connectionId: readUuid(row.connectionId),
              publicId: readUuid(row.publicId),
            };
          },
        );
      }),
    storeGoogleCalendarChannel: (
      connectionId,
      claimToken,
      newChannelId,
      tokenEnvelope,
    ) =>
      run(async () =>
        readMember(
          readRecord(
            document(
              await execute`select private.store_google_calendar_channel(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid, ${channelId(newChannelId)}::text, ${envelope(tokenEnvelope)}::text) as value`,
            ),
            ["outcome"],
          ).outcome,
          ["stored", "unavailable", "claim_lost", "invalid_request"] as const,
        ),
      ),
    settleGoogleCalendarChannel: (connectionId, claimToken, channel) =>
      run(async () =>
        channelSettled(
          document(
            await execute`select private.settle_google_calendar_channel(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid, ${channelId(channel.channelId)}::text, ${resourceId(channel.resourceId)}::text, ${timestamp(channel.expiresAt)}::timestamptz) as value`,
          ),
        ),
      ),
    discardGoogleCalendarChannel: (connectionId, claimToken, stagedChannelId) =>
      run(async () =>
        readMember(
          document(
            await execute`select private.discard_google_calendar_channel(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid, ${channelId(stagedChannelId)}::text) as value`,
          ),
          ["discarded", "claim_lost"] as const,
        ),
      ),
    flagGoogleCalendarChannelAtRisk: (connectionId, claimToken, failure) =>
      run(async () => {
        if (!errorCodePattern.test(failure.errorCode)) fail();
        return readMember(
          document(
            await execute`select private.flag_google_calendar_channel_at_risk(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid, ${failure.permanent}::boolean, ${failure.errorCode}::text) as value`,
          ),
          ["flagged", "not_due", "claim_lost", "invalid_request"] as const,
        );
      }),
  };
}
