/**
 * A list row's time of last activity, measured against the read's
 * `generatedAt` rather than the browser clock so every row on one render agrees
 * and a refresh moves them together. Calendar days are taken in the app's time
 * zone.
 */

export type TriageRelativeTime =
  | Readonly<{ kind: "now" }>
  | Readonly<{ count: number; kind: "minutes" }>
  | Readonly<{ count: number; kind: "hours" }>
  | Readonly<{ kind: "yesterday" }>
  | Readonly<{ at: Date; kind: "date" }>;

const minute = 60_000;
const hour = 60 * minute;

function calendarDay(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day")) / (24 * hour);
}

/**
 * Under an hour reads in minutes; the rest of the same day in hours; the day
 * before as Yesterday; anything older as a date. A time after `generatedAt`
 * (clock skew between the database and the row) reads as now.
 */
export function toTriageRelativeTime(
  activityAt: string,
  generatedAt: string,
  timeZone: string,
): TriageRelativeTime {
  const at = new Date(activityAt);
  const reference = new Date(generatedAt);
  const elapsed = reference.getTime() - at.getTime();
  if (Number.isNaN(elapsed)) return Object.freeze({ at, kind: "date" });
  if (elapsed < minute) return Object.freeze({ kind: "now" });
  if (elapsed < hour) {
    return Object.freeze({
      count: Math.floor(elapsed / minute),
      kind: "minutes",
    });
  }
  const days = calendarDay(reference, timeZone) - calendarDay(at, timeZone);
  if (days === 0) {
    return Object.freeze({ count: Math.floor(elapsed / hour), kind: "hours" });
  }
  if (days === 1) return Object.freeze({ kind: "yesterday" });
  return Object.freeze({ at, kind: "date" });
}
