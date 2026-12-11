import type {
  AmbiguousMeetingBookings,
  BookingReviewPort,
  MeetingBookingAlertStore,
  MeetingBookingRetentionStore,
  ResolveMeetingBookingResult,
  RoleMeetingBookings,
  UnbookedCandidateSweepStore,
} from "@provena/application";

import {
  document,
  identifier,
  nullableIdentifier,
  outcomeOf,
  readBookingProvider,
} from "./booking-repository-values.ts";
import {
  fail,
  readMember,
  readNullableString,
  readRecord,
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
  "rescheduled",
] as const;

function roleBookings(value: unknown): RoleMeetingBookings {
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
        "provider",
      ]);
      return {
        candidacyId: readUuid(booking.candidacyId),
        provider: readBookingProvider(booking.provider),
        startAt: readTimestampText(booking.startAt),
        endAt: readTimestampText(booking.endAt),
        status: readMember(booking.status, bookingStatuses),
      };
    }),
  };
}

function ambiguousBookings(value: unknown): AmbiguousMeetingBookings {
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
        "provider",
        "startAt",
        "status",
        "attendeeEmail",
        "options",
      ]);
      if (!Array.isArray(booking.options)) fail();
      return {
        id: readUuid(booking.id),
        provider: readBookingProvider(booking.provider),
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

export function createBookingReviewRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): BookingReviewPort {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    loadRoleMeetingBookings: (actor, roleId) =>
      run(async () =>
        roleBookings(
          document(
            await execute`select private.load_role_meeting_bookings(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(roleId)}::uuid) as value`,
          ),
        ),
      ),
    loadAmbiguousMeetingBookings: (actor, companyId) =>
      run(async () =>
        ambiguousBookings(
          document(
            await execute`select private.load_ambiguous_meeting_bookings(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(companyId)}::uuid) as value`,
          ),
        ),
      ),
    resolveMeetingBooking: (actor, command) =>
      run(async (): Promise<ResolveMeetingBookingResult> => {
        const value = document(
          await execute`select private.resolve_meeting_booking(${identifier(actor.actorMemberId)}::uuid, ${identifier(actor.actorAuthUserId)}::uuid, ${identifier(command.bookingId)}::uuid, ${command.action}::text, ${nullableIdentifier(command.candidacyId)}::uuid, ${identifier(command.correlationId)}::uuid) as value`,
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
): Awaited<ReturnType<MeetingBookingAlertStore["claimMeetingBookingAlert"]>> {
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

export function createMeetingBookingAlertRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): MeetingBookingAlertStore &
  MeetingBookingRetentionStore &
  UnbookedCandidateSweepStore {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    claimMeetingBookingAlert: (alertId, claimToken, channelId) =>
      run(async () =>
        alertContent(
          document(
            await execute`select private.claim_meeting_booking_alert(${nullableIdentifier(alertId)}::uuid, ${identifier(claimToken)}::uuid, ${channelId}::text) as value`,
          ),
        ),
      ),
    settleMeetingBookingAlert: (alertId, claimToken, settlement) =>
      run(async () =>
        readMember(
          document(
            await execute`select private.settle_meeting_booking_alert(${identifier(alertId)}::uuid, ${identifier(claimToken)}::uuid, ${JSON.stringify(settlement)}::jsonb) as value`,
          ),
          ["settled", "claim_lost"] as const,
        ),
      ),
    redactDismissedMeetingBookings: () =>
      run(async () => {
        const value = document(
          await execute`select private.redact_dismissed_meeting_bookings() as value`,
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
