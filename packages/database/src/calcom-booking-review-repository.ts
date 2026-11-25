import type {
  CalcomAmbiguousBookings,
  CalcomBookingAlertStore,
  CalcomBookingReviewPort,
  CalcomResolveBookingResult,
  CalcomRetentionStore,
  CalcomRoleBookings,
  UnbookedCandidateSweepStore,
} from "@provena/application";

import {
  fail,
  normalizeUuidInput,
  readMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const bookingStatuses = [
  "accepted",
  "pending",
  "cancelled",
  "rejected",
] as const;

function document(rows: unknown): unknown {
  return readSingleRow(rows, ["value"]).value;
}
function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}
function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

function roleBookings(value: unknown): CalcomRoleBookings {
  if (outcomeOf(value) !== "loaded")
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "actor_forbidden",
        "not_found",
      ] as const),
    };
  const row = readRecord(value, ["outcome", "roleId", "bookings"]);
  if (!Array.isArray(row.bookings)) fail();
  return {
    outcome: "loaded",
    roleId: readUuid(row.roleId),
    bookings: row.bookings.map((item) => {
      const booking = readRecord(item, [
        "candidacyId",
        "startAt",
        "endAt",
        "status",
      ]);
      return {
        candidacyId: readUuid(booking.candidacyId),
        startAt: readTimestampText(booking.startAt),
        endAt: readTimestampText(booking.endAt),
        status: readMember(booking.status, bookingStatuses),
      };
    }),
  };
}

function ambiguousBookings(value: unknown): CalcomAmbiguousBookings {
  if (outcomeOf(value) !== "loaded")
    return {
      outcome: readMember(readRecord(value, ["outcome"]).outcome, [
        "actor_forbidden",
        "not_found",
      ] as const),
    };
  const row = readRecord(value, ["outcome", "bookings"]);
  if (!Array.isArray(row.bookings)) fail();
  return {
    outcome: "loaded",
    bookings: row.bookings.map((item) => {
      const booking = readRecord(item, [
        "id",
        "startAt",
        "status",
        "attendeeEmail",
        "options",
      ]);
      if (!Array.isArray(booking.options)) fail();
      return {
        id: readUuid(booking.id),
        startAt: readTimestampText(booking.startAt),
        status: readMember(booking.status, bookingStatuses),
        attendeeEmail: readNullableString(booking.attendeeEmail),
        options: booking.options.map((option) => {
          const choice = readRecord(option, [
            "candidacyId",
            "candidateName",
            "roleTitle",
            "pipelineState",
          ]);
          return {
            candidacyId: readUuid(choice.candidacyId),
            candidateName: readString(choice.candidateName),
            roleTitle: readString(choice.roleTitle),
            pipelineState: readString(choice.pipelineState),
          };
        }),
      };
    }),
  };
}

export function createCalcomBookingReviewRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): CalcomBookingReviewPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    loadRoleCalcomBookings: (actor, roleId) =>
      run(async () =>
        roleBookings(
          document(
            await execute`select private.load_role_calcom_bookings(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(roleId)}::uuid) as value`,
          ),
        ),
      ),
    loadCalcomAmbiguousBookings: (actor, companyId) =>
      run(async () =>
        ambiguousBookings(
          document(
            await execute`select private.load_calcom_ambiguous_bookings(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(companyId)}::uuid) as value`,
          ),
        ),
      ),
    resolveCalcomBooking: (actor, command) =>
      run(async (): Promise<CalcomResolveBookingResult> => {
        const value = document(
          await execute`select private.resolve_calcom_booking(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.bookingId)}::uuid, ${command.action}::text, ${command.candidacyId === null ? null : identifier(command.candidacyId)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
        );
        return {
          outcome: readMember(readRecord(value, ["outcome"]).outcome, [
            "accepted",
            "actor_forbidden",
            "invalid_request",
            "not_found",
            "state_conflict",
          ] as const),
        };
      }),
  };
}

function sweepCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
    fail();
  return value;
}

function alertContent(
  value: unknown,
): Awaited<ReturnType<CalcomBookingAlertStore["claimCalcomBookingAlert"]>> {
  if (value === null) return null;
  if (outcomeOf(value) === "refused") {
    const refusal = readRecord(value, ["outcome", "alertId", "errorCode"]);
    return {
      outcome: "refused",
      alertId: readUuid(refusal.alertId),
      errorCode: readMember(refusal.errorCode, [
        "channel_not_configured",
        "client_channel_refused",
      ] as const),
    };
  }
  const row = readRecord(value, [
    "outcome",
    "alertId",
    "kind",
    "candidateName",
    "roleTitle",
    "companyName",
    "startAt",
    "timeZone",
    "roleId",
  ]);
  if (row.outcome !== "claimed") fail();
  return {
    outcome: "claimed",
    alertId: readUuid(row.alertId),
    kind: readMember(row.kind, ["booked", "cancelled"] as const),
    candidateName: readString(row.candidateName),
    roleTitle: readString(row.roleTitle),
    companyName: readString(row.companyName),
    startAt: readTimestampText(row.startAt),
    timeZone: readString(row.timeZone),
    roleId: readUuid(row.roleId),
  };
}

export function createCalcomBookingAlertRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): CalcomBookingAlertStore &
  CalcomRetentionStore &
  UnbookedCandidateSweepStore {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    claimCalcomBookingAlert: (alertId, claimToken, channelId) =>
      run(async () =>
        alertContent(
          document(
            await execute`select private.claim_calcom_booking_alert(${alertId === null ? null : identifier(alertId)}::uuid, ${identifier(claimToken)}::uuid, ${channelId}::text) as value`,
          ),
        ),
      ),
    settleCalcomBookingAlert: (alertId, claimToken, settlement) =>
      run(async () =>
        readMember(
          document(
            await execute`select private.settle_calcom_booking_alert(${identifier(alertId)}::uuid, ${identifier(claimToken)}::uuid, ${JSON.stringify(settlement)}::jsonb) as value`,
          ),
          ["settled", "claim_lost"] as const,
        ),
      ),
    redactDismissedCalcomBookings: () =>
      run(async () => {
        const value = document(
          await execute`select private.redact_dismissed_calcom_bookings() as value`,
        );
        if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
          fail();
        return value;
      }),
    raiseUnbookedCandidateTasks: (input) =>
      run(async () => {
        if (
          !(input.now instanceof Date) ||
          Number.isNaN(input.now.getTime()) ||
          !Number.isInteger(input.limit) ||
          input.limit < 1 ||
          input.limit > 500
        )
          fail();
        const row = readRecord(
          document(
            await execute`select private.raise_unbooked_candidate_tasks(${input.now.toISOString()}::timestamptz, ${input.limit}::integer) as value`,
          ),
          ["schemaVersion", "raisedCount", "closedCount"],
        );
        if (row.schemaVersion !== 1) fail();
        return {
          raisedCount: sweepCount(row.raisedCount),
          closedCount: sweepCount(row.closedCount),
        };
      }),
  };
}
