/**
 * What a tracked company looked like on a past day: its headcount, size band, last funding round, total
 * raised, stage and, for one team, its headcount, each part known or unknown with its own reason.
 *
 * The database returns only the stored observations next to each requested day (the headcount points
 * either side of it for each provider, the team months either side of it, every funding round, the listing
 * day and the day funding was last read) and this module decides. The true nearest point to a day is always
 * one of the two next to it, so the observations a batch carries for several days are exact for each of
 * them. A headcount is never taken from a point outside the tolerance, a stage is never inferred from the
 * absence of a round, and counts of two providers are never put on one scale. A part that cannot be
 * answered says why and never borrows from another part.
 *
 * Every day is a `YYYY-MM-DD` text, every figure an integer, and no function reads a clock.
 */

import type { MarketHeadcountProvider } from "../market-signals/headcount-backfill.ts";
import {
  calendarDayNumber,
  floorDivide,
  formatCalendarDay,
  parseCalendarDay,
} from "../market-signals/signal-days.ts";
import {
  calendarDayMonthsBefore,
  partialDateDayBounds,
  type PartialCalendarDate,
} from "../partial-date-months.ts";
import type { TalentIntelligencePolicyValues } from "./policy.ts";
import { talentFunctionKeys, type TalentFunctionKey } from "./role-function.ts";

/** Stages in the order a company passes through them. A stage's rank is its 1-based position. */
export const companyAsOfStages = [
  "pre_seed",
  "seed",
  "series_a",
  "series_b",
  "series_c",
  "series_d",
  "series_e",
  "series_f",
  "series_g",
  "series_h",
  "public",
] as const;
export type CompanyAsOfStage = (typeof companyAsOfStages)[number];

/**
 * Round types that move money without moving the company along: the stage is whatever the last other round
 * made it.
 */
export const companyAsOfNeutralRoundTypes = [
  "convertible_note",
  "debt_financing",
  "grant",
  "non_equity_assistance",
  "secondary_market",
] as const;

const publicRoundTypes: readonly string[] = [
  "ipo",
  "post_ipo_equity",
  "post_ipo_debt",
  "post_ipo_secondary",
];

export const companySizeBands = [
  "up_to_10",
  "11_to_50",
  "51_to_200",
  "201_to_500",
  "501_to_1000",
  "1001_to_5000",
  "5001_to_10000",
  "over_10000",
] as const;
export type CompanySizeBand = (typeof companySizeBands)[number];

/** The smallest headcount of each band, in the order of `companySizeBands`. */
const companySizeBandFloors: readonly number[] = Object.freeze([
  0, 11, 51, 201, 501, 1001, 5001, 10_001,
]);

export type CompanyAsOfFunctionKey = Exclude<TalentFunctionKey, "other">;

/** The teams a company can be asked about. `other` holds every label no team claims, so it names no team. */
export const companyAsOfFunctionKeys: readonly CompanyAsOfFunctionKey[] =
  Object.freeze(
    talentFunctionKeys.filter(
      (key): key is CompanyAsOfFunctionKey => key !== "other",
    ),
  );

/** The most (company, day, team) pairs one database read answers. */
export const companyAsOfPairMaximum = 1000;
/** The most questions one use-case call answers. A growth question uses two pairs. */
export const companyAsOfQuestionMaximum = 500;
/** The earliest day a question may name. */
export const companyAsOfEarliestDay = "1900-01-01";

export const companyAsOfOutcomes = ["loaded", "invalid_request"] as const;
export type CompanyAsOfOutcome = (typeof companyAsOfOutcomes)[number];

export const marketCompanyAsOfTrackingStatuses = [
  "tracked",
  "dormant",
  "untracked",
] as const;
export type MarketCompanyAsOfTrackingStatus =
  (typeof marketCompanyAsOfTrackingStatuses)[number];

export type MarketCompanyAsOfHeadcountPoint = Readonly<{
  provider: MarketHeadcountProvider;
  observedOn: string;
  headcount: number;
}>;

export type MarketCompanyAsOfRound = Readonly<{
  announcedOn: string;
  roundType: string;
  amountUsd: number | null;
}>;

/** One team and month: every label of the team summed. `observedOn` is the latest day any label was read. */
export type MarketCompanyAsOfFunctionMonth = Readonly<{
  functionKey: CompanyAsOfFunctionKey;
  periodMonth: string;
  observedOn: string;
  headcount: number;
  labelCount: number;
}>;

/**
 * What is stored for one company, as much of it as a set of questions needs. `fundingStoredOn` is the UTC
 * day of the newest funding read that stored its answer, null when funding was never read.
 */
export type MarketCompanyAsOfHistory = Readonly<{
  marketCompanyId: string;
  trackingStatus: MarketCompanyAsOfTrackingStatus;
  listedOn: string | null;
  fundingStoredOn: string | null;
  rounds: readonly MarketCompanyAsOfRound[];
  headcountPoints: readonly MarketCompanyAsOfHeadcountPoint[];
  functionMonths: readonly MarketCompanyAsOfFunctionMonth[];
}>;

export type CompanyAsOfSettings = Readonly<{
  headcountToleranceMonths: number;
  earlyJoinerHeadcountUnder: number;
  earlyJoinerBeforeStageRank: number;
}>;

const policyKeys = {
  headcountToleranceMonths: "company_as_of_headcount_tolerance_months",
  earlyJoinerHeadcountUnder: "company_early_joiner_headcount_under",
  earlyJoinerBeforeStageRank: "company_early_joiner_before_stage_rank",
} as const;

/** The three settings out of a policy version's values. A missing or non-integer one is a defect, not a default. */
export function companyAsOfSettingsFromPolicy(
  values: TalentIntelligencePolicyValues,
): CompanyAsOfSettings {
  const read = (key: string): number => {
    const value = values[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new RangeError(`The policy setting ${key} is not an integer.`);
    }
    return value;
  };
  return Object.freeze({
    headcountToleranceMonths: read(policyKeys.headcountToleranceMonths),
    earlyJoinerHeadcountUnder: read(policyKeys.earlyJoinerHeadcountUnder),
    earlyJoinerBeforeStageRank: read(policyKeys.earlyJoinerBeforeStageRank),
  });
}

export function companyStageRank(stage: CompanyAsOfStage): number {
  return companyAsOfStages.indexOf(stage) + 1;
}

/**
 * The stage a round type makes a company, `neutral` for a type that leaves the stage as it was, and null for
 * a type this module does not place (`angel`, `series_unknown`, `venture_round` and any token not listed).
 */
export function companyStageOfRoundType(
  roundType: string,
): CompanyAsOfStage | "neutral" | null {
  if ((companyAsOfNeutralRoundTypes as readonly string[]).includes(roundType)) {
    return "neutral";
  }
  if (publicRoundTypes.includes(roundType)) return "public";
  return (
    companyAsOfStages.find(
      (candidate) => candidate === roundType && candidate !== "public",
    ) ?? null
  );
}

export function companySizeBandOf(headcount: number): CompanySizeBand {
  if (!Number.isSafeInteger(headcount) || headcount < 0) {
    throw new RangeError("A headcount is a whole number of people from 0.");
  }
  for (let index = companySizeBandFloors.length - 1; index >= 0; index -= 1) {
    if (headcount >= (companySizeBandFloors[index] as number)) {
      return companySizeBands[index] as CompanySizeBand;
    }
  }
  return companySizeBands[0];
}

function dayOf(text: string) {
  const day = parseCalendarDay(text);
  if (day === null) throw new RangeError(`${text} is not a calendar day.`);
  return day;
}

/** Calendar days, text comparable: the earliest and latest day within `months` whole months of `on`. */
function toleranceWindow(on: string, months: number) {
  const day = dayOf(on);
  return {
    earliest: formatCalendarDay(calendarDayMonthsBefore(day, months)),
    latest: formatCalendarDay(calendarDayMonthsBefore(day, -months)),
  };
}

function distanceDays(from: string, to: string): number {
  return Math.abs(
    calendarDayNumber(dayOf(from)) - calendarDayNumber(dayOf(to)),
  );
}

export type CompanyAsOfHeadcount =
  | Readonly<{
      status: "known";
      headcount: number;
      observedOn: string;
      provider: MarketHeadcountProvider;
      distanceDays: number;
    }>
  | Readonly<{ status: "unknown"; reason: "no_points" | "outside_tolerance" }>;

type HeadcountReading = Extract<CompanyAsOfHeadcount, { status: "known" }>;

const providerOrder: Readonly<Record<MarketHeadcountProvider, number>> =
  Object.freeze({ crust: 0, exa: 1 });

function nearestReading(
  points: readonly MarketCompanyAsOfHeadcountPoint[],
  on: string,
  toleranceMonths: number,
): HeadcountReading | null {
  const window = toleranceWindow(on, toleranceMonths);
  let best: HeadcountReading | null = null;
  for (const point of points) {
    if (
      point.observedOn < window.earliest ||
      point.observedOn > window.latest
    ) {
      continue;
    }
    const candidate: HeadcountReading = {
      status: "known",
      headcount: point.headcount,
      observedOn: point.observedOn,
      provider: point.provider,
      distanceDays: distanceDays(point.observedOn, on),
    };
    if (
      best === null ||
      candidate.distanceDays < best.distanceDays ||
      (candidate.distanceDays === best.distanceDays &&
        (candidate.observedOn < best.observedOn ||
          (candidate.observedOn === best.observedOn &&
            providerOrder[candidate.provider] < providerOrder[best.provider])))
    ) {
      best = candidate;
    }
  }
  return best === null ? null : Object.freeze(best);
}

/**
 * The headcount at a day: the stored point nearest to it, from either provider, within the tolerance. A
 * tie goes to the earlier day, and the same day from both providers goes to Crustdata.
 */
export function companyHeadcountAt(
  history: Pick<MarketCompanyAsOfHistory, "headcountPoints">,
  on: string,
  settings: CompanyAsOfSettings,
): CompanyAsOfHeadcount {
  const reading = nearestReading(
    history.headcountPoints,
    on,
    settings.headcountToleranceMonths,
  );
  if (reading !== null) return reading;
  return Object.freeze({
    status: "unknown",
    reason:
      history.headcountPoints.length === 0 ? "no_points" : "outside_tolerance",
  });
}

export type CompanyAsOfFundingReason = "funding_not_enriched" | "funding_stale";

export type CompanyAsOfSizeBand =
  | Readonly<{ status: "known"; band: CompanySizeBand }>
  | Readonly<{ status: "unknown"; reason: "headcount_unknown" }>;

export type CompanyAsOfLastRound =
  | Readonly<{ status: "known"; announcedOn: string; roundType: string }>
  | Readonly<{
      status: "unknown";
      reason: CompanyAsOfFundingReason | "no_round_before";
    }>;

export type CompanyAsOfTotalRaised =
  | Readonly<{ status: "known"; usd: number; roundCount: number }>
  | Readonly<{
      status: "unknown";
      reason: CompanyAsOfFundingReason | "no_round_before";
    }>
  | Readonly<{
      status: "unknown";
      reason: "amount_missing";
      knownUsd: number;
      roundsWithoutAmount: number;
    }>;

export type CompanyAsOfStageAnswer =
  | Readonly<{ status: "known"; stage: "public"; source: "listing" }>
  | Readonly<{
      status: "known";
      stage: CompanyAsOfStage;
      source: "round";
      announcedOn: string;
      roundType: string;
    }>
  | Readonly<{
      status: "unknown";
      reason: CompanyAsOfFundingReason | "no_round_before" | "round_not_staged";
    }>;

export type CompanyAsOfFunctionHeadcount =
  | Readonly<{
      status: "known";
      functionKey: CompanyAsOfFunctionKey;
      headcount: number;
      periodMonth: string;
      observedOn: string;
      labelCount: number;
    }>
  | Readonly<{ status: "unknown"; reason: "no_points" | "outside_tolerance" }>;

export type CompanyAsOf =
  | Readonly<{ status: "untracked" }>
  | Readonly<{
      status: "answered";
      trackingStatus: "tracked" | "dormant";
      on: string;
      headcount: CompanyAsOfHeadcount;
      sizeBand: CompanyAsOfSizeBand;
      lastRound: CompanyAsOfLastRound;
      totalRaised: CompanyAsOfTotalRaised;
      stage: CompanyAsOfStageAnswer;
      functionHeadcount: CompanyAsOfFunctionHeadcount | null;
    }>;

/** Why no funding part can be answered for a day, or null when the stored funding covers it. */
function fundingGap(
  history: Pick<MarketCompanyAsOfHistory, "fundingStoredOn">,
  on: string,
  toleranceMonths: number,
): CompanyAsOfFundingReason | null {
  if (history.fundingStoredOn === null) return "funding_not_enriched";
  // A round announced after the last read could be missing, so a day further past it than the tolerance is not
  // covered.
  if (on > toleranceWindow(history.fundingStoredOn, toleranceMonths).latest) {
    return "funding_stale";
  }
  return null;
}

type RoundTier = 0 | 1 | 2;

function roundTier(roundType: string): { tier: RoundTier; rank: number } {
  const stage = companyStageOfRoundType(roundType);
  if (stage === "neutral") return { tier: 0, rank: 0 };
  if (stage === null) return { tier: 1, rank: 0 };
  return { tier: 2, rank: companyStageRank(stage) };
}

/**
 * Rounds in the order they happened. On one day a neutral round comes before an unplaced one and that before
 * a staged one, the highest stage last, so the last round of a day is the one that sets the stage.
 */
function orderedRounds(
  rounds: readonly MarketCompanyAsOfRound[],
): readonly MarketCompanyAsOfRound[] {
  return [...rounds].sort((left, right) => {
    if (left.announcedOn !== right.announcedOn) {
      return left.announcedOn < right.announcedOn ? -1 : 1;
    }
    const leftTier = roundTier(left.roundType);
    const rightTier = roundTier(right.roundType);
    if (leftTier.tier !== rightTier.tier) return leftTier.tier - rightTier.tier;
    if (leftTier.rank !== rightTier.rank) return leftTier.rank - rightTier.rank;
    if (left.roundType === right.roundType) return 0;
    return left.roundType < right.roundType ? -1 : 1;
  });
}

function nearestFunctionMonth(
  months: readonly MarketCompanyAsOfFunctionMonth[],
  on: string,
  toleranceMonths: number,
): MarketCompanyAsOfFunctionMonth | null {
  const window = toleranceWindow(on, toleranceMonths);
  let best: MarketCompanyAsOfFunctionMonth | null = null;
  let bestDistance = 0;
  for (const month of months) {
    if (
      month.observedOn < window.earliest ||
      month.observedOn > window.latest
    ) {
      continue;
    }
    const distance = distanceDays(month.observedOn, on);
    if (
      best === null ||
      distance < bestDistance ||
      (distance === bestDistance && month.observedOn < best.observedOn)
    ) {
      best = month;
      bestDistance = distance;
    }
  }
  return best;
}

function companyAsOfLastRound(
  gap: CompanyAsOfFundingReason | null,
  before: readonly MarketCompanyAsOfRound[],
): CompanyAsOfLastRound {
  if (gap !== null) return { status: "unknown", reason: gap };
  const last = before.at(-1);
  if (last === undefined)
    return { status: "unknown", reason: "no_round_before" };
  return {
    status: "known",
    announcedOn: last.announcedOn,
    roundType: last.roundType,
  };
}

function companyAsOfTotalRaised(
  gap: CompanyAsOfFundingReason | null,
  before: readonly MarketCompanyAsOfRound[],
): CompanyAsOfTotalRaised {
  if (gap !== null) return { status: "unknown", reason: gap };
  if (before.length === 0) {
    return { status: "unknown", reason: "no_round_before" };
  }
  let usd = 0;
  let roundsWithoutAmount = 0;
  for (const round of before) {
    if (round.amountUsd === null) roundsWithoutAmount += 1;
    else usd += round.amountUsd;
  }
  if (roundsWithoutAmount > 0) {
    return {
      status: "unknown",
      reason: "amount_missing",
      knownUsd: usd,
      roundsWithoutAmount,
    };
  }
  return { status: "known", usd, roundCount: before.length };
}

function companyAsOfStage(
  history: Pick<MarketCompanyAsOfHistory, "listedOn">,
  gap: CompanyAsOfFundingReason | null,
  before: readonly MarketCompanyAsOfRound[],
  on: string,
): CompanyAsOfStageAnswer {
  if (history.listedOn !== null && history.listedOn <= on) {
    return { status: "known", stage: "public", source: "listing" };
  }
  if (gap !== null) return { status: "unknown", reason: gap };
  let setting: MarketCompanyAsOfRound | undefined;
  for (let index = before.length - 1; index >= 0; index -= 1) {
    const round = before[index] as MarketCompanyAsOfRound;
    if (companyStageOfRoundType(round.roundType) !== "neutral") {
      setting = round;
      break;
    }
  }
  if (setting === undefined) {
    return { status: "unknown", reason: "no_round_before" };
  }
  const stage = companyStageOfRoundType(setting.roundType);
  if (stage === null || stage === "neutral") {
    return { status: "unknown", reason: "round_not_staged" };
  }
  return {
    status: "known",
    stage,
    source: "round",
    announcedOn: setting.announcedOn,
    roundType: setting.roundType,
  };
}

/**
 * Everything the stored history says about a company on a day, each part on its own. A round announced on the
 * day counts as before it. `functionKey` asks for one team's headcount as well.
 */
export function companyAsOf(
  history: MarketCompanyAsOfHistory,
  on: string,
  functionKey: CompanyAsOfFunctionKey | null,
  settings: CompanyAsOfSettings,
): CompanyAsOf {
  if (history.trackingStatus === "untracked") {
    return Object.freeze({ status: "untracked" });
  }
  const headcount = companyHeadcountAt(history, on, settings);
  const gap = fundingGap(history, on, settings.headcountToleranceMonths);
  const before = orderedRounds(
    history.rounds.filter((round) => round.announcedOn <= on),
  );
  let functionHeadcount: CompanyAsOfFunctionHeadcount | null = null;
  if (functionKey !== null) {
    const months = history.functionMonths.filter(
      (month) => month.functionKey === functionKey,
    );
    const month = nearestFunctionMonth(
      months,
      on,
      settings.headcountToleranceMonths,
    );
    functionHeadcount =
      month !== null
        ? {
            status: "known",
            functionKey,
            headcount: month.headcount,
            periodMonth: month.periodMonth,
            observedOn: month.observedOn,
            labelCount: month.labelCount,
          }
        : {
            status: "unknown",
            reason: months.length === 0 ? "no_points" : "outside_tolerance",
          };
  }
  return deepFreeze({
    status: "answered",
    trackingStatus: history.trackingStatus,
    on,
    headcount,
    sizeBand:
      headcount.status === "known"
        ? { status: "known", band: companySizeBandOf(headcount.headcount) }
        : { status: "unknown", reason: "headcount_unknown" },
    lastRound: companyAsOfLastRound(gap, before),
    totalRaised: companyAsOfTotalRaised(gap, before),
    stage: companyAsOfStage(history, gap, before, on),
    functionHeadcount,
  });
}

export type CompanyEarlyJoinerVerdict = "yes" | "no" | "unknown";

export type CompanyEarlyJoinerHeadcountPart =
  | Readonly<{
      verdict: "yes" | "no";
      headcount: number;
      observedOn: string;
      provider: MarketHeadcountProvider;
      distanceDays: number;
      headcountUnder: number;
    }>
  | Readonly<{
      verdict: "unknown";
      reason: "start_too_vague" | "no_points" | "outside_tolerance";
      headcountUnder: number;
    }>;

export type CompanyEarlyJoinerEvent = Readonly<{
  stage: CompanyAsOfStage;
  announcedOn: string;
  source: "round" | "listing";
  roundType: string | null;
}>;

export type CompanyEarlyJoinerRoundPart =
  | Readonly<{
      verdict: "yes" | "no";
      namedStage: CompanyAsOfStage;
      deciding: CompanyEarlyJoinerEvent;
    }>
  | Readonly<{
      verdict: "unknown";
      namedStage: CompanyAsOfStage;
      reason: "no_named_round" | "funding_not_enriched";
    }>;

export type CompanyEarlyJoiner =
  | Readonly<{ status: "untracked" }>
  | Readonly<{
      status: "answered";
      trackingStatus: "tracked" | "dormant";
      start: PartialCalendarDate;
      answer: CompanyEarlyJoinerVerdict;
      headcountPart: CompanyEarlyJoinerHeadcountPart;
      roundPart: CompanyEarlyJoinerRoundPart;
    }>;

function partialStartBounds(start: PartialCalendarDate) {
  const bounds = partialDateDayBounds(start);
  if (bounds === null) {
    throw new RangeError("The start is not a valid partial calendar date.");
  }
  return {
    earliest: formatCalendarDay(bounds.earliest),
    latest: formatCalendarDay(bounds.latest),
  };
}

function eventsOf(
  history: Pick<MarketCompanyAsOfHistory, "rounds" | "listedOn">,
): readonly (CompanyEarlyJoinerEvent & { rank: number })[] {
  const events: (CompanyEarlyJoinerEvent & { rank: number })[] = [];
  for (const round of history.rounds) {
    const stage = companyStageOfRoundType(round.roundType);
    if (stage === null || stage === "neutral") continue;
    events.push({
      stage,
      rank: companyStageRank(stage),
      announcedOn: round.announcedOn,
      source: "round",
      roundType: round.roundType,
    });
  }
  if (history.listedOn !== null) {
    events.push({
      stage: "public",
      rank: companyStageRank("public"),
      announcedOn: history.listedOn,
      source: "listing",
      roundType: null,
    });
  }
  return events.sort((left, right) =>
    left.announcedOn !== right.announcedOn
      ? left.announcedOn < right.announcedOn
        ? -1
        : 1
      : left.rank - right.rank,
  );
}

function earlyJoinerRoundPart(
  history: MarketCompanyAsOfHistory,
  bounds: { earliest: string; latest: string },
  settings: CompanyAsOfSettings,
): CompanyEarlyJoinerRoundPart {
  const rank = settings.earlyJoinerBeforeStageRank;
  const namedStage = companyAsOfStages[rank - 1];
  if (namedStage === undefined) {
    throw new RangeError("The early joiner stage rank names no stage.");
  }
  const events = eventsOf(history);
  const reached = events.find(
    (event) => event.rank >= rank && event.announcedOn <= bounds.earliest,
  );
  const describe = (
    event: CompanyEarlyJoinerEvent,
  ): CompanyEarlyJoinerEvent => ({
    stage: event.stage,
    announcedOn: event.announcedOn,
    source: event.source,
    roundType: event.roundType,
  });
  if (reached !== undefined) {
    return { verdict: "no", namedStage, deciding: describe(reached) };
  }
  // The stage can only be shown not to be reached when no event of that rank or above could fall before the
  // start: one inside the start's own month or year leaves the answer open, whatever follows it.
  const reachedWithinStart = events.some(
    (event) => event.rank >= rank && event.announcedOn <= bounds.latest,
  );
  const notYet = reachedWithinStart
    ? undefined
    : events.find(
        (event) => event.rank <= rank && event.announcedOn > bounds.latest,
      );
  if (notYet !== undefined) {
    return { verdict: "yes", namedStage, deciding: describe(notYet) };
  }
  const unread =
    history.fundingStoredOn === null &&
    !events.some((event) => event.source === "listing");
  return {
    verdict: "unknown",
    namedStage,
    reason: unread ? "funding_not_enriched" : "no_named_round",
  };
}

/**
 * Whether someone who started on a (possibly partial) day joined early: the company was under the policy's
 * headcount then, or had not yet reached the policy's stage. Either part saying yes makes the answer yes, both
 * saying no makes it no, anything else is unknown. A start inside a month or year that holds the deciding
 * round proves nothing about that round, and a year-long start leaves the headcount unknown.
 */
export function companyEarlyJoiner(
  history: MarketCompanyAsOfHistory,
  start: PartialCalendarDate,
  settings: CompanyAsOfSettings,
): CompanyEarlyJoiner {
  if (history.trackingStatus === "untracked") {
    return Object.freeze({ status: "untracked" });
  }
  const bounds = partialStartBounds(start);
  const headcountUnder = settings.earlyJoinerHeadcountUnder;
  let headcountPart: CompanyEarlyJoinerHeadcountPart;
  if (start.precision === "year") {
    headcountPart = {
      verdict: "unknown",
      reason: "start_too_vague",
      headcountUnder,
    };
  } else {
    const reading = companyHeadcountAt(history, bounds.earliest, settings);
    headcountPart =
      reading.status === "known"
        ? {
            verdict: reading.headcount < headcountUnder ? "yes" : "no",
            headcount: reading.headcount,
            observedOn: reading.observedOn,
            provider: reading.provider,
            distanceDays: reading.distanceDays,
            headcountUnder,
          }
        : { verdict: "unknown", reason: reading.reason, headcountUnder };
  }
  const roundPart = earlyJoinerRoundPart(history, bounds, settings);
  const answer: CompanyEarlyJoinerVerdict =
    headcountPart.verdict === "yes" || roundPart.verdict === "yes"
      ? "yes"
      : headcountPart.verdict === "no" && roundPart.verdict === "no"
        ? "no"
        : "unknown";
  return deepFreeze({
    status: "answered",
    trackingStatus: history.trackingStatus,
    start,
    answer,
    headcountPart,
    roundPart,
  });
}

export type CompanyGrowthPoint = Readonly<{
  observedOn: string;
  headcount: number;
}>;

export type CompanyGrowthWhileThere =
  | Readonly<{ status: "untracked" }>
  | Readonly<{
      status: "answered";
      trackingStatus: "tracked" | "dormant";
      growth:
        | Readonly<{
            status: "known";
            provider: MarketHeadcountProvider;
            start: CompanyGrowthPoint;
            end: CompanyGrowthPoint;
            ratioBp: number;
          }>
        | Readonly<{
            status: "unknown";
            reason:
              | "start_unknown"
              | "end_unknown"
              | "no_common_provider"
              | "start_zero";
          }>;
    }>;

/**
 * The company's headcount when someone started and when they left, and the ratio of the two in basis points.
 * Both figures come from one provider, Crustdata when it has both and Exa otherwise, so the ratio never
 * compares two providers' counts.
 */
export function companyGrowthWhileThere(
  history: MarketCompanyAsOfHistory,
  startOn: string,
  endOn: string,
  settings: CompanyAsOfSettings,
): CompanyGrowthWhileThere {
  if (history.trackingStatus === "untracked") {
    return Object.freeze({ status: "untracked" });
  }
  if (startOn > endOn) {
    throw new RangeError("The end of a stay is not before its start.");
  }
  const answered = (
    growth: Extract<CompanyGrowthWhileThere, { status: "answered" }>["growth"],
  ): CompanyGrowthWhileThere =>
    deepFreeze({
      status: "answered",
      trackingStatus: history.trackingStatus as "tracked" | "dormant",
      growth,
    });
  const readings = (on: string) =>
    (["crust", "exa"] as const).map((provider) => ({
      provider,
      reading: nearestReading(
        history.headcountPoints.filter((point) => point.provider === provider),
        on,
        settings.headcountToleranceMonths,
      ),
    }));
  const starts = readings(startOn);
  const ends = readings(endOn);
  for (const provider of ["crust", "exa"] as const) {
    const start = starts.find((entry) => entry.provider === provider)?.reading;
    const end = ends.find((entry) => entry.provider === provider)?.reading;
    if (start === null || start === undefined) continue;
    if (end === null || end === undefined) continue;
    if (start.headcount === 0) {
      return answered({ status: "unknown", reason: "start_zero" });
    }
    return answered({
      status: "known",
      provider,
      start: { observedOn: start.observedOn, headcount: start.headcount },
      end: { observedOn: end.observedOn, headcount: end.headcount },
      ratioBp: floorDivide(end.headcount * 10_000, start.headcount),
    });
  }
  if (starts.every((entry) => entry.reading === null)) {
    return answered({ status: "unknown", reason: "start_unknown" });
  }
  if (ends.every((entry) => entry.reading === null)) {
    return answered({ status: "unknown", reason: "end_unknown" });
  }
  return answered({ status: "unknown", reason: "no_common_provider" });
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
