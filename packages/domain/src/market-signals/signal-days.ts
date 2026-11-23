import type { CalendarDay } from "../partial-date-months.ts";

const dayPattern = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u;
const millisecondsPerDay = 86_400_000;

/** The calendar day a `YYYY-MM-DD` text names, or null when it names none. */
export function parseCalendarDay(value: string): CalendarDay | null {
  const match = dayPattern.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (new Date(Date.UTC(year, month, 0)).getUTCDate() < day) return null;
  return Object.freeze({ day, month, year });
}

/** Whole days since 1970-01-01, so two days subtract exactly. */
export function calendarDayNumber(day: CalendarDay): number {
  return Math.round(
    Date.UTC(day.year, day.month - 1, day.day) / millisecondsPerDay,
  );
}

export function formatCalendarDay(day: CalendarDay): string {
  const pad = (value: number, width: number) =>
    String(value).padStart(width, "0");
  return `${pad(day.year, 4)}-${pad(day.month, 2)}-${pad(day.day, 2)}`;
}

/** Days from one `YYYY-MM-DD` to another; negative when reversed, null when either is malformed. */
export function daysBetweenTexts(from: string, to: string): number | null {
  const start = parseCalendarDay(from);
  const end = parseCalendarDay(to);
  if (start === null || end === null) return null;
  return calendarDayNumber(end) - calendarDayNumber(start);
}

/** The day `days` after `value` (before when negative), as `YYYY-MM-DD`. */
export function addDaysToText(value: string, days: number): string | null {
  const day = parseCalendarDay(value);
  if (day === null) return null;
  const moved = new Date((calendarDayNumber(day) + days) * millisecondsPerDay);
  return formatCalendarDay({
    day: moved.getUTCDate(),
    month: moved.getUTCMonth() + 1,
    year: moved.getUTCFullYear(),
  });
}

/** Floor division of integers, exact within the safe integer range. */
export function floorDivide(numerator: number, denominator: number): number {
  let quotient = Math.floor(numerator / denominator);
  const remainder = numerator - quotient * denominator;
  if (remainder < 0) quotient -= 1;
  else if (remainder >= denominator) quotient += 1;
  return quotient;
}

/** `numerator / denominator` rounded half up, for a positive denominator. */
export function roundHalfUpDivide(
  numerator: number,
  denominator: number,
): number {
  return floorDivide(numerator * 2 + denominator, denominator * 2);
}
