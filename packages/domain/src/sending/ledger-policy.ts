import type { SendingPolicy } from "../inbox-warmup.ts";
import {
  isSendingCount,
  parseSendingDayPolicy,
  sendingAvailable,
  sendingUnavailable,
  type SendingDayPolicy,
  type SendingModelResult,
} from "./day-policy.ts";

/** M8 preparation only: values are loaded from storage, never runtime defaults. */
export type SendingStoredPolicy = Readonly<{
  schemaVersion: 1;
  /** Keeps the existing three readiness operands available to old consumers. */
  readiness: SendingPolicy;
  dayPolicy: SendingDayPolicy;
  releaseIntervalMinutes: number;
  bounceRateHalt: number;
  complaintRateHalt: number;
  rateMinimumSends: number;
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
function rate(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 1
  );
}

/** The day parser remains SND-01's authority for ramp, zone and wall-time rules. */
export function parseSendingStoredPolicy(
  input: unknown,
): SendingModelResult<SendingStoredPolicy> {
  const value = record(input);
  if (
    value === null ||
    !exact(value, [
      "schemaVersion",
      "readiness",
      "dayPolicy",
      "releaseIntervalMinutes",
      "bounceRateHalt",
      "complaintRateHalt",
      "rateMinimumSends",
    ]) ||
    value.schemaVersion !== 1
  )
    return sendingUnavailable("invalid_policy");
  const readiness = record(value.readiness);
  const day = parseSendingDayPolicy(value.dayPolicy);
  if (
    readiness === null ||
    !exact(readiness, [
      "minimumWarmupHours",
      "minimumHealthScore",
      "inboxDailySendCap",
    ]) ||
    day.status !== "available" ||
    !isSendingCount(readiness.minimumWarmupHours) ||
    readiness.minimumWarmupHours < 1 ||
    readiness.minimumWarmupHours > 8760 ||
    !isSendingCount(readiness.minimumHealthScore) ||
    readiness.minimumHealthScore > 100 ||
    !isSendingCount(readiness.inboxDailySendCap) ||
    readiness.inboxDailySendCap < 1 ||
    readiness.inboxDailySendCap > 1000 ||
    readiness.inboxDailySendCap !== day.value.dailyCap ||
    !isSendingCount(value.releaseIntervalMinutes) ||
    value.releaseIntervalMinutes < 1 ||
    !rate(value.bounceRateHalt) ||
    !rate(value.complaintRateHalt) ||
    !isSendingCount(value.rateMinimumSends) ||
    value.rateMinimumSends < 1
  )
    return sendingUnavailable("invalid_policy");
  return sendingAvailable(
    Object.freeze({
      schemaVersion: 1,
      readiness: Object.freeze({
        minimumWarmupHours: readiness.minimumWarmupHours,
        minimumHealthScore: readiness.minimumHealthScore,
        inboxDailySendCap: readiness.inboxDailySendCap,
      }),
      dayPolicy: day.value,
      releaseIntervalMinutes: value.releaseIntervalMinutes,
      bounceRateHalt: value.bounceRateHalt,
      complaintRateHalt: value.complaintRateHalt,
      rateMinimumSends: value.rateMinimumSends,
    }),
  );
}
