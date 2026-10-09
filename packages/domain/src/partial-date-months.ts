export type PartialCalendarDate = Readonly<{
  precision: "day" | "month" | "year";
  value: string;
}>;

export type CalendarDay = Readonly<{
  day: number;
  month: number;
  year: number;
}>;

/** Inclusive whole-month bounds when either endpoint is only partially known. */
export type PartialDateMonthSpan = Readonly<{
  maximumMonths: number;
  minimumMonths: number;
}>;

// Years below 1000 are refused: they are never professional dates, and the
// database mirror's calendar functions reject year zero.
const yearPattern = /^([1-9]\d{3})$/u;
const monthPattern = /^([1-9]\d{3})-(0[1-9]|1[0-2])$/u;
const dayPattern = /^([1-9]\d{3})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The earliest and latest calendar days a partial date can denote. A year
 * spans January 1 through December 31 and a month spans its first through
 * last day, so arithmetic never invents precision the provider did not give.
 */
export function partialDateDayBounds(
  date: PartialCalendarDate,
): Readonly<{ earliest: CalendarDay; latest: CalendarDay }> | null {
  if (date.precision === "year") {
    const match = yearPattern.exec(date.value);
    if (match === null) return null;
    const year = Number(match[1]);
    return Object.freeze({
      earliest: Object.freeze({ day: 1, month: 1, year }),
      latest: Object.freeze({ day: 31, month: 12, year }),
    });
  }
  if (date.precision === "month") {
    const match = monthPattern.exec(date.value);
    if (match === null) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    return Object.freeze({
      earliest: Object.freeze({ day: 1, month, year }),
      latest: Object.freeze({ day: daysInMonth(year, month), month, year }),
    });
  }
  if (date.precision !== "day") return null;
  const match = dayPattern.exec(date.value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (day > daysInMonth(year, month)) return null;
  const exact = Object.freeze({ day, month, year });
  return Object.freeze({ earliest: exact, latest: exact });
}

/** Full calendar months from one day to a later day; negative when reversed. */
export function wholeMonthsBetweenDays(
  from: CalendarDay,
  to: CalendarDay,
): number {
  return (
    (to.year - from.year) * 12 +
    (to.month - from.month) -
    (to.day < from.day ? 1 : 0)
  );
}

/**
 * The calendar day `months` whole months before `day`. A day the target month
 * does not have is clamped to that month's last day: 31 May less three months
 * is 28 (or 29) February.
 */
export function calendarDayMonthsBefore(
  day: CalendarDay,
  months: number,
): CalendarDay {
  const monthIndex = day.year * 12 + (day.month - 1) - months;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex - year * 12 + 1;
  return Object.freeze({
    day: Math.min(day.day, daysInMonth(year, month)),
    month,
    year,
  });
}

/**
 * Whole months from a partial start to a partial end, as the tightest bounds
 * both precisions allow. Returns null when the end certainly precedes the
 * start or either date is malformed.
 */
export function partialDateMonthSpan(
  start: PartialCalendarDate,
  end: PartialCalendarDate,
): PartialDateMonthSpan | null {
  const startBounds = partialDateDayBounds(start);
  const endBounds = partialDateDayBounds(end);
  if (startBounds === null || endBounds === null) return null;
  const maximumMonths = wholeMonthsBetweenDays(
    startBounds.earliest,
    endBounds.latest,
  );
  if (maximumMonths < 0) return null;
  return Object.freeze({
    maximumMonths,
    minimumMonths: Math.max(
      0,
      wholeMonthsBetweenDays(startBounds.latest, endBounds.earliest),
    ),
  });
}
