import type {
  BookingApplyResult,
  BookingInboxDelivery,
  BookingInboxStore,
  BookingProvider,
  BookingSyncClaim,
  BookingSyncResult,
  BookingSyncStore,
  BookingWebhookProcessResult,
  CalcomBookingProjection,
  MeetingBookingChange,
} from "@provena/application";

import {
  document,
  envelope,
  identifier,
  nullableEnvelope,
  providerArgument,
  readBookingProvider,
} from "./booking-repository-values.ts";
import {
  fail,
  readInteger,
  readMember,
  readNullableString,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readRows,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const applyOutcomes = [
  "matched",
  "ambiguous",
  "updated",
  "stale",
  "dropped",
  "connection_unavailable",
  "invalid",
] as const;

function applyResult(value: unknown): BookingApplyResult {
  if (typeof value !== "object" || value === null) fail();
  const record = value as Record<string, unknown>;
  const outcome = readMember(record.outcome, applyOutcomes);
  return {
    outcome,
    bookingId:
      record.bookingId === undefined
        ? null
        : readNullableUuid(record.bookingId),
    candidacyId:
      record.candidacyId === undefined
        ? null
        : readNullableUuid(record.candidacyId),
  };
}

function syncClaim(value: unknown): BookingSyncClaim {
  const row = readRecord(value, [
    "connectionId",
    "provider",
    "authKind",
    "accessTokenEnvelope",
    "refreshTokenEnvelope",
    "accessTokenExpiresAt",
    "cursor",
    "syncToken",
  ]);
  return {
    connectionId: readUuid(row.connectionId),
    provider: readBookingProvider(row.provider),
    authKind: readMember(row.authKind, ["api_key", "oauth"] as const),
    accessTokenEnvelope: envelope(row.accessTokenEnvelope),
    refreshTokenEnvelope: nullableEnvelope(row.refreshTokenEnvelope),
    accessTokenExpiresAt: readNullableTimestampText(row.accessTokenExpiresAt),
    cursor: readTimestampText(row.cursor),
    syncToken: readNullableString(row.syncToken),
  };
}

function syncResultJson(result: BookingSyncResult): string {
  // Only these keys reach the door: it saves no token, so none may ride along.
  return JSON.stringify(
    result.outcome === "reconciled"
      ? {
          outcome: result.outcome,
          cursor: result.cursor,
          syncToken: result.syncToken,
        }
      : {
          outcome: result.outcome,
          errorCode: result.errorCode,
          revoked: result.revoked,
        },
  );
}

/**
 * The two doors a booking webhook route uses, before and after its signature
 * check. Routes store the common booking shape their adapter projects; the
 * apply door also reads the cal.com projection earlier builds stored, so inbox
 * rows stay processable by workers on either side of a release.
 */
export type BookingWebhookIntakeStore = Readonly<{
  loadBookingWebhookSecret(
    provider: BookingProvider,
    connectionPublicId: string,
  ): Promise<string | null>;
  acceptBookingWebhook(
    provider: BookingProvider,
    input: Readonly<{
      connectionPublicId: string;
      eventType: string;
      booking: CalcomBookingProjection | MeetingBookingChange;
      payloadSha256: string;
      dedupeKey: string;
      authenticatedAt: Date;
      receivedAt: Date;
      correlationId: string;
    }>,
  ): Promise<
    "accepted" | "duplicate" | "connection_not_found" | "invalid_request"
  >;
}>;

export function createBookingSyncRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): BookingWebhookIntakeStore & BookingInboxStore & BookingSyncStore {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    loadBookingWebhookSecret: (provider, publicId) =>
      run(async () => {
        const value = document(
          await execute`select private.load_booking_webhook_secret(${providerArgument(provider)}::text, ${identifier(publicId)}::uuid) as value`,
        );
        if (value === null) return null;
        const row = readRecord(value, ["connectionId", "secretEnvelope"]);
        readUuid(row.connectionId);
        return envelope(row.secretEnvelope);
      }),
    acceptBookingWebhook: (provider, input) =>
      run(async () => {
        const value = document(
          await execute`select private.accept_booking_webhook(${providerArgument(provider)}::text, ${identifier(input.connectionPublicId)}::uuid, ${input.eventType}::text, ${JSON.stringify(input.booking)}::jsonb, ${input.payloadSha256}::text, ${input.dedupeKey}::text, ${input.authenticatedAt}::timestamptz, ${input.receivedAt}::timestamptz, ${identifier(input.correlationId)}::uuid) as value`,
        );
        return readMember(readRecord(value, ["outcome"]).outcome, [
          "accepted",
          "duplicate",
          "connection_not_found",
          "invalid_request",
        ] as const);
      }),
    claimBookingWebhooks: (input) =>
      run(async () => {
        const rows = readRows(
          await execute`select webhook_inbox_id, provider_connection_id, attempt_count from private.claim_webhook_deliveries(${providerArgument(input.provider)}::text, ${input.workerId}::text, ${input.batchSize}::integer, ${input.leaseSeconds}::integer, ${identifier(input.claimToken)}::uuid, ${input.now}::timestamptz)`,
          ["webhook_inbox_id", "provider_connection_id", "attempt_count"],
        );
        return rows.map((row): BookingInboxDelivery => ({
          id: readUuid(row.webhook_inbox_id),
          providerConnectionId: readUuid(row.provider_connection_id),
          attemptCount: readInteger(row.attempt_count, 1),
        }));
      }),
    processBookingWebhook: (id, claimToken, now) =>
      run(async (): Promise<BookingWebhookProcessResult> => {
        const value = document(
          await execute`select private.process_booking_webhook(${identifier(id)}::uuid, ${identifier(claimToken)}::uuid, ${now}::timestamptz) as value`,
        );
        if (
          typeof value === "object" &&
          value !== null &&
          (value as Record<string, unknown>).outcome === "claim_lost"
        )
          return { outcome: "claim_lost" };
        const applied = applyResult(value);
        return {
          ...applied,
          inboxOutcome: readMember(
            (value as Record<string, unknown>).inboxOutcome,
            ["applied", "informational", "unmatched", "unknown_event"] as const,
          ),
        };
      }),
    recordBookingWebhookFailure: (input) =>
      run(async () => {
        const row = readSingleRow(
          await execute`select outcome from private.record_webhook_failure(${identifier(input.id)}::uuid, ${identifier(input.claimToken)}::uuid, ${input.errorCode}::text, ${input.deadLetter}::boolean, ${input.nextAttemptAt}::timestamptz, ${input.now}::timestamptz)`,
          ["outcome"],
        );
        return readMember(row.outcome, ["recorded", "claim_lost"] as const);
      }),
    claimBookingSync: (provider, claimToken, limit) =>
      run(async () => {
        const value = document(
          await execute`select private.claim_booking_sync(${providerArgument(provider)}::text, ${identifier(claimToken)}::uuid, ${limit}::integer) as value`,
        );
        if (!Array.isArray(value)) fail();
        return value.map((item: unknown) => {
          const claim = syncClaim(item);
          // A claim of another provider would be decrypted with the wrong key.
          if (claim.provider !== provider) fail();
          return claim;
        });
      }),
    loadBookingSyncClaim: (connectionId, claimToken) =>
      run(async () => {
        const value = document(
          await execute`select private.load_booking_sync_claim(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid) as value`,
        );
        return value === null ? null : syncClaim(value);
      }),
    applyMeetingBooking: (connectionId, booking, correlationId) =>
      run(async () =>
        applyResult(
          document(
            await execute`select private.apply_meeting_booking(${identifier(connectionId)}::uuid, ${JSON.stringify(booking)}::jsonb, ${identifier(correlationId)}::uuid) as value`,
          ),
        ),
      ),
    finishBookingSync: (connectionId, claimToken, result) =>
      run(async () =>
        readMember(
          document(
            await execute`select private.finish_booking_sync(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid, ${syncResultJson(result)}::jsonb) as value`,
          ),
          ["settled", "claim_lost"] as const,
        ),
      ),
  };
}
