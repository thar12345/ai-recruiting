import type {
  CalcomApplyBookingResult,
  CalcomInboxDelivery,
  CalcomInboxStore,
  CalcomReconcileClaim,
  CalcomReconcileResult,
  CalcomReconcileStore,
  CalcomWebhookProcessResult,
} from "@provena/application";
import type { CalcomBookingProjection } from "@provena/contracts";

import {
  fail,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readRows,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const envelopePattern =
  /^v1\.[0-9]{1,4}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,8192}$/u;
const applyOutcomes = [
  "matched",
  "ambiguous",
  "updated",
  "stale",
  "dropped",
  "connection_unavailable",
  "invalid",
] as const;

function document(rows: unknown): unknown {
  return readSingleRow(rows, ["value"]).value;
}
function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}
function envelope(value: unknown): string {
  if (typeof value !== "string" || !envelopePattern.test(value)) fail();
  return value;
}

function applyResult(value: unknown): CalcomApplyBookingResult {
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

function reconcileClaim(value: unknown): CalcomReconcileClaim {
  const row = readRecord(value, [
    "connectionId",
    "authKind",
    "accessTokenEnvelope",
    "refreshTokenEnvelope",
    "accessTokenExpiresAt",
    "cursor",
  ]);
  return {
    connectionId: readUuid(row.connectionId),
    authKind: readMember(row.authKind, ["api_key", "oauth"] as const),
    accessTokenEnvelope: envelope(row.accessTokenEnvelope),
    refreshTokenEnvelope:
      row.refreshTokenEnvelope === null
        ? null
        : envelope(row.refreshTokenEnvelope),
    accessTokenExpiresAt: readNullableTimestampText(row.accessTokenExpiresAt),
    cursor: readTimestampText(row.cursor),
  };
}

/** The two doors the cal.com webhook route uses, before and after its HMAC check. */
export type CalcomWebhookIntakeStore = Readonly<{
  loadCalcomWebhookSecret(connectionPublicId: string): Promise<string | null>;
  acceptCalcomWebhook(
    input: Readonly<{
      connectionPublicId: string;
      eventType: string;
      booking: CalcomBookingProjection;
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

export function createCalcomBookingRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): CalcomWebhookIntakeStore & CalcomInboxStore & CalcomReconcileStore {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    loadCalcomWebhookSecret: (publicId) =>
      run(async () => {
        const value = document(
          await execute`select private.load_calcom_webhook_secret(${identifier(publicId)}::uuid) as value`,
        );
        if (value === null) return null;
        const row = readRecord(value, ["connectionId", "secretEnvelope"]);
        readUuid(row.connectionId);
        return envelope(row.secretEnvelope);
      }),
    acceptCalcomWebhook: (input) =>
      run(async () => {
        const value = document(
          await execute`select private.accept_calcom_webhook(${identifier(input.connectionPublicId)}::uuid, ${input.eventType}::text, ${JSON.stringify(input.booking)}::jsonb, ${input.payloadSha256}::text, ${input.dedupeKey}::text, ${input.authenticatedAt}::timestamptz, ${input.receivedAt}::timestamptz, ${identifier(input.correlationId)}::uuid) as value`,
        );
        const outcome = readMember(readRecord(value, ["outcome"]).outcome, [
          "accepted",
          "duplicate",
          "connection_not_found",
          "invalid_request",
        ] as const);
        return outcome;
      }),
    claimCalcomWebhooks: (input) =>
      run(async () => {
        const rows = readRows(
          await execute`select webhook_inbox_id, provider_connection_id, attempt_count from private.claim_webhook_deliveries('calcom', ${input.workerId}::text, ${input.batchSize}::integer, ${input.leaseSeconds}::integer, ${identifier(input.claimToken)}::uuid, ${input.now}::timestamptz)`,
          ["webhook_inbox_id", "provider_connection_id", "attempt_count"],
        );
        return rows.map((row): CalcomInboxDelivery => ({
          id: readUuid(row.webhook_inbox_id),
          providerConnectionId: readUuid(row.provider_connection_id),
          attemptCount: readInteger(row.attempt_count, 1),
        }));
      }),
    processCalcomWebhook: (id, claimToken, now) =>
      run(async (): Promise<CalcomWebhookProcessResult> => {
        const value = document(
          await execute`select private.process_calcom_webhook(${identifier(id)}::uuid, ${identifier(claimToken)}::uuid, ${now}::timestamptz) as value`,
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
    recordCalcomWebhookFailure: (input) =>
      run(async () => {
        const row = readSingleRow(
          await execute`select outcome from private.record_webhook_failure(${identifier(input.id)}::uuid, ${identifier(input.claimToken)}::uuid, ${input.errorCode}::text, ${input.deadLetter}::boolean, ${input.nextAttemptAt}::timestamptz, ${input.now}::timestamptz)`,
          ["outcome"],
        );
        return readMember(row.outcome, ["recorded", "claim_lost"] as const);
      }),
    loadCalcomReconcileClaim: (connectionId, claimToken) =>
      run(async () => {
        const value = document(
          await execute`select private.load_calcom_reconcile_claim(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid) as value`,
        );
        return value === null ? null : reconcileClaim(value);
      }),
    claimCalcomReconcile: (claimToken, limit) =>
      run(async () => {
        const value = document(
          await execute`select private.claim_calcom_reconcile(${identifier(claimToken)}::uuid, ${limit}::integer) as value`,
        );
        if (!Array.isArray(value)) fail();
        return value.map(reconcileClaim);
      }),
    applyCalcomBooking: (connectionId, booking, correlationId) =>
      run(async () =>
        applyResult(
          document(
            await execute`select private.apply_calcom_booking(${identifier(connectionId)}::uuid, ${JSON.stringify(booking)}::jsonb, ${identifier(correlationId)}::uuid) as value`,
          ),
        ),
      ),
    finishCalcomReconcile: (
      connectionId,
      claimToken,
      result: CalcomReconcileResult,
    ) =>
      run(async () =>
        readMember(
          document(
            await execute`select private.finish_calcom_reconcile(${identifier(connectionId)}::uuid, ${identifier(claimToken)}::uuid, ${JSON.stringify(result)}::jsonb) as value`,
          ),
          ["settled", "claim_lost"] as const,
        ),
      ),
  };
}
