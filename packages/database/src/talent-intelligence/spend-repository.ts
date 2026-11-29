import type {
  TalentIntelligenceActor,
  TalentIntelligenceReleaseResult,
  TalentIntelligenceReservationRequest,
  TalentIntelligenceReservationResult,
  TalentIntelligenceSettlement,
  TalentIntelligenceSettlementResult,
  TalentIntelligenceSpendDay,
  TalentIntelligenceSpendLedgerPort,
  TalentIntelligenceSpendPurposeTotal,
  TalentIntelligenceSpendReadPort,
  TalentIntelligenceSpendSummary,
} from "@provena/application";
import {
  isTalentIntelligenceSpendPurpose,
  talentIntelligenceSpendRemaining,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNullableInteger,
  readRecord,
  readSingleRow,
  readString,
  readUuid,
} from "../triage-repository-values.ts";

export type TalentIntelligenceSpendQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const maximumInt4 = 2_147_483_647;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const millisecondsPerDay = 86_400_000;
const windowDays = 30;

const reserveKeys = [
  "outcome",
  "reservationId",
  "reservedMicroUsd",
  "remainingMicroUsd",
  "releaseAfter",
  "wasReplayed",
] as const;
const settleKeys = ["outcome"] as const;
const releaseKeys = ["outcome", "releasedCount"] as const;
const loadKeys = ["outcome", "spendJson"] as const;
const spendKeys = [
  "today",
  "capMicroUsd",
  "spentMicroUsd",
  "heldMicroUsd",
  "remainingMicroUsd",
  "days",
] as const;
const dayKeys = ["date", "capMicroUsd", "spentMicroUsd", "purposes"] as const;
const purposeKeys = ["purpose", "spentMicroUsd", "settledCount"] as const;
const settleOutcomes = [
  "settled",
  "not_sent",
  "late_settled",
  "unchanged",
  "not_found",
  "invalid_request",
] as const satisfies readonly TalentIntelligenceSettlementResult["outcome"][];

function fail(): never {
  throw new Error("Invalid talent intelligence spend database result.");
}

function readNull(value: unknown): void {
  if (value !== null) fail();
}

function readMicroUsd(value: unknown, minimum = 0): number {
  return readInteger(value, minimum, Number.MAX_SAFE_INTEGER);
}

/** A `YYYY-MM-DD` day the calendar has, as the database writes a date inside a document. */
function readDay(value: unknown): { text: string; time: number } {
  const text = readString(value);
  if (!dayPattern.test(text)) fail();
  const time = Date.parse(`${text}T00:00:00.000Z`);
  if (
    Number.isNaN(time) ||
    new Date(time).toISOString().slice(0, 10) !== text
  ) {
    fail();
  }
  return { text, time };
}

function readStored(row: Readonly<Record<string, unknown>>) {
  return {
    releaseAfter: readDate(row.releaseAfter),
    remainingMicroUsd: readMicroUsd(row.remainingMicroUsd),
    reservationId: readUuid(row.reservationId),
    reservedMicroUsd: readMicroUsd(row.reservedMicroUsd, 1),
  };
}

function readReserved(
  row: Readonly<Record<string, unknown>>,
  request: Readonly<{ amountMicroUsd: number }>,
): TalentIntelligenceReservationResult {
  const wasReplayed = readBoolean(row.wasReplayed);
  switch (row.outcome) {
    case "admitted": {
      const stored = readStored(row);
      // A reservation answers with the amount it was asked for: a conflict is its own outcome.
      if (stored.reservedMicroUsd !== request.amountMicroUsd) fail();
      return Object.freeze({ ...stored, outcome: "admitted", wasReplayed });
    }
    case "already_settled":
    case "released": {
      if (!wasReplayed) fail();
      const stored = readStored(row);
      if (stored.reservedMicroUsd !== request.amountMicroUsd) fail();
      return Object.freeze({ ...stored, outcome: row.outcome });
    }
    case "cap_reached":
      if (wasReplayed) fail();
      readNull(row.reservationId);
      readNull(row.reservedMicroUsd);
      readNull(row.releaseAfter);
      return Object.freeze({
        outcome: "cap_reached" as const,
        remainingMicroUsd: readMicroUsd(row.remainingMicroUsd),
      });
    case "idempotency_conflict":
    case "invalid_request":
      if (wasReplayed) fail();
      readNull(row.reservationId);
      readNull(row.reservedMicroUsd);
      readNull(row.remainingMicroUsd);
      readNull(row.releaseAfter);
      return Object.freeze({ outcome: row.outcome });
    default:
      return fail();
  }
}

function readPurposes(
  value: unknown,
): readonly TalentIntelligenceSpendPurposeTotal[] {
  if (!Array.isArray(value)) fail();
  let previous = "";
  return Object.freeze(
    value.map((entry) => {
      const record = readRecord(entry, purposeKeys);
      const purpose = record.purpose;
      // One row per purpose, in byte order, which is how the database orders them.
      if (!isTalentIntelligenceSpendPurpose(purpose) || purpose <= previous) {
        fail();
      }
      previous = purpose;
      return Object.freeze({
        purpose,
        settledCount: readInteger(record.settledCount, 1, maximumInt4),
        spentMicroUsd: readMicroUsd(record.spentMicroUsd),
      });
    }),
  );
}

function readDays(
  value: unknown,
  todayTime: number,
): readonly TalentIntelligenceSpendDay[] {
  if (!Array.isArray(value) || value.length > windowDays) fail();
  let previousTime = Number.POSITIVE_INFINITY;
  return Object.freeze(
    value.map((entry) => {
      const record = readRecord(entry, dayKeys);
      const day = readDay(record.date);
      // Newest first, one row a day, inside the 30 days that end today.
      if (
        day.time >= previousTime ||
        day.time > todayTime ||
        day.time < todayTime - (windowDays - 1) * millisecondsPerDay
      ) {
        fail();
      }
      previousTime = day.time;
      return Object.freeze({
        capMicroUsd: readMicroUsd(record.capMicroUsd, 1),
        date: day.text,
        purposes: readPurposes(record.purposes),
        spentMicroUsd: readMicroUsd(record.spentMicroUsd),
      });
    }),
  );
}

function readSummary(value: unknown): TalentIntelligenceSpendSummary {
  const record = readRecord(value, spendKeys);
  const today = readDay(record.today);
  const capMicroUsd = readMicroUsd(record.capMicroUsd, 1);
  const spentMicroUsd = readMicroUsd(record.spentMicroUsd);
  const heldMicroUsd = readMicroUsd(record.heldMicroUsd);
  const remainingMicroUsd = readMicroUsd(record.remainingMicroUsd);
  // What is left is the cap less spent and held, never below zero: a figure that disagrees is a drift.
  if (
    remainingMicroUsd !==
    talentIntelligenceSpendRemaining({
      capMicroUsd,
      heldMicroUsd,
      spentMicroUsd,
    })
  ) {
    fail();
  }
  return Object.freeze({
    capMicroUsd,
    days: readDays(record.days, today.time),
    heldMicroUsd,
    remainingMicroUsd,
    spentMicroUsd,
    today: today.text,
  });
}

export function createTalentIntelligenceSpendRepository(
  execute: TalentIntelligenceSpendQueryExecutor,
  createError: () => Error,
): TalentIntelligenceSpendLedgerPort & TalentIntelligenceSpendReadPort {
  return Object.freeze({
    async reserveTalentIntelligenceSpend(
      request: TalentIntelligenceReservationRequest,
    ) {
      try {
        if (
          typeof request.idempotencyKey !== "string" ||
          !isTalentIntelligenceSpendPurpose(request.purpose) ||
          !Number.isSafeInteger(request.amountMicroUsd)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select reserved.outcome, reserved.reservation_id as "reservationId",
            reserved.reserved_micro_usd as "reservedMicroUsd",
            reserved.remaining_micro_usd as "remainingMicroUsd",
            reserved.release_after as "releaseAfter",
            reserved.was_replayed as "wasReplayed"
          from private.reserve_talent_intelligence_spend(
            ${request.idempotencyKey}::pg_catalog.text,
            ${request.purpose}::pg_catalog.text,
            ${request.amountMicroUsd}::pg_catalog.int8) as reserved
        `;
        return readReserved(readSingleRow(rows, reserveKeys), request);
      } catch {
        throw createError();
      }
    },

    async settleTalentIntelligenceSpend(
      settlement: TalentIntelligenceSettlement,
    ) {
      try {
        const reservationId = normalizeUuidInput(settlement.reservationId);
        if (
          reservationId === null ||
          (settlement.outcome !== "settled" &&
            settlement.outcome !== "not_sent") ||
          !Number.isSafeInteger(settlement.costMicroUsd) ||
          typeof settlement.costReported !== "boolean"
        ) {
          throw new Error();
        }
        const rows = await execute`
          select settled.outcome
          from private.settle_talent_intelligence_spend(
            ${reservationId}::pg_catalog.uuid,
            ${settlement.outcome}::pg_catalog.text,
            ${settlement.costMicroUsd}::pg_catalog.int8,
            ${settlement.costReported}::pg_catalog.bool) as settled
        `;
        const row = readSingleRow(rows, settleKeys);
        return Object.freeze({
          outcome: readMember(row.outcome, settleOutcomes),
        });
      } catch {
        throw createError();
      }
    },

    async releaseStaleTalentIntelligenceReservations(
      limit: number,
    ): Promise<TalentIntelligenceReleaseResult> {
      try {
        if (!Number.isSafeInteger(limit) || Math.abs(limit) > maximumInt4) {
          throw new Error();
        }
        const rows = await execute`
          select released.outcome, released.released_count as "releasedCount"
          from private.release_stale_talent_intelligence_reservations(
            ${limit}::pg_catalog.int4) as released
        `;
        const row = readSingleRow(rows, releaseKeys);
        if (row.outcome === "invalid_request") {
          readNull(row.releasedCount);
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        if (row.outcome !== "released") throw new Error();
        const releasedCount = readNullableInteger(row.releasedCount, 0, 1000);
        // A count the limit could not have allowed is a drift, not an answer.
        if (releasedCount === null || releasedCount > limit) throw new Error();
        return Object.freeze({
          outcome: "released" as const,
          releasedCount,
        });
      } catch {
        throw createError();
      }
    },

    async loadTalentIntelligenceSpend(actor: TalentIntelligenceActor) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (memberId === null || authUserId === null) throw new Error();
        const rows = await execute`
          select loaded.outcome, loaded.spend_json as "spendJson"
          from private.load_talent_intelligence_spend(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        if (row.outcome === "actor_forbidden") {
          readNull(row.spendJson);
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          spend: readSummary(row.spendJson),
        });
      } catch {
        throw createError();
      }
    },
  });
}
