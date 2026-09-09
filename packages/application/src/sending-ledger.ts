import {
  deriveSevenDaySendingRates,
  deriveSendingRampCeiling,
  parseSendingStoredPolicy,
  resolveSendingDayWindow,
  type SendingHistoryDay,
  type SendingLedgerDayEvidence,
  type SendingModelResult,
  type SendingSevenDayRates,
  type SendingStoredPolicy,
} from "@provena/domain";

/**
 * M8 read DTO preparation, not a SQL row or an authorization permit. The future
 * adapter must establish completeness before projecting a measured count;
 * absent observations/provider capability stay null, including complaints.
 */
export type SendingMailboxLedgerSnapshot = SendingLedgerDayEvidence &
  Readonly<{
    companyId: string;
    sendingInboxId: string;
    policySnapshot: SendingStoredPolicy;
    totalAllowance: number;
    rampDay: number;
    sendTimeZone: string;
    windowStartAt: string | null;
    windowEndAt: string | null;
    projectedFollowupCount: number | null;
    releasedCount: number | null;
    carriedOverCount: number | null;
    overAllowance: boolean | null;
    lastReleasedAt: string | null;
    lastRunAt: string | null;
  }>;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      value,
    )
  );
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function nullableCount(value: unknown): value is number | null {
  return value === null || count(value);
}
function instant(value: unknown): value is string | null {
  if (value === null) return true;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)
  )
    return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}
const unavailable = (): SendingModelResult<never> =>
  Object.freeze({ status: "unavailable", reason: "invalid_accounting" });

export function parseSendingMailboxLedgerSnapshot(
  input: unknown,
): SendingModelResult<SendingMailboxLedgerSnapshot> {
  const value = record(input);
  if (
    value === null ||
    !exact(value, [
      "companyId",
      "sendingInboxId",
      "policyDay",
      "policySnapshot",
      "totalAllowance",
      "rampDay",
      "sendTimeZone",
      "windowStartAt",
      "windowEndAt",
      "projectedFollowupCount",
      "releasedCount",
      "sentCount",
      "carriedOverCount",
      "bouncedCount",
      "complainedCount",
      "overAllowance",
      "lastReleasedAt",
      "lastRunAt",
    ]) ||
    !uuid(value.companyId) ||
    !uuid(value.sendingInboxId) ||
    typeof value.policyDay !== "string" ||
    typeof value.sendTimeZone !== "string" ||
    !count(value.totalAllowance) ||
    !count(value.rampDay) ||
    value.rampDay < 1 ||
    !nullableCount(value.projectedFollowupCount) ||
    !nullableCount(value.releasedCount) ||
    !nullableCount(value.sentCount) ||
    !nullableCount(value.carriedOverCount) ||
    !nullableCount(value.bouncedCount) ||
    !nullableCount(value.complainedCount) ||
    !instant(value.windowStartAt) ||
    !instant(value.windowEndAt) ||
    !instant(value.lastReleasedAt) ||
    !instant(value.lastRunAt) ||
    (value.overAllowance !== null && typeof value.overAllowance !== "boolean")
  )
    return unavailable();
  const policy = parseSendingStoredPolicy(value.policySnapshot);
  if (policy.status !== "available") return policy;
  const ceiling = deriveSendingRampCeiling({
    policy: policy.value.dayPolicy,
    rampDay: value.rampDay,
  });
  if (ceiling.status !== "available") return ceiling;
  if (
    value.totalAllowance > ceiling.value ||
    value.sendTimeZone !== policy.value.dayPolicy.timeZone
  )
    return unavailable();
  const window = resolveSendingDayWindow(
    value.policyDay,
    policy.value.dayPolicy,
  );
  if (window.status !== "available") return window;
  if (window.value === null) {
    if (
      value.windowStartAt !== null ||
      value.windowEndAt !== null ||
      value.totalAllowance !== 0
    )
      return unavailable();
  } else if (
    value.windowStartAt !== new Date(window.value.opensAt).toISOString() ||
    value.windowEndAt !== new Date(window.value.closesAt).toISOString()
  )
    return unavailable();
  const overAllowance =
    value.sentCount === null ? null : value.sentCount > value.totalAllowance;
  if (
    value.overAllowance !== overAllowance ||
    (value.sentCount !== null &&
      value.carriedOverCount !== null &&
      value.carriedOverCount > value.sentCount)
  )
    return unavailable();
  return Object.freeze({
    status: "available",
    value: Object.freeze({
      companyId: value.companyId.toLowerCase(),
      sendingInboxId: value.sendingInboxId.toLowerCase(),
      policyDay: value.policyDay,
      policySnapshot: policy.value,
      totalAllowance: value.totalAllowance,
      rampDay: value.rampDay,
      sendTimeZone: value.sendTimeZone,
      windowStartAt: value.windowStartAt,
      windowEndAt: value.windowEndAt,
      projectedFollowupCount: value.projectedFollowupCount,
      releasedCount: value.releasedCount,
      sentCount: value.sentCount,
      carriedOverCount: value.carriedOverCount,
      bouncedCount: value.bouncedCount,
      complainedCount: value.complainedCount,
      overAllowance: value.overAllowance,
      lastReleasedAt: value.lastReleasedAt,
      lastRunAt: value.lastRunAt,
    }),
  });
}

/** A missing measurement cannot become a complete zero day for SND-01's ramp. */
export function toSendingLedgerHistoryDay(
  snapshot: SendingMailboxLedgerSnapshot,
): SendingHistoryDay | null {
  return snapshot.sentCount === null
    ? null
    : Object.freeze({
        day: snapshot.policyDay,
        complete: true,
        sentCount: snapshot.sentCount,
        allowance: snapshot.totalAllowance,
      });
}

export type SendingMailboxLedgerWindow = Readonly<{
  companyId: string;
  sendingInboxId: string;
  throughDay: string;
  days: readonly SendingMailboxLedgerSnapshot[];
  rates: SendingSevenDayRates;
}>;

/** Validates one complete, same-mailbox calendar window; defines no database function signature. */
export function parseSendingMailboxLedgerWindow(
  input: unknown,
): SendingModelResult<SendingMailboxLedgerWindow> {
  const value = record(input);
  if (
    value === null ||
    !exact(value, ["companyId", "sendingInboxId", "throughDay", "days"]) ||
    !uuid(value.companyId) ||
    !uuid(value.sendingInboxId) ||
    typeof value.throughDay !== "string" ||
    !Array.isArray(value.days)
  )
    return unavailable();
  const companyId = value.companyId.toLowerCase();
  const sendingInboxId = value.sendingInboxId.toLowerCase();
  const days: SendingMailboxLedgerSnapshot[] = [];
  for (const inputDay of value.days) {
    const row = parseSendingMailboxLedgerSnapshot(inputDay);
    if (row.status !== "available") return row;
    if (
      row.value.companyId !== companyId ||
      row.value.sendingInboxId !== sendingInboxId
    )
      return Object.freeze({
        status: "unavailable",
        reason: "evidence_conflict",
      });
    days.push(row.value);
  }
  const rates = deriveSevenDaySendingRates({
    throughDay: value.throughDay,
    days,
  });
  if (rates.status !== "available") return rates;
  return Object.freeze({
    status: "available",
    value: Object.freeze({
      companyId,
      sendingInboxId,
      throughDay: value.throughDay,
      days: Object.freeze(
        days.toSorted((a, b) => a.policyDay.localeCompare(b.policyDay)),
      ),
      rates: rates.value,
    }),
  });
}
