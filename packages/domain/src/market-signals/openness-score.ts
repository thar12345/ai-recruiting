import { wholeMonthsBetweenDays } from "../partial-date-months.ts";
import {
  type MarketSignalKind,
  type MarketSignalRules,
  type MarketSignalStrength,
} from "./signal-kinds.ts";
import {
  floorDivide,
  parseCalendarDay,
  roundHalfUpDivide,
} from "./signal-days.ts";

/** The most a company can score, however many signals are live. */
export const marketOpennessScoreCap = 10_000;

export type MarketScoredSignal = Readonly<{
  kind: MarketSignalKind;
  strength: MarketSignalStrength;
  occurredOn: string;
  /** The team a signal is about, or null for a company-wide signal. */
  functionKey: string | null;
}>;

/**
 * What one live signal adds to the score, at least 1 so that a score above zero always means a
 * live signal. A signal that is a company's own acquisition builds up from the floor to the full
 * weight at the peak month and then fades toward the floor again, because the months after a deal
 * are when its people start to look; every other kind adds the weight of its strength.
 */
export function marketSignalWeight(
  signal: MarketScoredSignal,
  rules: MarketSignalRules,
  asOf: string,
): number {
  const base = rules.weights[signal.strength];
  const fade = rules.fadeMonths.acquired;
  const occurred = parseCalendarDay(signal.occurredOn);
  const today = parseCalendarDay(asOf);
  if (
    signal.kind !== "acquired" ||
    fade === null ||
    occurred === null ||
    today === null
  ) {
    return base;
  }
  const { floorBp, peakMonth } = rules.acquired;
  const months = Math.max(wholeMonthsBetweenDays(occurred, today), 0);
  const room = 10_000 - floorBp;
  const factorBp =
    months <= peakMonth
      ? floorBp + floorDivide(room * months, peakMonth)
      : floorBp +
        floorDivide(room * Math.max(fade - months, 0), fade - peakMonth);
  return Math.max(1, roundHalfUpDivide(base * factorBp, 10_000));
}

/**
 * The sum of the weights of the company-wide signals that are live, capped. A team signal does not
 * change the company score: the score orders companies for every role, and a sales team's signal
 * says nothing about an engineering role. Openness for a role on that team scores it separately.
 */
export function marketOpennessScore(
  liveSignals: readonly MarketScoredSignal[],
  rules: MarketSignalRules,
  asOf: string,
): number {
  let score = 0;
  for (const signal of liveSignals) {
    if (signal.functionKey !== null) continue;
    score += marketSignalWeight(signal, rules, asOf);
  }
  return Math.min(score, marketOpennessScoreCap);
}
