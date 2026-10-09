import type { CandidateReviewPosition } from "@provena/application";
import {
  partialDateDayBounds,
  type PartialCalendarDate,
} from "@provena/domain";

export function formatCandidateReviewDate(
  value: PartialCalendarDate | null,
  locale: string,
): string | null {
  if (value === null) return null;
  const bounds = partialDateDayBounds(value);
  if (bounds === null) return null;
  if (value.precision === "year") return value.value;
  const { year, month, day } = bounds.earliest;
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    year: "numeric",
    ...(value.precision === "day" ? { day: "numeric" as const } : {}),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function dateOrder(value: PartialCalendarDate | null): number {
  const bounds = value === null ? null : partialDateDayBounds(value);
  if (bounds === null) return -Infinity;
  const { year, month, day } = bounds.latest;
  return year * 10000 + month * 100 + day;
}

/** Use the latest possible end date; equally dated promotions retain source order. */
export function orderCandidateReviewHistory(
  positions: readonly CandidateReviewPosition[],
): readonly CandidateReviewPosition[] {
  return [...positions].sort((a, b) => {
    const left = dateOrder(a.endDate ?? a.startDate);
    const right = dateOrder(b.endDate ?? b.startDate);
    return left === right ? 0 : right - left;
  });
}
