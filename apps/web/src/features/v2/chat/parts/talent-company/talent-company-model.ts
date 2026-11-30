import type { TalentCompanyData, TalentSignal } from "./schema";

const dayMs = 86_400_000;

/**
 * The signals still true at the moment the answer was made. A signal whose
 * fade time has been reached is gone, and a dormant company has none.
 */
export function liveSignals(data: TalentCompanyData): readonly TalentSignal[] {
  if (data.status !== "tracked") return [];

  return data.signals.filter(
    (signal) => signal.fadesAt === null || signal.fadesAt > data.asOf,
  );
}

/** The change from the sixth month of the series to the latest, as a fraction. */
export function sixMonthChange(
  series: TalentCompanyData["headcountSeries"],
): number {
  const latest = series.at(-1)?.headcount ?? 0;
  const sixMonthsAgo = series[5]?.headcount ?? latest;

  return sixMonthsAgo === 0 ? 0 : (latest - sixMonthsAgo) / sixMonthsAgo;
}

/** Whether the last check fell on the same UTC day as the answer. */
export function checkedToday(data: TalentCompanyData): boolean {
  return Math.floor(data.checkedAt / dayMs) === Math.floor(data.asOf / dayMs);
}
