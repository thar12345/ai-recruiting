/**
 * The three signals a rule over stored figures derives, and one company's whole evaluation.
 *
 * Every function here is pure: the day is an argument, and nothing reads a clock, a database or
 * the network. All arithmetic is in integers. A change is `floor((a - b) * 10000 / b)` in basis
 * points, and every threshold is inclusive. A rule answers `true`, `false` or `unknown`, and an
 * `unknown` never gains a signal. It never ends one either until the rules' grace days have
 * passed since the signal was last confirmed, and then the signal ends as stale.
 *
 * The two providers count headcount differently, so a change is never worked out across them
 * without a scale factor taken from the days both observed the company, and never at all when
 * that factor is missing or implausible: clamping it would turn a real calibration gap into a
 * fake shrink.
 */

import {
  calendarDayMonthsBefore,
  wholeMonthsBetweenDays,
  type CalendarDay,
} from "../partial-date-months.ts";
import type { MarketHeadcountProvider } from "./headcount-backfill.ts";
import {
  marketOpennessScore,
  type MarketScoredSignal,
} from "./openness-score.ts";
import {
  daysBetweenTexts,
  floorDivide,
  formatCalendarDay,
  parseCalendarDay,
  roundHalfUpDivide,
} from "./signal-days.ts";
import {
  isMarketSignalLive,
  marketSignalDataRuleKinds,
  marketSignalDerivationSchemaVersion,
  type MarketSignalDataRuleKind,
  type MarketSignalKind,
  type MarketSignalOrigin,
  type MarketSignalRules,
  type MarketSignalStrength,
} from "./signal-kinds.ts";

export type MarketHeadcountPoint = Readonly<{
  provider: MarketHeadcountProvider;
  /** `YYYY-MM-DD`. */
  observedOn: string;
  headcount: number;
}>;

/** What the latest matched Exa snapshot said about funding. */
export type MarketFundingFact = Readonly<{
  /** `YYYY-MM-DD`. */
  snapshotOn: string;
  lastRoundToken: string | null;
  /** `YYYY-MM-DD`. */
  lastRoundOn: string | null;
  fundingTotalUsd: number | null;
}>;

/** A stored signal, as the evaluation reads it. Days are `YYYY-MM-DD`. */
export type MarketSignalRecord = Readonly<{
  id: string;
  kind: MarketSignalKind;
  origin: MarketSignalOrigin;
  strength: MarketSignalStrength;
  occurredOn: string;
  endedOn: string | null;
  lastConfirmedOn: string | null;
  isLive: boolean;
  dedupeKey: string;
}>;

export type MarketCompanySignalInput = Readonly<{
  trackingStatus: "tracked" | "dormant";
  /** The day the company was listed on an exchange, when a Member or the news said so. */
  listedOn: string | null;
  points: readonly MarketHeadcountPoint[];
  funding: MarketFundingFact | null;
  signals: readonly MarketSignalRecord[];
}>;

export type MarketSignalEvidence = Readonly<
  Record<string, number | string | null>
>;

export type MarketSignalUnknownReason =
  | "no_current_point"
  | "no_anchor"
  | "no_start_anchor"
  | "no_end_anchor"
  | "no_scale"
  | "base_too_small"
  | "no_snapshot"
  | "no_round";

export type MarketSignalFalseReason =
  | "decline_below_threshold"
  | "growth_below_threshold"
  | "listed"
  | "acquired"
  | "round_token"
  | "round_too_recent"
  | "round_too_old";

export type MarketSignalRuleEvaluation =
  | Readonly<{
      state: "true";
      strength: MarketSignalStrength;
      /** The round's day plus the minimum months for stalled funding, else null: the first day it held. */
      occurredOn: string | null;
      evidence: MarketSignalEvidence;
    }>
  | Readonly<{ state: "false"; reason: MarketSignalFalseReason }>
  | Readonly<{ state: "unknown"; reason: MarketSignalUnknownReason }>;

/** What one data rule left for the apply door to do with the company's signal of that kind. */
export type MarketSignalRuleOutcome =
  | Readonly<{
      kind: MarketSignalDataRuleKind;
      state: "true";
      strength: MarketSignalStrength;
      occurredOn: string;
      dedupeKey: string;
      evidence: MarketSignalEvidence;
      live: true;
    }>
  | Readonly<{
      kind: MarketSignalDataRuleKind;
      state: "false" | "unknown" | "stale";
      strength: null;
      occurredOn: null;
      dedupeKey: null;
      evidence: null;
      live: false;
    }>;

/** The document the apply door takes: the rules' states, the score and the signals that count. */
export type MarketCompanySignalDerivation = Readonly<{
  schemaVersion: typeof marketSignalDerivationSchemaVersion;
  score: number;
  rules: readonly MarketSignalRuleOutcome[];
  /** Ids of stored signals that are live after the rules apply, sorted. */
  liveSignalIds: readonly string[];
}>;

export type MarketCompanySignalEvaluation = Readonly<{
  derivation: MarketCompanySignalDerivation;
  /** Why each rule that could not be judged could not be, for counts that carry no figure. */
  unknownReasons: Readonly<
    Partial<Record<MarketSignalDataRuleKind, MarketSignalUnknownReason>>
  >;
}>;

// ---------------------------------------------------------------------------
// Headcount anchors and the bounded cross-provider scale
// ---------------------------------------------------------------------------

function toleranceDays(
  provider: MarketHeadcountProvider,
  rules: MarketSignalRules,
): number {
  return provider === "exa"
    ? rules.headcount.exaToleranceDays
    : rules.headcount.crustToleranceDays;
}

function otherProvider(
  provider: MarketHeadcountProvider,
): MarketHeadcountProvider {
  return provider === "exa" ? "crust" : "exa";
}

/**
 * The latest point within the fresh days of `asOf`. A tie of day goes to Exa, whose count is the
 * company's own report for the day.
 */
export function currentHeadcountPoint(
  points: readonly MarketHeadcountPoint[],
  rules: MarketSignalRules,
  asOf: string,
): MarketHeadcountPoint | null {
  let best: MarketHeadcountPoint | null = null;
  for (const point of points) {
    const age = daysBetweenTexts(point.observedOn, asOf);
    if (age === null || age < 0 || age > rules.headcount.freshDays) continue;
    if (
      best === null ||
      point.observedOn > best.observedOn ||
      (point.observedOn === best.observedOn && point.provider === "exa")
    ) {
      best = point;
    }
  }
  return best;
}

function nearestPoint(
  points: readonly MarketHeadcountPoint[],
  target: string,
  provider: MarketHeadcountProvider,
  tolerance: number,
): MarketHeadcountPoint | null {
  let best: MarketHeadcountPoint | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const point of points) {
    if (point.provider !== provider) continue;
    const gap = daysBetweenTexts(target, point.observedOn);
    if (gap === null) continue;
    const distance = Math.abs(gap);
    if (distance > tolerance) continue;
    if (
      distance < bestDistance ||
      (distance === bestDistance && point.observedOn < (best?.observedOn ?? ""))
    ) {
      best = point;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The point nearest a target day, within the provider's tolerance. A point of the preferred
 * provider wins over a nearer one of the other.
 */
export function headcountAnchorAt(
  points: readonly MarketHeadcountPoint[],
  target: string,
  preferred: MarketHeadcountProvider,
  rules: MarketSignalRules,
): MarketHeadcountPoint | null {
  return (
    nearestPoint(points, target, preferred, toleranceDays(preferred, rules)) ??
    nearestPoint(
      points,
      target,
      otherProvider(preferred),
      toleranceDays(otherProvider(preferred), rules),
    )
  );
}

export type CrossProviderScale =
  | Readonly<{ outcome: "scaled"; scaleBp: number; pairCount: number }>
  | Readonly<{ outcome: "no_pair" | "out_of_bounds" }>;

/**
 * How many Exa people a Crustdata person is worth: the median of Exa over Crustdata, in basis
 * points, over the most recent days both observed the company. Each Crustdata point pairs with the
 * nearest Exa point within the pair tolerance. No pair, or a median outside the policy's bounds,
 * means the providers disagree too much to compare.
 */
export function crossProviderScale(
  points: readonly MarketHeadcountPoint[],
  rules: MarketSignalRules,
): CrossProviderScale {
  const crust = points
    .filter((point) => point.provider === "crust" && point.headcount > 0)
    .sort((left, right) => right.observedOn.localeCompare(left.observedOn));
  const ratios: number[] = [];
  for (const point of crust) {
    if (ratios.length >= rules.headcount.maximumPairs) break;
    const partner = nearestPoint(
      points,
      point.observedOn,
      "exa",
      rules.headcount.pairToleranceDays,
    );
    if (partner === null) continue;
    ratios.push(floorDivide(partner.headcount * 10_000, point.headcount));
  }
  if (ratios.length === 0) return { outcome: "no_pair" };
  ratios.sort((left, right) => left - right);
  const middle = Math.floor(ratios.length / 2);
  const scaleBp =
    ratios.length % 2 === 1
      ? ratios[middle]!
      : floorDivide(ratios[middle - 1]! + ratios[middle]!, 2);
  if (
    scaleBp < rules.headcount.minimumScaleBp ||
    scaleBp > rules.headcount.maximumScaleBp
  ) {
    return { outcome: "out_of_bounds" };
  }
  return { outcome: "scaled", pairCount: ratios.length, scaleBp };
}

type Comparable =
  | Readonly<{
      outcome: "comparable";
      first: number;
      second: number;
      scaleBp: number | null;
      pairCount: number | null;
    }>
  | Readonly<{ outcome: "no_scale" }>;

/**
 * Two points as numbers of the same kind. Points from one provider compare directly. Points from
 * two providers compare once the Crustdata one is scaled into Exa's count, rounded half up.
 */
function comparable(
  first: MarketHeadcountPoint,
  second: MarketHeadcountPoint,
  points: readonly MarketHeadcountPoint[],
  rules: MarketSignalRules,
): Comparable {
  if (first.provider === second.provider) {
    return {
      first: first.headcount,
      outcome: "comparable",
      pairCount: null,
      scaleBp: null,
      second: second.headcount,
    };
  }
  const scale = crossProviderScale(points, rules);
  if (scale.outcome !== "scaled") return { outcome: "no_scale" };
  const scaled = (point: MarketHeadcountPoint) =>
    point.provider === "crust"
      ? roundHalfUpDivide(point.headcount * scale.scaleBp, 10_000)
      : point.headcount;
  return {
    first: scaled(first),
    outcome: "comparable",
    pairCount: scale.pairCount,
    scaleBp: scale.scaleBp,
    second: scaled(second),
  };
}

// ---------------------------------------------------------------------------
// The three rules
// ---------------------------------------------------------------------------

function monthsAgo(day: CalendarDay, months: number): string {
  return formatCalendarDay(calendarDayMonthsBefore(day, months));
}

/**
 * Headcount shrinking: the company now has at least the policy's share fewer people than it had
 * six months or a year ago, measured from a base that was not tiny.
 */
function evaluateHeadcountShrinking(
  input: MarketCompanySignalInput,
  rules: MarketSignalRules,
  asOf: string,
  today: CalendarDay,
): MarketSignalRuleEvaluation {
  const current = currentHeadcountPoint(input.points, rules, asOf);
  if (current === null) return { reason: "no_current_point", state: "unknown" };
  const settings = rules.headcountShrinking;
  let best: {
    declineBp: number;
    months: number;
    base: number;
    now: number;
    anchor: MarketHeadcountPoint;
    scaleBp: number | null;
    pairCount: number | null;
  } | null = null;
  let sawAnchor = false;
  let sawScale = true;
  for (const months of [settings.shortMonths, settings.longMonths]) {
    const anchor = headcountAnchorAt(
      input.points,
      monthsAgo(today, months),
      current.provider,
      rules,
    );
    if (anchor === null) continue;
    sawAnchor = true;
    const pair = comparable(anchor, current, input.points, rules);
    if (pair.outcome !== "comparable") {
      sawScale = false;
      continue;
    }
    if (pair.first < rules.headcount.minimumBaseHeadcount) continue;
    const declineBp = floorDivide(
      (pair.first - pair.second) * 10_000,
      pair.first,
    );
    if (best === null || declineBp > best.declineBp) {
      best = {
        anchor,
        base: pair.first,
        declineBp,
        months,
        now: pair.second,
        pairCount: pair.pairCount,
        scaleBp: pair.scaleBp,
      };
    }
  }
  if (best === null) {
    if (!sawAnchor) return { reason: "no_anchor", state: "unknown" };
    return {
      reason: sawScale ? "base_too_small" : "no_scale",
      state: "unknown",
    };
  }
  if (best.declineBp < settings.minimumDeclineBp) {
    return { reason: "decline_below_threshold", state: "false" };
  }
  return {
    evidence: {
      anchorHeadcount: best.base,
      anchorMonths: best.months,
      anchorProvider: best.anchor.provider,
      declineBp: best.declineBp,
      nowHeadcount: best.now,
      nowProvider: current.provider,
      pairCount: best.pairCount,
      scaleBp: best.scaleBp,
    },
    occurredOn: null,
    state: "true",
    strength: best.declineBp >= settings.highDeclineBp ? "high" : "medium",
  };
}

/**
 * Stalled funding: the last round was a private venture round between the policy's minimum and
 * maximum months ago, and the company grew after it. A round older than the maximum usually means
 * the company listed, was bought or pays its own way. A listed company, an acquired one and any
 * round that is not a private venture round make the rule false.
 */
function evaluateStalledFunding(
  input: MarketCompanySignalInput,
  rules: MarketSignalRules,
  asOf: string,
  today: CalendarDay,
): MarketSignalRuleEvaluation {
  const settings = rules.stalledFunding;
  if (input.listedOn !== null) return { reason: "listed", state: "false" };
  if (
    input.signals.some(
      (signal) =>
        signal.kind === "acquired" && isMarketSignalLive(signal, rules, asOf),
    )
  ) {
    return { reason: "acquired", state: "false" };
  }
  const funding = input.funding;
  const freshness =
    funding === null ? null : daysBetweenTexts(funding.snapshotOn, asOf);
  if (
    funding === null ||
    freshness === null ||
    freshness < 0 ||
    freshness > settings.snapshotFreshDays
  ) {
    return { reason: "no_snapshot", state: "unknown" };
  }
  const roundOn =
    funding.lastRoundOn === null ? null : parseCalendarDay(funding.lastRoundOn);
  if (
    funding.lastRoundToken === null ||
    funding.lastRoundOn === null ||
    roundOn === null
  ) {
    return { reason: "no_round", state: "unknown" };
  }
  if (!settings.roundTokens.includes(funding.lastRoundToken)) {
    return { reason: "round_token", state: "false" };
  }
  const months = wholeMonthsBetweenDays(roundOn, today);
  if (months < settings.minimumMonths) {
    return { reason: "round_too_recent", state: "false" };
  }
  if (months > settings.maximumMonths) {
    return { reason: "round_too_old", state: "false" };
  }

  let measured = false;
  for (const provider of ["crust", "exa"] as const) {
    const anchor = nearestPoint(
      input.points,
      funding.lastRoundOn,
      provider,
      settings.roundAnchorToleranceDays,
    );
    if (
      anchor === null ||
      anchor.headcount < rules.headcount.minimumBaseHeadcount
    ) {
      continue;
    }
    let peak: number | null = null;
    for (const point of input.points) {
      if (
        point.provider === provider &&
        point.observedOn > funding.lastRoundOn &&
        (peak === null || point.headcount > peak)
      ) {
        peak = point.headcount;
      }
    }
    if (peak === null) continue;
    measured = true;
    if (
      peak * 10_000 >=
      anchor.headcount * (10_000 + settings.minimumGrowthBp)
    ) {
      return {
        evidence: {
          anchorHeadcount: anchor.headcount,
          growthBp: floorDivide(
            (peak - anchor.headcount) * 10_000,
            anchor.headcount,
          ),
          peakHeadcount: peak,
          provider,
          roundMonths: months,
          roundOn: funding.lastRoundOn,
        },
        occurredOn: monthsAgo(roundOn, -settings.minimumMonths),
        state: "true",
        strength: "medium",
      };
    }
  }
  return measured
    ? { reason: "growth_below_threshold", state: "false" }
    : { reason: "no_anchor", state: "unknown" };
}

/**
 * Vesting cohort: the company grew by at least the policy's share in the twelve months around
 * four years ago, so the people it hired then are leaving a vesting schedule behind. History that
 * does not reach back that far is `unknown`, which fails closed.
 */
function evaluateVestingCohort(
  input: MarketCompanySignalInput,
  rules: MarketSignalRules,
  today: CalendarDay,
): MarketSignalRuleEvaluation {
  const settings = rules.vestingCohort;
  const start = headcountAnchorAt(
    input.points,
    monthsAgo(today, settings.surgeStartMonthsAgo),
    "crust",
    rules,
  );
  if (start === null) return { reason: "no_start_anchor", state: "unknown" };
  const end = headcountAnchorAt(
    input.points,
    monthsAgo(today, settings.surgeEndMonthsAgo),
    "crust",
    rules,
  );
  if (end === null) return { reason: "no_end_anchor", state: "unknown" };
  const pair = comparable(start, end, input.points, rules);
  if (pair.outcome !== "comparable") {
    return { reason: "no_scale", state: "unknown" };
  }
  if (pair.first < rules.headcount.minimumBaseHeadcount) {
    return { reason: "base_too_small", state: "unknown" };
  }
  const growthBp = floorDivide((pair.second - pair.first) * 10_000, pair.first);
  if (growthBp < settings.minimumGrowthBp) {
    return { reason: "growth_below_threshold", state: "false" };
  }
  return {
    evidence: {
      endHeadcount: pair.second,
      growthBp,
      pairCount: pair.pairCount,
      scaleBp: pair.scaleBp,
      startHeadcount: pair.first,
    },
    occurredOn: null,
    state: "true",
    strength: growthBp >= settings.mediumGrowthBp ? "medium" : "low",
  };
}

// ---------------------------------------------------------------------------
// One company's evaluation
// ---------------------------------------------------------------------------

function openDataSignal(
  signals: readonly MarketSignalRecord[],
  kind: MarketSignalDataRuleKind,
): MarketSignalRecord | undefined {
  return signals.find(
    (signal) =>
      signal.kind === kind &&
      signal.origin === "data_rule" &&
      signal.endedOn === null,
  );
}

function evaluateRule(
  kind: MarketSignalDataRuleKind,
  input: MarketCompanySignalInput,
  rules: MarketSignalRules,
  asOf: string,
  today: CalendarDay,
): MarketSignalRuleEvaluation {
  switch (kind) {
    case "headcount_shrinking":
      return evaluateHeadcountShrinking(input, rules, asOf, today);
    case "stalled_funding":
      return evaluateStalledFunding(input, rules, asOf, today);
    case "vesting_cohort":
      return evaluateVestingCohort(input, rules, today);
  }
}

/**
 * What one data rule finds on a day, with the reason when it is not true. The stored signals
 * only matter to stalled funding, which is false for a company that has been acquired.
 */
export function evaluateMarketSignalRule(
  kind: MarketSignalDataRuleKind,
  input: MarketCompanySignalInput,
  rules: MarketSignalRules,
  asOf: string,
): MarketSignalRuleEvaluation {
  const today = parseCalendarDay(asOf);
  if (today === null) throw new Error("The evaluation day is malformed.");
  return evaluateRule(kind, input, rules, asOf, today);
}

/** Whether an open signal has gone unconfirmed for longer than the grace days. */
function isUnconfirmedTooLong(
  open: MarketSignalRecord,
  rules: MarketSignalRules,
  asOf: string,
): boolean {
  const since = daysBetweenTexts(open.lastConfirmedOn ?? open.occurredOn, asOf);
  return since !== null && since > rules.unknownGraceDays;
}

/**
 * Evaluates one company on one day: what each data rule found, which stored signals are live
 * afterwards and the score they add up to. A dormant company scores nothing, holds no live
 * signal, and its rules are not evaluated. The result is the document the apply door takes, and
 * the door checks it is consistent without evaluating anything itself.
 */
export function deriveMarketCompanySignals(
  input: MarketCompanySignalInput,
  rules: MarketSignalRules,
  asOf: string,
): MarketCompanySignalEvaluation {
  const today = parseCalendarDay(asOf);
  if (today === null) throw new Error("The evaluation day is malformed.");
  if (input.trackingStatus === "dormant") {
    return Object.freeze({
      derivation: Object.freeze({
        liveSignalIds: Object.freeze([] as string[]),
        rules: Object.freeze([] as MarketSignalRuleOutcome[]),
        schemaVersion: marketSignalDerivationSchemaVersion,
        score: 0,
      }),
      unknownReasons: Object.freeze({}),
    });
  }

  const outcomes: MarketSignalRuleOutcome[] = [];
  const unknownReasons: Partial<
    Record<MarketSignalDataRuleKind, MarketSignalUnknownReason>
  > = {};
  /** Data-rule signals that no longer count, and those whose strength the rule restates. */
  const droppedIds = new Set<string>();
  const restatedStrength = new Map<string, MarketSignalStrength>();
  const reopenedIds = new Set<string>();
  const newSignals: MarketScoredSignal[] = [];

  for (const kind of marketSignalDataRuleKinds) {
    const open = openDataSignal(input.signals, kind);
    const evaluation = evaluateRule(kind, input, rules, asOf, today);

    if (evaluation.state === "true") {
      const occurredOn = evaluation.occurredOn ?? open?.occurredOn ?? asOf;
      const dedupeKey = `${kind}:${occurredOn}`;
      outcomes.push({
        dedupeKey,
        evidence: evaluation.evidence,
        kind,
        live: true,
        occurredOn,
        state: "true",
        strength: evaluation.strength,
      });
      if (open !== undefined && open.dedupeKey === dedupeKey) {
        restatedStrength.set(open.id, evaluation.strength);
        continue;
      }
      if (open !== undefined) droppedIds.add(open.id);
      const earlier = input.signals.find(
        (signal) =>
          signal.origin === "data_rule" && signal.dedupeKey === dedupeKey,
      );
      if (earlier === undefined) {
        newSignals.push({
          kind,
          occurredOn,
          strength: evaluation.strength,
        });
      } else {
        reopenedIds.add(earlier.id);
        restatedStrength.set(earlier.id, evaluation.strength);
      }
      continue;
    }

    let state: "false" | "unknown" | "stale" = "false";
    if (evaluation.state === "unknown") {
      unknownReasons[kind] = evaluation.reason;
      state =
        open !== undefined && isUnconfirmedTooLong(open, rules, asOf)
          ? "stale"
          : "unknown";
    }
    if (open !== undefined && state !== "unknown") droppedIds.add(open.id);
    outcomes.push({
      dedupeKey: null,
      evidence: null,
      kind,
      live: false,
      occurredOn: null,
      state,
      strength: null,
    });
  }

  const live: MarketScoredSignal[] = [...newSignals];
  const liveSignalIds: string[] = [];
  for (const signal of input.signals) {
    if (droppedIds.has(signal.id)) continue;
    const counts = reopenedIds.has(signal.id)
      ? true
      : isMarketSignalLive(signal, rules, asOf);
    if (!counts) continue;
    liveSignalIds.push(signal.id);
    live.push({
      kind: signal.kind,
      occurredOn: signal.occurredOn,
      strength: restatedStrength.get(signal.id) ?? signal.strength,
    });
  }
  liveSignalIds.sort();

  return Object.freeze({
    derivation: Object.freeze({
      liveSignalIds: Object.freeze(liveSignalIds),
      rules: Object.freeze(outcomes),
      schemaVersion: marketSignalDerivationSchemaVersion,
      score: marketOpennessScore(live, rules, asOf),
    }),
    unknownReasons: Object.freeze(unknownReasons),
  });
}
