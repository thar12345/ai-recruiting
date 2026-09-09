export type SendingModelUnavailableReason =
  | "invalid_policy"
  | "invalid_day"
  | "invalid_time"
  | "ambiguous_window"
  | "history_incomplete"
  | "history_conflict"
  | "evidence_incomplete"
  | "evidence_conflict"
  | "invalid_accounting"
  | "horizon_incomplete"
  | "horizon_overbooked"
  | "no_capacity";

export type SendingModelResult<T> =
  | Readonly<{ status: "available"; value: T }>
  | Readonly<{
      status: "unavailable";
      reason: SendingModelUnavailableReason;
    }>;

/** Inputs must come from the stored policy; this module supplies no runtime defaults. */
export type SendingDayPolicy = Readonly<{
  dailyCap: number;
  rampStart: number;
  rampIncrement: number;
  rampRestartDays: number;
  timeZone: string;
  /** ISO weekdays: Monday = 1, Sunday = 7. */
  weekdays: readonly number[];
  windowStartMinute: number;
  windowEndMinute: number;
}>;

export function sendingUnavailable(
  reason: SendingModelUnavailableReason,
): SendingModelResult<never> {
  return Object.freeze({ status: "unavailable", reason });
}

export function sendingAvailable<T>(value: T): SendingModelResult<T> {
  return Object.freeze({ status: "available", value });
}

export function isSendingCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function parseSendingDayPolicy(
  input: unknown,
): SendingModelResult<SendingDayPolicy> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return sendingUnavailable("invalid_policy");
  }
  const value: Record<string, unknown> = Object.fromEntries(
    Object.entries(input),
  );
  const keys = [
    "dailyCap",
    "rampStart",
    "rampIncrement",
    "rampRestartDays",
    "timeZone",
    "weekdays",
    "windowStartMinute",
    "windowEndMinute",
  ];
  if (
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key)) ||
    !isSendingCount(value.dailyCap) ||
    value.dailyCap < 1 ||
    !isSendingCount(value.rampStart) ||
    value.rampStart < 1 ||
    value.rampStart > value.dailyCap ||
    !isSendingCount(value.rampIncrement) ||
    value.rampIncrement < 1 ||
    !isSendingCount(value.rampRestartDays) ||
    value.rampRestartDays < 1 ||
    !isSendingCount(value.windowStartMinute) ||
    !isSendingCount(value.windowEndMinute) ||
    value.windowStartMinute >= value.windowEndMinute ||
    value.windowEndMinute > 1440 ||
    typeof value.timeZone !== "string" ||
    value.timeZone.trim() !== value.timeZone ||
    !Array.isArray(value.weekdays) ||
    value.weekdays.length === 0 ||
    value.weekdays.some(
      (day: unknown) => !isSendingCount(day) || day < 1 || day > 7,
    )
  )
    return sendingUnavailable("invalid_policy");
  const weekdays: number[] = value.weekdays.filter(isSendingCount);
  if (new Set(weekdays).size !== weekdays.length)
    return sendingUnavailable("invalid_policy");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value.timeZone }).format(0);
  } catch {
    return sendingUnavailable("invalid_policy");
  }
  return sendingAvailable(
    Object.freeze({
      dailyCap: value.dailyCap,
      rampStart: value.rampStart,
      rampIncrement: value.rampIncrement,
      rampRestartDays: value.rampRestartDays,
      timeZone: value.timeZone,
      weekdays: Object.freeze(weekdays.toSorted((a, b) => a - b)),
      windowStartMinute: value.windowStartMinute,
      windowEndMinute: value.windowEndMinute,
    }),
  );
}

/** Maximum for a canonical ramp index; provider evidence can only reduce it. */
export function deriveSendingRampCeiling(
  input: Readonly<{
    policy: SendingDayPolicy;
    rampDay: number;
  }>,
): SendingModelResult<number> {
  const parsed = parseSendingDayPolicy(input.policy);
  if (parsed.status === "unavailable") return parsed;
  if (!isSendingCount(input.rampDay) || input.rampDay < 1)
    return sendingUnavailable("invalid_accounting");
  const policy = parsed.value;
  return sendingAvailable(
    Math.min(
      policy.dailyCap,
      policy.rampStart +
        Math.min(input.rampDay - 1, policy.dailyCap) * policy.rampIncrement,
    ),
  );
}

const dayMilliseconds = 86_400_000;

/** Calendar arithmetic only; elapsed-time arithmetic cannot advance a zoned day. */
export function sendingDayNumber(day: string): number | null {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/u.test(day)) return null;
  const value = Date.parse(`${day}T00:00:00.000Z`);
  if (
    !Number.isFinite(value) ||
    new Date(value).toISOString().slice(0, 10) !== day
  )
    return null;
  return value / dayMilliseconds;
}

export function addSendingCalendarDays(
  day: string,
  increment: number,
): string | null {
  const value = sendingDayNumber(day);
  if (value === null || !Number.isSafeInteger(increment)) return null;
  const date = new Date((value + increment) * dayMilliseconds);
  if (!Number.isFinite(date.getTime())) return null;
  const result = date.toISOString().slice(0, 10);
  return sendingDayNumber(result) === null ? null : result;
}

export type SendingHistoryDay = Readonly<{
  day: string;
  /** False includes incomplete/outage coverage, never a measured zero. */
  complete: boolean;
  sentCount: number;
  /** Positive means the canonical historical day had a positive sending allowance. */
  allowance: number;
}>;

export type SendingAllowance = Readonly<{
  policyDay: string;
  totalAllowance: number;
  rampDay: number;
  confirmedZeroDays: number;
  restarted: boolean;
}>;

/**
 * The producer must establish firstPossibleSendDay from durable mailbox history,
 * not the start of a convenient page. Every preceding calendar day is required.
 * Current-day sends are deliberately excluded so a second slot cannot ramp twice.
 */
export function deriveSendingDayAllowance(
  input: Readonly<{
    policy: SendingDayPolicy;
    policyDay: string;
    firstPossibleSendDay: string;
    history: readonly SendingHistoryDay[];
    providerReportedCap: number | null;
  }>,
): SendingModelResult<SendingAllowance> {
  const parsed = parseSendingDayPolicy(input.policy);
  if (parsed.status === "unavailable") return parsed;
  const policy = parsed.value;
  const day = sendingDayNumber(input.policyDay);
  const firstDay = sendingDayNumber(input.firstPossibleSendDay);
  if (day === null || firstDay === null || firstDay > day)
    return sendingUnavailable("invalid_day");
  if (
    input.providerReportedCap !== null &&
    !isSendingCount(input.providerReportedCap)
  ) {
    return sendingUnavailable("invalid_policy");
  }
  const byDay = new Map<string, SendingHistoryDay>();
  for (const entry of input.history) {
    const entryDay = sendingDayNumber(entry.day);
    if (
      entryDay === null ||
      entryDay < firstDay ||
      entryDay >= day ||
      !isSendingCount(entry.sentCount) ||
      !isSendingCount(entry.allowance)
    ) {
      return sendingUnavailable("history_conflict");
    }
    const previous = byDay.get(entry.day);
    if (
      previous !== undefined &&
      (previous.complete !== entry.complete ||
        previous.sentCount !== entry.sentCount ||
        previous.allowance !== entry.allowance)
    ) {
      return sendingUnavailable("history_conflict");
    }
    byDay.set(entry.day, entry);
  }
  if (byDay.size !== day - firstDay)
    return sendingUnavailable("history_incomplete");
  let started = false;
  let sendingDays = 0;
  let zeroDays = 0;
  for (const entry of [...byDay.values()].toSorted((a, b) =>
    a.day.localeCompare(b.day),
  )) {
    if (entry.complete !== true)
      return sendingUnavailable("history_incomplete");
    // Restart before that day's allowance was spent, not after its first send.
    if (zeroDays >= policy.rampRestartDays) sendingDays = 0;
    if (entry.sentCount > 0) started = true;
    if (started && entry.allowance > 0) sendingDays += 1;
    zeroDays = entry.sentCount === 0 ? zeroDays + 1 : 0;
  }
  const restarted = started && zeroDays >= policy.rampRestartDays;
  const rampDay = !started || restarted ? 1 : sendingDays + 1;
  const rampAllowance = deriveSendingRampCeiling({ policy, rampDay });
  if (rampAllowance.status === "unavailable") return rampAllowance;
  const weekday = new Date(day * dayMilliseconds).getUTCDay() || 7;
  return sendingAvailable(
    Object.freeze({
      policyDay: input.policyDay,
      totalAllowance: policy.weekdays.includes(weekday)
        ? Math.min(
            rampAllowance.value,
            input.providerReportedCap ?? policy.dailyCap,
          )
        : 0,
      rampDay,
      confirmedZeroDays: zeroDays,
      restarted,
    }),
  );
}
