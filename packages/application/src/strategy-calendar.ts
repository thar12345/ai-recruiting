function daysInMonthUtc(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return (
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0
  );
}

/** The same calendar day `months` earlier, clamped to that month's last day. */
export function subtractClampedUtcMonths(
  asOfDateUtc: string,
  months: number,
): string {
  const year = Number(asOfDateUtc.slice(0, 4));
  const month = Number(asOfDateUtc.slice(5, 7));
  const day = Number(asOfDateUtc.slice(8, 10));
  const targetMonthIndex = year * 12 + month - 1 - months;
  const targetYear = Math.floor(targetMonthIndex / 12);
  const zeroBasedTargetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const targetMonth = zeroBasedTargetMonth + 1;
  const targetDay = Math.min(day, daysInMonthUtc(targetYear, targetMonth));
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(
    2,
    "0",
  )}-${String(targetDay).padStart(2, "0")}`;
}
