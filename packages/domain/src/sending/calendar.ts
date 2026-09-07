import {
  addSendingCalendarDays,
  parseSendingDayPolicy,
  sendingAvailable,
  sendingDayNumber,
  sendingUnavailable,
  type SendingDayPolicy,
  type SendingModelResult,
} from "./day-policy.ts";

export type SendingWindow = Readonly<{
  policyDay: string;
  timeZone: string;
  opensAt: number;
  closesAt: number;
}>;

function formatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
}

function localParts(at: number, format: Intl.DateTimeFormat) {
  const parts = format.formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: `${part("year")}-${part("month")}-${part("day")}`,
    hour: Number(part("hour")),
    minute: Number(part("minute")),
    second: Number(part("second")),
  };
}

export function sendingPolicyDayAt(
  at: Date,
  timeZone: string,
): SendingModelResult<string> {
  if (!Number.isFinite(at.getTime())) return sendingUnavailable("invalid_time");
  try {
    const day = localParts(at.getTime(), formatter(timeZone)).day;
    return sendingDayNumber(day) === null
      ? sendingUnavailable("invalid_day")
      : sendingAvailable(day);
  } catch {
    return sendingUnavailable("invalid_policy");
  }
}

/** Resolve both neighboring UTC offsets, refusing a skipped or repeated wall time. */
function wallTime(
  day: string,
  minute: number,
  format: Intl.DateTimeFormat,
): number | null {
  const nominal = Date.parse(`${day}T00:00:00.000Z`) + minute * 60_000;
  const expectedDay = minute === 1440 ? addSendingCalendarDays(day, 1) : day;
  const expectedMinute = minute % 1440;
  const offsets = new Set<number>();
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const probe = nominal + hours * 3_600_000;
    const local = localParts(probe, format);
    const interpreted =
      Date.parse(`${local.day}T00:00:00.000Z`) +
      local.hour * 3_600_000 +
      local.minute * 60_000 +
      local.second * 1000;
    offsets.add(interpreted - probe);
  }
  const matches = [...offsets]
    .map((offset) => nominal - offset)
    .filter((candidate) => {
      const local = localParts(candidate, format);
      return (
        local.day === expectedDay &&
        local.hour * 60 + local.minute === expectedMinute &&
        local.second === 0
      );
    });
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** A null window is a known closed weekday, not missing evidence. */
export function resolveSendingDayWindow(
  day: string,
  inputPolicy: SendingDayPolicy,
): SendingModelResult<SendingWindow | null> {
  const parsed = parseSendingDayPolicy(inputPolicy);
  if (parsed.status === "unavailable") return parsed;
  const number = sendingDayNumber(day);
  if (number === null) return sendingUnavailable("invalid_day");
  const policy = parsed.value;
  const weekday = new Date(number * 86_400_000).getUTCDay() || 7;
  if (!policy.weekdays.includes(weekday)) return sendingAvailable(null);
  const format = formatter(policy.timeZone);
  const opensAt = wallTime(day, policy.windowStartMinute, format);
  const closesAt = wallTime(day, policy.windowEndMinute, format);
  if (opensAt === null || closesAt === null || opensAt >= closesAt)
    return sendingUnavailable("ambiguous_window");
  return sendingAvailable(
    Object.freeze({
      policyDay: day,
      timeZone: policy.timeZone,
      opensAt,
      closesAt,
    }),
  );
}

export function nextSendingWindow(
  at: Date,
  policy: SendingDayPolicy,
): SendingModelResult<Readonly<{ window: SendingWindow; startsAt: number }>> {
  const currentDay = sendingPolicyDayAt(at, policy.timeZone);
  if (currentDay.status === "unavailable") return currentDay;
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = addSendingCalendarDays(currentDay.value, offset);
    if (day === null) return sendingUnavailable("invalid_day");
    const resolved = resolveSendingDayWindow(day, policy);
    if (resolved.status === "unavailable") return resolved;
    const window = resolved.value;
    if (window !== null && at.getTime() < window.closesAt) {
      return sendingAvailable(
        Object.freeze({
          window,
          startsAt: Math.max(at.getTime(), window.opensAt),
        }),
      );
    }
  }
  return sendingUnavailable("invalid_policy");
}

/**
 * Estimates calendar offsets from an already chosen first-email window day, not
 * provider execution dates or an activation permit. Use nextSendingWindow first
 * when the request arrives outside a sending day.
 */
export function projectSendingExecutionDays(
  input: Readonly<{
    startDay: string;
    dayOffsets: readonly number[];
    policy: SendingDayPolicy;
  }>,
): SendingModelResult<readonly string[]> {
  if (
    sendingDayNumber(input.startDay) === null ||
    input.dayOffsets.length < 2 ||
    input.dayOffsets.length > 3 ||
    input.dayOffsets[0] !== 0 ||
    input.dayOffsets.some(
      (day, index) =>
        !Number.isSafeInteger(day) ||
        day < 0 ||
        day > 14 ||
        (index > 0 && day <= (input.dayOffsets[index - 1] ?? day)),
    )
  ) {
    return sendingUnavailable("invalid_day");
  }
  const firstWindow = resolveSendingDayWindow(input.startDay, input.policy);
  if (firstWindow.status === "unavailable") return firstWindow;
  if (firstWindow.value === null) return sendingUnavailable("invalid_day");
  const result: string[] = [];
  for (const offset of input.dayOffsets) {
    const due = addSendingCalendarDays(input.startDay, offset);
    if (due === null) return sendingUnavailable("invalid_day");
    let planned: string | null = null;
    for (let move = 0; move <= 7; move += 1) {
      const day = addSendingCalendarDays(due, move);
      if (day === null) return sendingUnavailable("invalid_day");
      const window = resolveSendingDayWindow(day, input.policy);
      if (window.status === "unavailable") return window;
      if (window.value !== null) {
        planned = day;
        break;
      }
    }
    if (planned === null) return sendingUnavailable("invalid_policy");
    result.push(planned);
  }
  return sendingAvailable(Object.freeze(result));
}
