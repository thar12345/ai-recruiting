/**
 * S3 (PRO-302). The company-fact cache view an `employer_definition`
 * requirement and the `employer_growth` preference read, and the pure
 * planning that decides which employers still need a (paid) weekly headcount
 * history fetch before a run's `employer_definition` requirements can be
 * evaluated confidently. The paid snapshot set is chosen in
 * `sourcing-company-facts-selection.ts`.
 *
 * Pure and deterministic: no clock, no fetch, no database. `asOfDateUtc` is
 * injected exactly like the F1 compiler's, F7 scorer's and S1 evaluator's own
 * option of that name. `ensureCompanyFacts` (below) is the one place that
 * actually calls a store or a provider; everything else here only reads an
 * already-loaded `CompanyFactsView` map.
 */

import type { PartialCalendarDate } from "@provena/domain";
import { calendarDayMonthsBefore, partialDateDayBounds } from "@provena/domain";
import {
  forEachSourcingChecklistPredicate,
  sourcingChecklistFundingStages,
  type SourcingChecklistCompanyClassPredicate,
  type SourcingChecklistDefinition,
  type SourcingChecklistDefinitionV2,
  type SourcingChecklistEvidenceDetail,
  type SourcingChecklistFundingStage,
  type SourcingChecklistSpec,
} from "@provena/contracts";
import {
  buildEmployerStints,
  earlierDate,
  employerStintsForQuantifier,
  monthsBetween,
  readProfile,
  type SourcingEmployerStint,
} from "./sourcing-profile-facts.ts";

/** A cached weekly headcount observation. */
export type CompanyHeadcountPoint = Readonly<{
  headcount: number;
  observedOn: string;
}>;

/** One dated funding round from the cached history fetch. */
export type CompanyFundingRound = Readonly<{
  amountUsd: number | null;
  announcedOn: string;
  roundType: string;
}>;

/** The company-facts providers: Crust company ids are positive integers and
 * Exa's are opaque strings, so every id here is text. */
export type CompanyFactsProviderName = "crust" | "exa";

/** What the checklist evaluator and signal scorer need about one company,
 * assembled by `packages/database/src/company-facts-repository.ts` from
 * `app.company_facts`/`app.company_headcount_history`/
 * `app.company_funding_rounds`. `snapshotObservedAt` null means the snapshot
 * itself was never fetched (phase 1 has not run for this company yet); every
 * other field is only meaningful once it is set. */
export type CompanyFactsView = Readonly<{
  acquisitionStatus: string | null;
  /** What the company says it does, bounded (1,000 characters, no control
   * characters). Exa only, and null for a Crust company, a lookup that found
   * nothing, and any snapshot cached before descriptions were stored: for it a
   * null reads as "no description", never as "none exists". */
  description: string | null;
  /** When a description lookup last answered for the company (an Exa lookup
   * that found no entity included), as an ISO instant; null for a company never
   * looked up for one, which is what a snapshot cached before descriptions
   * existed reads as. */
  descriptionObservedAt: string | null;
  /** Dated rounds from the history fetch, ascending by `announcedOn`. Empty
   * until history is cached. */
  fundingRounds: readonly CompanyFundingRound[];
  growthPctTwelveMonthToday: number | null;
  /** Today's headcount from the snapshot. */
  headcountTotal: number | null;
  history: readonly CompanyHeadcountPoint[];
  historyStatus: "none" | "pending" | "complete" | "unavailable";
  ipoOn: string | null;
  /** Date of the snapshot's last round; null when the provider gave none. */
  lastFundraiseOn: string | null;
  /** The snapshot's last round, as the provider's normalised token. */
  lastRoundType: string | null;
  /** The provider whose id `providerCompanyId` is. An Exa record carries no
   * acquisition status, IPO date or headcount history, so for it a null
   * reads as "not recorded" rather than "none". */
  provider: CompanyFactsProviderName;
  providerCompanyId: string;
  snapshotObservedAt: string | null;
  totalInvestmentUsd: number | null;
  yearFounded: number | null;
}>;

export type SourcingCompanyFactsInputRow = Readonly<{ profileJson: unknown }>;

// ---------------------------------------------------------------------------
// Which employers appear at all
// ---------------------------------------------------------------------------

/** Every distinct provider company id appearing in any row's employment
 * history. A cache read's key set (the rescore, the canary's judgement
 * staging): it reads more than any evaluator can use, which costs nothing
 * against the cache. A paid snapshot fetch uses `collectSnapshotCompanyIds`
 * (`sourcing-company-facts-selection.ts`) instead, which reads only the
 * employers the spec's quantifiers do (PRO-324). */
export function collectEmployerCompanyIds(
  rows: readonly SourcingCompanyFactsInputRow[],
): readonly string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    const profile = readProfile(row.profileJson);
    for (const entry of [
      ...profile.currentEmployment,
      ...profile.pastEmployment,
    ]) {
      if (entry.providerCompanyId !== null) ids.add(entry.providerCompanyId);
    }
  }
  return Object.freeze([...ids].sort());
}

// ---------------------------------------------------------------------------
// Date/history arithmetic
// ---------------------------------------------------------------------------

const growthMinimumStintMonths = 6;
const growthHistoryAnchorToleranceDays = 90;
const headcountHistoryAnchorToleranceDays = 90;
/** PRO-311 (R3): the fixed shortfall `minMonths` tolerates before a stint
 * fails outright. It is not the requirement's allowance, which is in growth
 * points. */
const minimumStintToleranceMonths = 3;

function daysSinceEpoch(
  day: Readonly<{ day: number; month: number; year: number }>,
): number {
  return Math.floor(Date.UTC(day.year, day.month - 1, day.day) / 86_400_000);
}

const isoDayPattern = /^(\d{4})-(\d{2})-(\d{2})$/u;

function isoDateToDays(value: string): number | null {
  const match = isoDayPattern.exec(value);
  if (match === null) return null;
  return daysSinceEpoch({
    day: Number(match[3]),
    month: Number(match[2]),
    year: Number(match[1]),
  });
}

function partialDateToDays(date: PartialCalendarDate): number | null {
  const bounds = partialDateDayBounds(date);
  return bounds === null ? null : daysSinceEpoch(bounds.earliest);
}

function partialDateLatestDays(date: PartialCalendarDate): number | null {
  const bounds = partialDateDayBounds(date);
  return bounds === null ? null : daysSinceEpoch(bounds.latest);
}

/** The history point nearest `anchorDays`, within `toleranceDays`, or `null`
 * when no point is that close (plan §6: "each within 90 days of its anchor"). */
function nearestHistoryPoint(
  history: readonly CompanyHeadcountPoint[],
  anchorDays: number | null,
  toleranceDays: number,
): CompanyHeadcountPoint | null {
  if (anchorDays === null) return null;
  let best: CompanyHeadcountPoint | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const point of history) {
    const pointDays = isoDateToDays(point.observedOn);
    if (pointDays === null) continue;
    const distance = Math.abs(pointDays - anchorDays);
    if (distance <= toleranceDays && distance < bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }
  return best;
}

type StintWindow = Pick<
  SourcingEmployerStint,
  "earliestStart" | "isCurrent" | "latestEnd"
>;

/**
 * CAGR between the history points nearest a stint's start and end (end = the
 * as-of date for a current stint), rounded to one decimal percent. `null`
 * when the stint is shorter than six months, has no dated end, or either
 * anchor has no history point within ninety days -- the caller falls back to
 * `growthToday` (S3-3).
 */
export function growthWhileThere(
  history: readonly CompanyHeadcountPoint[],
  stint: StintWindow,
  asOf: PartialCalendarDate,
): number | null {
  if (history.length === 0 || stint.earliestStart === null) return null;
  const endAnchor = stint.isCurrent ? asOf : stint.latestEnd;
  if (endAnchor === null) return null;
  const spanMonths = monthsBetween(stint.earliestStart, endAnchor);
  if (spanMonths === null || spanMonths < growthMinimumStintMonths) return null;

  const startPoint = nearestHistoryPoint(
    history,
    partialDateToDays(stint.earliestStart),
    growthHistoryAnchorToleranceDays,
  );
  const endPoint = nearestHistoryPoint(
    history,
    partialDateToDays(endAnchor),
    growthHistoryAnchorToleranceDays,
  );
  if (startPoint === null || endPoint === null) return null;
  if (startPoint.headcount <= 0 || endPoint.headcount <= 0) return null;

  const cagr =
    Math.pow(endPoint.headcount / startPoint.headcount, 12 / spanMonths) - 1;
  return Math.round(cagr * 1_000) / 10;
}

/** Today's cheap 12-month growth figure from the snapshot alone -- the S3-3
 * fallback, and the only figure the `employer_growth` preference reads for a
 * stint history does not cover. */
export function growthToday(facts: CompanyFactsView): number | null {
  return facts.growthPctTwelveMonthToday;
}

/**
 * PRO-311: the cached weekly headcount nearest the stint's midpoint, within
 * ninety days. The anchors are the ones `growthWhileThere` uses. `null` when
 * either anchor is missing or no point is that close.
 */
export function headcountWhileThere(
  history: readonly CompanyHeadcountPoint[],
  stint: StintWindow,
  asOf: PartialCalendarDate,
): number | null {
  if (stint.earliestStart === null) return null;
  const endAnchor = stint.isCurrent ? asOf : stint.latestEnd;
  if (endAnchor === null) return null;
  const startDays = partialDateToDays(stint.earliestStart);
  const endDays = partialDateToDays(endAnchor);
  if (startDays === null || endDays === null) return null;
  const point = nearestHistoryPoint(
    history,
    Math.floor((startDays + endDays) / 2),
    headcountHistoryAnchorToleranceDays,
  );
  return point === null ? null : point.headcount;
}

// ---------------------------------------------------------------------------
// Funding stage
// ---------------------------------------------------------------------------

const stageByToken: ReadonlyMap<string, SourcingChecklistFundingStage> =
  new Map<string, SourcingChecklistFundingStage>([
    ...sourcingChecklistFundingStages.map((stage) => [stage, stage] as const),
    ["post_ipo_debt", "ipo"],
    ["post_ipo_equity", "ipo"],
    ["post_ipo_secondary", "ipo"],
  ]);

/** Rounds that are not an equity stage: the company's stage does not change. */
const neutralRoundTokens: ReadonlySet<string> = new Set([
  "convertible_note",
  "debt_financing",
  "grant",
  "non_equity_assistance",
  "secondary_market",
]);

type RoundClass = SourcingChecklistFundingStage | "neutral" | "unknown";

function classifyRound(token: string | null): RoundClass {
  if (token === null) return "unknown";
  const stage = stageByToken.get(token);
  if (stage !== undefined) return stage;
  return neutralRoundTokens.has(token) ? "neutral" : "unknown";
}

/**
 * Exact provider token -> closed stage. Anything absent, including a token
 * that names a non-equity round, is `null`: the stage is never guessed.
 */
export function normalizeFundingStage(
  roundType: string | null,
): SourcingChecklistFundingStage | null {
  const classified = classifyRound(roundType);
  return classified === "neutral" || classified === "unknown"
    ? null
    : classified;
}

type StageEvent = Readonly<{
  day: number;
  /** `null` is a round whose type maps to no stage. */
  stage: SourcingChecklistFundingStage | null;
}>;

function stageRank(stage: SourcingChecklistFundingStage | null): number {
  return stage === null ? -1 : sourcingChecklistFundingStages.indexOf(stage);
}

/** Dated stage changes, ascending; a same-day tie puts an unknown round first
 * and then the later stage, so the latest stage wins. */
function stageEvents(facts: CompanyFactsView): readonly StageEvent[] {
  const events: StageEvent[] = [];
  const push = (date: string | null, token: string | null): void => {
    if (date === null) return;
    const day = isoDateToDays(date);
    if (day === null) return;
    const classified = classifyRound(token);
    if (classified === "neutral") return;
    events.push({ day, stage: classified === "unknown" ? null : classified });
  };
  for (const round of facts.fundingRounds) {
    push(round.announcedOn, round.roundType);
  }
  if (facts.lastRoundType !== null) {
    push(facts.lastFundraiseOn, facts.lastRoundType);
  }
  push(facts.ipoOn, "ipo");
  events.sort(
    (left, right) =>
      left.day - right.day || stageRank(left.stage) - stageRank(right.stage),
  );
  return events.filter(
    (event, index) =>
      index === 0 ||
      event.day !== events[index - 1]!.day ||
      event.stage !== events[index - 1]!.stage,
  );
}

/** The stage of the last event on or before `day`; `null` when that event is
 * an unknown round or none precedes it. "No earlier round" is never read as
 * "unfunded", because the provider can return only the newest rounds. */
function stageAt(
  events: readonly StageEvent[],
  day: number,
): SourcingChecklistFundingStage | null {
  let stage: SourcingChecklistFundingStage | null = null;
  for (const event of events) {
    if (event.day > day) break;
    stage = event.stage;
  }
  return stage;
}

export type StageReading = Readonly<{
  /** The known stage at the window's end, or null. */
  atEnd: SourcingChecklistFundingStage | null;
  /** True when a known stage covers every part of the window. */
  complete: boolean;
  /** Known stages held inside the window, in order. */
  held: readonly SourcingChecklistFundingStage[];
}>;

function stageReadingFromEvents(
  events: readonly StageEvent[],
  stint: StintWindow,
  asOf: PartialCalendarDate,
): StageReading | null {
  const endDay = stint.isCurrent
    ? partialDateLatestDays(asOf)
    : stint.latestEnd === null
      ? null
      : partialDateLatestDays(stint.latestEnd);
  if (endDay === null) return null;
  const startDay =
    stint.earliestStart === null
      ? null
      : partialDateToDays(stint.earliestStart);
  const atEnd = stageAt(events, endDay);
  const states =
    startDay === null
      ? [atEnd]
      : [
          stageAt(events, startDay),
          ...events
            .filter((event) => event.day > startDay && event.day <= endDay)
            .map((event) => event.stage),
        ];
  return Object.freeze({
    atEnd,
    complete: startDay !== null && states.every((state) => state !== null),
    held: Object.freeze(
      states.filter(
        (state): state is SourcingChecklistFundingStage => state !== null,
      ),
    ),
  });
}

/**
 * The stages a company held between a stint's earliest start and its end (the
 * as-of date for a current stint), read from the cached rounds, the IPO date
 * and the snapshot's dated last round. The widest window the dates allow is
 * used, so a round announced in the month someone left counts as held.
 * `null` when the stint has no end date.
 */
export function stageWhileThere(
  stint: StintWindow,
  facts: CompanyFactsView,
  asOf: PartialCalendarDate,
): StageReading | null {
  return stageReadingFromEvents(stageEvents(facts), stint, asOf);
}

function stageTodayFromEvents(
  events: readonly StageEvent[],
  facts: CompanyFactsView,
  asOf: PartialCalendarDate,
): SourcingChecklistFundingStage | null {
  if (events.length === 0) return normalizeFundingStage(facts.lastRoundType);
  const asOfDay = partialDateLatestDays(asOf);
  return asOfDay === null ? null : stageAt(events, asOfDay);
}

/** Today's stage: the timeline's state at the as-of date, or, when the
 * timeline has no dated event at all, the snapshot's undated last round. */
export function stageToday(
  facts: CompanyFactsView,
  asOf: PartialCalendarDate,
): SourcingChecklistFundingStage | null {
  return stageTodayFromEvents(stageEvents(facts), facts, asOf);
}

// ---------------------------------------------------------------------------
// Funding rounds, for a "raised within" milestone
// ---------------------------------------------------------------------------

/** M-D3: a wanted round up to this many months before the window is a Near-miss. */
const raisedWithinGraceMonths = 3;

/** A post-IPO round proves the company was already public, so it is never
 * the IPO, and only the equity one raises equity. It ranks past `ipo`. */
const postIpoRank = sourcingChecklistFundingStages.length;
const postIpoEquityToken = "post_ipo_equity";
const postIpoNonEquityTokens: ReadonlySet<string> = new Set([
  "post_ipo_debt",
  "post_ipo_secondary",
]);

type MilestoneRoundClass = Readonly<{
  /** A stage round, an untyped round, a post-IPO equity round or the IPO. */
  equity: boolean;
  /** A stage's ladder index, `postIpoRank` for a post-IPO round, else null. */
  rank: number | null;
  stage: SourcingChecklistFundingStage | null;
}>;

type RoundEvent = MilestoneRoundClass & Readonly<{ day: number; on: string }>;

function milestoneRoundClass(token: string | null): MilestoneRoundClass {
  if (token === postIpoEquityToken) {
    return { equity: true, rank: postIpoRank, stage: null };
  }
  if (token !== null && postIpoNonEquityTokens.has(token)) {
    return { equity: false, rank: postIpoRank, stage: null };
  }
  const classified = classifyRound(token);
  if (classified === "neutral") {
    return { equity: false, rank: null, stage: null };
  }
  if (classified === "unknown") {
    return { equity: true, rank: null, stage: null };
  }
  return { equity: true, rank: stageRank(classified), stage: classified };
}

const ipoRoundClass: MilestoneRoundClass = Object.freeze({
  equity: true,
  rank: stageRank("ipo"),
  stage: "ipo",
});

/** Same-day order: neutral, untyped, then by ladder rank, so the last event
 * of a day is its highest-ranked round. */
function roundTieOrder(event: RoundEvent): number {
  return event.rank ?? (event.equity ? -1 : -2);
}

/**
 * Every dated round on record, ascending: the cached rounds, the snapshot's
 * dated last round unless a cached round already carries its date, and the
 * IPO date. Unlike `stageEvents` it keeps neutral and untyped rounds and does
 * not collapse repeats: a milestone asks whether a round happened, not which
 * stage was held.
 */
function roundEvents(facts: CompanyFactsView): readonly RoundEvent[] {
  const events: RoundEvent[] = [];
  const cachedDays = new Set<number>();
  const push = (
    on: string | null,
    roundClass: MilestoneRoundClass,
  ): number | null => {
    if (on === null) return null;
    const day = isoDateToDays(on);
    if (day === null) return null;
    events.push({ day, on, ...roundClass });
    return day;
  };
  for (const round of facts.fundingRounds) {
    const day = push(round.announcedOn, milestoneRoundClass(round.roundType));
    if (day !== null) cachedDays.add(day);
  }
  const lastRoundDay =
    facts.lastFundraiseOn === null
      ? null
      : isoDateToDays(facts.lastFundraiseOn);
  if (lastRoundDay !== null && !cachedDays.has(lastRoundDay)) {
    push(facts.lastFundraiseOn, milestoneRoundClass(facts.lastRoundType));
  }
  push(facts.ipoOn, ipoRoundClass);
  return events.sort(
    (left, right) =>
      left.day - right.day || roundTieOrder(left) - roundTieOrder(right),
  );
}

// ---------------------------------------------------------------------------
// `employer_definition` requirement evaluation
// ---------------------------------------------------------------------------

type Measured = "today" | "while_there";

export type EmployerDefinitionOutcome = Readonly<{
  closeness: number | null;
  companyHeadcount: number | null;
  companyStage: SourcingChecklistFundingStage | null;
  /** The ISO day of the funding round a "raised within" definition was decided on. */
  companyRoundOn: string | null;
  definitionId: string;
  growthMeasured: Measured | null;
  growthPctPerYear: number | null;
  /** The stint's whole-company months, set only when the rule has `minMonths`. */
  months: number | null;
  /** The provenance of whichever of `companyStage` and `companyHeadcount` is
   * written. A figure with a different provenance is left null. */
  stageMeasured: Measured | null;
}>;

type Trilean = 0 | 1 | null;

function andTrilean(values: readonly Trilean[]): Trilean {
  if (values.some((value) => value === 0)) return 0;
  if (values.some((value) => value === null)) return null;
  return 1;
}

/** An old v1 definition can still carry `notAcquired` and `notPublic`. A
 * Crust record names an acquisition or an IPO when there is one, so a null
 * means none; an Exa record names neither, so the same null is not known and
 * the stint stays unverified. */
function categoricalOutcome(
  predicate: SourcingChecklistCompanyClassPredicate,
  facts: CompanyFactsView,
): Trilean {
  const absenceIsNone = facts.provider !== "exa";
  const notAcquired: Trilean = !predicate.notAcquired
    ? 1
    : facts.acquisitionStatus !== null
      ? 0
      : absenceIsNone
        ? 1
        : null;
  const notPublic: Trilean = !predicate.notPublic
    ? 1
    : facts.ipoOn !== null
      ? 0
      : absenceIsNone
        ? 1
        : null;
  const foundedAfter: Trilean =
    predicate.foundedAfter === null
      ? 1
      : facts.yearFounded === null
        ? null
        : facts.yearFounded > predicate.foundedAfter
          ? 1
          : 0;
  const minRaised: Trilean =
    predicate.minTotalRaisedUsd <= 0
      ? 1
      : facts.totalInvestmentUsd === null
        ? null
        : facts.totalInvestmentUsd >= predicate.minTotalRaisedUsd
          ? 1
          : 0;
  return andTrilean([notAcquired, notPublic, foundedAfter, minRaised]);
}

function numericClosenessAtLeast(
  value: number,
  min: number,
  tolerance: number,
): number {
  if (value >= min) return 1;
  const distance = min - value;
  return tolerance <= 0 ? 0 : Math.max(0, 1 - distance / tolerance);
}

const unresolvedOutcome = (definitionId: string): EmployerDefinitionOutcome =>
  Object.freeze({
    closeness: null,
    companyHeadcount: null,
    companyRoundOn: null,
    companyStage: null,
    definitionId,
    growthMeasured: null,
    growthPctPerYear: null,
    months: null,
    stageMeasured: null,
  });

type StageOperand = Readonly<{
  measured: Measured | null;
  /** True when the round history could still settle a stint this operand
   * could not read while the person was there. */
  pendingWhileThere: boolean;
  required: boolean;
  stage: SourcingChecklistFundingStage | null;
  trilean: Trilean;
}>;

const notRequiredStage: StageOperand = Object.freeze({
  measured: null,
  pendingWhileThere: false,
  required: false,
  stage: null,
  trilean: 1,
});

function stageOperand(
  predicate: SourcingChecklistCompanyClassPredicate,
  facts: CompanyFactsView,
  stint: StintWindow,
  asOf: PartialCalendarDate,
): StageOperand {
  const wanted = predicate.fundingStages;
  if (wanted === null) return notRequiredStage;
  const events = stageEvents(facts);
  const reading = stageReadingFromEvents(events, stint, asOf);
  const whileThere = predicate.measured === "while_there";

  const decided = (
    stage: SourcingChecklistFundingStage,
    trilean: Trilean,
    measured: Measured,
  ): StageOperand =>
    Object.freeze({
      measured,
      pendingWhileThere:
        whileThere &&
        measured !== "while_there" &&
        reading !== null &&
        (stint.earliestStart !== null || reading.atEnd === null),
      required: true,
      stage,
      trilean,
    });

  if (whileThere && reading !== null) {
    const heldWanted = reading.held.filter((stage) => wanted.includes(stage));
    if (heldWanted.length > 0) {
      return decided(heldWanted[heldWanted.length - 1]!, 1, "while_there");
    }
    if (reading.complete && reading.atEnd !== null) {
      return decided(reading.atEnd, 0, "while_there");
    }
  }
  const today = stageTodayFromEvents(events, facts, asOf);
  if (
    today !== null &&
    (!whileThere || reading === null || events.length === 0)
  ) {
    return decided(today, wanted.includes(today) ? 1 : 0, "today");
  }
  return Object.freeze({
    measured: null,
    pendingWhileThere:
      whileThere &&
      reading !== null &&
      (stint.earliestStart !== null || reading.atEnd === null),
    required: true,
    stage: null,
    trilean: null,
  });
}

type RoundOperand = Readonly<{
  /** 1 pass, [0.5, 1) near, 0 fail, null not known. */
  closeness: number | null;
  /** True when the round history could still settle a not-known operand. */
  pendingHistory: boolean;
  required: boolean;
  /** The round the operand was decided on; null when not known. */
  round: Readonly<{
    on: string;
    stage: SourcingChecklistFundingStage | null;
  }> | null;
}>;

const notRequiredRound: RoundOperand = Object.freeze({
  closeness: 1,
  pendingHistory: false,
  required: false,
  round: null,
});

/**
 * "Raised a round within N months" (PRO-317): decided once per company, from
 * calendar time before the as-of date, whatever the stint's dates and the
 * definition's `measured` say. Passes on a wanted round in the window, is a
 * Near-miss for one in the three months before it, and fails only on what the
 * snapshot's own last round or the IPO date proves; anything the cached
 * rounds cannot settle is not known and, when the round history could, is
 * flagged `pendingHistory`.
 */
function roundOperand(
  predicate: SourcingChecklistCompanyClassPredicate,
  facts: CompanyFactsView,
  asOf: PartialCalendarDate,
): RoundOperand {
  const months = predicate.raisedWithinMonths;
  if (months === null) return notRequiredRound;
  const unknown = (pendingHistory: boolean): RoundOperand =>
    Object.freeze({
      closeness: null,
      pendingHistory,
      required: true,
      round: null,
    });
  const decided = (closeness: number, event: RoundEvent): RoundOperand =>
    Object.freeze({
      closeness,
      pendingHistory: false,
      required: true,
      round: Object.freeze({ on: event.on, stage: event.stage }),
    });

  const asOfBounds = partialDateDayBounds(asOf);
  if (asOfBounds === null) return unknown(false);
  const windowStart = calendarDayMonthsBefore(asOfBounds.latest, months);
  const windowStartDay = daysSinceEpoch(windowStart);
  const graceStartDay = daysSinceEpoch(
    calendarDayMonthsBefore(windowStart, raisedWithinGraceMonths),
  );

  const wantedStages = predicate.fundingStages;
  const isWanted = (event: RoundEvent): boolean =>
    wantedStages === null
      ? event.equity
      : event.stage !== null && wantedStages.includes(event.stage);

  const events = roundEvents(facts);

  // The newest wanted round at or after the grace band.
  const recentWanted = events.filter(
    (event) => event.day >= graceStartDay && isWanted(event),
  );
  const wanted = recentWanted[recentWanted.length - 1];
  if (wanted !== undefined) {
    return wanted.day >= windowStartDay
      ? decided(1, wanted)
      : decided(
          1 -
            (0.5 * (windowStartDay - wanted.day)) /
              (windowStartDay - graceStartDay),
          wanted,
        );
  }

  const lastRoundDay =
    facts.lastFundraiseOn === null
      ? null
      : isoDateToDays(facts.lastFundraiseOn);
  const historyComplete = facts.historyStatus === "complete";
  const cachedDays = facts.fundingRounds
    .map((round) => isoDateToDays(round.announcedOn))
    .filter((day): day is number => day !== null);
  const newestCachedDay =
    cachedDays.length === 0 ? null : Math.max(...cachedDays);
  // A last round with a type and no date gets its date from the cache when
  // the newest cached round has that type.
  const matchedByType =
    lastRoundDay === null &&
    facts.lastRoundType !== null &&
    historyComplete &&
    newestCachedDay !== null &&
    facts.fundingRounds.some(
      (round) =>
        round.roundType === facts.lastRoundType &&
        isoDateToDays(round.announcedOn) === newestCachedDay,
    );
  /** The snapshot's own last round is on the list, so the newest event is
   * the company's newest round. Every "too old" or "below" fail rests on it. */
  const lastRoundKnown = lastRoundDay !== null || matchedByType;
  /** The cache reaches the snapshot's last round, so every recent round is
   * on the list. */
  const historyCovers =
    historyComplete &&
    (matchedByType ||
      (lastRoundDay !== null &&
        newestCachedDay !== null &&
        newestCachedDay >= lastRoundDay));
  const ipoDay = facts.ipoOn === null ? null : isoDateToDays(facts.ipoOn);

  const newest = events[events.length - 1];
  if (newest !== undefined) {
    // The newest round is too old.
    if (lastRoundKnown && newest.day < graceStartDay) return decided(0, newest);
    if (wantedStages !== null) {
      // The newest round is a known stage below every wanted stage.
      const lowestWantedRank = Math.min(
        ...wantedStages.map((stage) => stageRank(stage)),
      );
      if (
        lastRoundKnown &&
        newest.rank !== null &&
        newest.rank < lowestWantedRank
      ) {
        return decided(0, newest);
      }
      // The company went public before the grace band: no ladder stage can
      // follow an IPO, and the IPO itself is too old.
      if (ipoDay !== null && ipoDay < graceStartDay) return decided(0, newest);
    }
    // The full recent record holds no wanted round and no untyped round that
    // could be one. The rounds do not prove "no IPO".
    const untypedRecent =
      wantedStages !== null &&
      events.some(
        (event) =>
          event.day >= graceStartDay && event.equity && event.rank === null,
      );
    const ipoUnreadable =
      wantedStages !== null && wantedStages.includes("ipo") && ipoDay === null;
    if (historyCovers && !untypedRecent && !ipoUnreadable) {
      return decided(0, newest);
    }
  }

  // Not known. History is worth fetching only when the snapshot records a
  // last round, and never for an IPO-only milestone, which is read from the
  // IPO date.
  const ipoOnly =
    wantedStages !== null && wantedStages.every((stage) => stage === "ipo");
  return unknown(
    !historyComplete &&
      !ipoOnly &&
      (facts.lastRoundType !== null || lastRoundDay !== null),
  );
}

type HeadcountOperand = Readonly<{
  headcount: number | null;
  measured: Measured | null;
  pendingWhileThere: boolean;
  required: boolean;
  trilean: Trilean;
}>;

function headcountOperand(
  predicate: SourcingChecklistCompanyClassPredicate,
  facts: CompanyFactsView,
  stint: StintWindow,
  asOf: PartialCalendarDate,
): HeadcountOperand {
  const { maxHeadcount, minHeadcount } = predicate;
  if (minHeadcount === null && maxHeadcount === null) {
    return {
      headcount: null,
      measured: null,
      pendingWhileThere: false,
      required: false,
      trilean: 1,
    };
  }
  const inRange = (value: number): Trilean =>
    (minHeadcount === null || value >= minHeadcount) &&
    (maxHeadcount === null || value <= maxHeadcount)
      ? 1
      : 0;
  const whileThere = predicate.measured === "while_there";
  const measuredHeadcount = whileThere
    ? headcountWhileThere(facts.history, stint, asOf)
    : null;
  const anchorsKnown =
    stint.earliestStart !== null &&
    (stint.isCurrent || stint.latestEnd !== null);
  if (measuredHeadcount !== null) {
    return {
      headcount: measuredHeadcount,
      measured: "while_there",
      pendingWhileThere: false,
      required: true,
      trilean: inRange(measuredHeadcount),
    };
  }
  const pendingWhileThere = whileThere && anchorsKnown;
  if (facts.headcountTotal !== null) {
    return {
      headcount: facts.headcountTotal,
      measured: "today",
      pendingWhileThere,
      required: true,
      trilean: inRange(facts.headcountTotal),
    };
  }
  return {
    headcount: null,
    measured: null,
    pendingWhileThere,
    required: true,
    trilean: null,
  };
}

type GrowthOperand = Readonly<{
  closeness: number | null;
  growth: number | null;
  measured: Measured | null;
  pendingWhileThere: boolean;
}>;

function growthOperand(
  predicate: SourcingChecklistCompanyClassPredicate,
  facts: CompanyFactsView,
  stint: Pick<
    SourcingEmployerStint,
    "earliestStart" | "isCurrent" | "knownSpanMonths" | "latestEnd"
  >,
  allowanceMin: number | null,
  asOf: PartialCalendarDate,
): GrowthOperand {
  const floor = predicate.minHeadcountGrowthPctPerYear;
  // R5: a floor of 0 places no growth condition.
  if (floor === 0) {
    return {
      closeness: 1,
      growth: null,
      measured: null,
      pendingWhileThere: false,
    };
  }
  let growth: number | null = null;
  let measured: Measured | null = null;
  const whileThere = predicate.measured === "while_there";
  if (whileThere) {
    growth = growthWhileThere(facts.history, stint, asOf);
    measured = growth === null ? null : "while_there";
  }
  const pendingWhileThere =
    whileThere &&
    measured !== "while_there" &&
    stint.earliestStart !== null &&
    stint.knownSpanMonths !== null &&
    stint.knownSpanMonths >= growthMinimumStintMonths;
  if (growth === null) {
    growth = growthToday(facts);
    measured = growth === null ? null : "today";
  }
  return {
    closeness:
      growth === null
        ? null
        : numericClosenessAtLeast(growth, floor, allowanceMin ?? 0),
    growth,
    measured,
    pendingWhileThere,
  };
}

function durationCloseness(
  minMonths: number | null,
  stint: Pick<SourcingEmployerStint, "knownSpanMonths">,
): Readonly<{ closeness: number | null; months: number | null }> {
  if (minMonths === null) return { closeness: 1, months: null };
  if (stint.knownSpanMonths === null) return { closeness: null, months: null };
  return {
    closeness: numericClosenessAtLeast(
      stint.knownSpanMonths,
      minMonths,
      minimumStintToleranceMonths,
    ),
    months: stint.knownSpanMonths,
  };
}

/** The stage and size figures that may be written together (plan §4.10): a
 * figure is written only under its own provenance, so the single
 * `stageMeasured` label is never wrong. */
function stageAndSizeEvidence(
  stage: StageOperand,
  headcount: HeadcountOperand,
): Pick<
  EmployerDefinitionOutcome,
  "companyHeadcount" | "companyStage" | "stageMeasured"
> {
  const stageMeasured = stage.required ? stage.measured : null;
  const headcountMeasured = headcount.required ? headcount.measured : null;
  let kept: Measured | null;
  if (stageMeasured === null || headcountMeasured === null) {
    kept = stageMeasured ?? headcountMeasured;
  } else if (stageMeasured === headcountMeasured) {
    kept = stageMeasured;
  } else if ((stage.trilean === 0) !== (headcount.trilean === 0)) {
    kept = stage.trilean === 0 ? stageMeasured : headcountMeasured;
  } else {
    kept = "while_there";
  }
  return {
    companyHeadcount:
      headcountMeasured !== null && headcountMeasured === kept
        ? headcount.headcount
        : null,
    companyStage:
      stageMeasured !== null && stageMeasured === kept ? stage.stage : null,
    stageMeasured: kept,
  };
}

/** A milestone definition writes either its round or the headcount figure,
 * never both: one `stageMeasured` label cannot describe a round. The round
 * gives way when another operand alone failed the stint, so a round with a
 * failing status is always the round that failed it. */
function stageSizeAndRoundEvidence(
  stage: StageOperand,
  headcount: HeadcountOperand,
  round: RoundOperand,
  closeness: number | null,
): Pick<
  EmployerDefinitionOutcome,
  "companyHeadcount" | "companyRoundOn" | "companyStage" | "stageMeasured"
> {
  if (!round.required) {
    return { ...stageAndSizeEvidence(stage, headcount), companyRoundOn: null };
  }
  const anotherOperandFailed =
    round.closeness !== 0 && closeness !== null && closeness < 0.5;
  if (round.round === null || anotherOperandFailed) {
    return {
      ...stageAndSizeEvidence(notRequiredStage, headcount),
      companyRoundOn: null,
    };
  }
  return {
    companyHeadcount: null,
    companyRoundOn: round.round.on,
    companyStage: round.round.stage,
    stageMeasured: null,
  };
}

/**
 * A v2 definition is the v1 predicate without the conditions an Exa company
 * record cannot answer, so it reads as a v1 definition that places none of
 * them: not required to be unacquired or private, no growth floor, measured
 * today. The evaluator and the cache planner then have one shape to read.
 */
export function toChecklistDefinition(
  definition: SourcingChecklistDefinition | SourcingChecklistDefinitionV2,
): SourcingChecklistDefinition {
  const predicate = definition.predicate;
  if ("measured" in predicate) return definition as SourcingChecklistDefinition;
  return Object.freeze({
    id: definition.id,
    kind: definition.kind,
    name: definition.name,
    predicate: Object.freeze({
      ...predicate,
      measured: "today" as const,
      minHeadcountGrowthPctPerYear: 0,
      notAcquired: false,
      notPublic: false,
    }),
  });
}

type EmployerDefinitionAssessment = Readonly<{
  needsHistory: boolean;
  outcome: EmployerDefinitionOutcome;
}>;

function assessEmployerDefinitionStint(
  definition: SourcingChecklistDefinition,
  facts: CompanyFactsView | undefined,
  stint: Pick<
    SourcingEmployerStint,
    "earliestStart" | "isCurrent" | "knownSpanMonths" | "latestEnd"
  >,
  allowanceMin: number | null,
  asOf: PartialCalendarDate,
  minMonths: number | null,
): EmployerDefinitionAssessment {
  if (facts === undefined || facts.snapshotObservedAt === null) {
    return {
      needsHistory: false,
      outcome: unresolvedOutcome(definition.id),
    };
  }
  const predicate = definition.predicate;
  const categorical = categoricalOutcome(predicate, facts);
  if (categorical === 0) {
    return {
      needsHistory: false,
      outcome: Object.freeze({
        ...unresolvedOutcome(definition.id),
        closeness: 0,
      }),
    };
  }
  if (categorical === null) {
    return {
      needsHistory: false,
      outcome: unresolvedOutcome(definition.id),
    };
  }

  const stage =
    predicate.raisedWithinMonths === null
      ? stageOperand(predicate, facts, stint, asOf)
      : notRequiredStage;
  const round = roundOperand(predicate, facts, asOf);
  const headcount = headcountOperand(predicate, facts, stint, asOf);
  const duration = durationCloseness(minMonths, stint);
  const growth = growthOperand(predicate, facts, stint, allowanceMin, asOf);

  const closenesses = [
    stage.trilean,
    headcount.trilean,
    duration.closeness,
    growth.closeness,
    round.closeness,
  ];
  const closeness = closenesses.some((value) => value === 0)
    ? 0
    : closenesses.some((value) => value === null)
      ? null
      : Math.min(duration.closeness!, growth.closeness!, round.closeness!);

  const whileThere = predicate.measured === "while_there";
  const needsHistory =
    facts.historyStatus !== "complete" &&
    duration.closeness !== null &&
    duration.closeness >= 0.5 &&
    // A decided milestone fail is final: history cannot rescue the stint.
    round.closeness !== 0 &&
    !(stage.trilean === 0 && stage.measured === "while_there") &&
    !(headcount.trilean === 0 && headcount.measured === "while_there") &&
    ((whileThere &&
      (stage.pendingWhileThere ||
        headcount.pendingWhileThere ||
        growth.pendingWhileThere)) ||
      // A today-measured headcount fail is final too.
      (round.pendingHistory && !(!whileThere && headcount.trilean === 0)));

  return {
    needsHistory,
    outcome: Object.freeze({
      closeness,
      definitionId: definition.id,
      growthMeasured: growth.measured,
      growthPctPerYear: growth.growth,
      months: duration.months,
      ...stageSizeAndRoundEvidence(stage, headcount, round, closeness),
    }),
  };
}

/**
 * One stint against one company-class definition: categorical parts are
 * 0/1/unverified and a definite 0 (or unresolved) short-circuits before the
 * stint-level operands are ever read. Stage, size, minimum stint length and
 * growth are then read per stint, each by the definition's own `measured`
 * choice (plan §4.3 to §4.6): stage and size while the person worked there
 * when the cached rounds, headcount history or the snapshot's dated last
 * round allow it; growth falls back to today's snapshot figure exactly like
 * S3-3's run-wide fallback. A definition that sets `raisedWithinMonths`
 * replaces the stage reading with a round dated inside the window before the
 * as-of date, read from the same rounds whatever `measured` says.
 */
export function employerDefinitionCloseness(
  definition: SourcingChecklistDefinition,
  facts: CompanyFactsView | undefined,
  stint: Pick<
    SourcingEmployerStint,
    "earliestStart" | "isCurrent" | "knownSpanMonths" | "latestEnd"
  >,
  allowanceMin: number | null,
  asOf: PartialCalendarDate,
  minMonths: number | null,
): EmployerDefinitionOutcome {
  return assessEmployerDefinitionStint(
    definition,
    facts,
    stint,
    allowanceMin,
    asOf,
    minMonths,
  ).outcome;
}

/** The evidence keys an outcome fills, for the evaluator to spread into a
 * requirement's evidence detail. */
export function employerDefinitionEvidence(
  outcome: EmployerDefinitionOutcome,
): Pick<
  SourcingChecklistEvidenceDetail,
  | "companyHeadcount"
  | "companyRoundOn"
  | "companyStage"
  | "definitionId"
  | "growthMeasured"
  | "growthPctPerYear"
  | "months"
  | "stageMeasured"
> {
  return {
    companyHeadcount: outcome.companyHeadcount,
    companyRoundOn: outcome.companyRoundOn,
    companyStage: outcome.companyStage,
    definitionId: outcome.definitionId,
    growthMeasured: outcome.growthMeasured,
    growthPctPerYear: outcome.growthPctPerYear,
    months: outcome.months,
    stageMeasured: outcome.stageMeasured,
  };
}

// ---------------------------------------------------------------------------
// Phase-2 planning: which companies still need the paid history call
// ---------------------------------------------------------------------------

/**
 * Prioritised distinct company ids whose weekly history and dated rounds are
 * worth fetching before this run's `employer_definition` requirements are
 * evaluated: a stint needs it only when it has a `companyId`, its snapshot's
 * categorical parts already pass, the history is not already cached, the
 * stint is not too short for `minMonths`, no stage or size operand has
 * already failed while the person was there, and the requirement that reads
 * it names a `while_there`-measured definition with some stage, size or
 * growth operand the snapshot alone could not measure for that stint (a
 * `today`-measured definition never needs history unless it sets
 * `raisedWithinMonths` and the snapshot records a last round, by type or
 * date, that cannot settle it). The most recent stint by
 * `earliestStart` sorts first; a stint without a start date sorts last. This
 * is a bounded planning pass, not a full replay of `evaluateSourcingChecklist`'s
 * own and/or/not combinators: it does not try to prove a sibling branch
 * already decided the requirement, so it can plan a history fetch a full
 * evaluation turns out not to need -- never the reverse. Extra cached history
 * is a sunk (and permanently reusable) cost, never a correctness issue.
 */
export function planCompanyHistoryNeeds(
  spec: SourcingChecklistSpec,
  rows: readonly SourcingCompanyFactsInputRow[],
  facts: ReadonlyMap<string, CompanyFactsView>,
  asOf: PartialCalendarDate,
): readonly string[] {
  const historyDefinitionIds = new Set(
    spec.definitions
      .filter(
        (definition) =>
          definition.predicate.measured === "while_there" ||
          definition.predicate.raisedWithinMonths !== null,
      )
      .map((definition) => definition.id),
  );
  if (historyDefinitionIds.size === 0) return [];

  const definitionsById = new Map(
    spec.definitions.map((definition) => [definition.id, definition] as const),
  );

  const relevantPredicates: Array<
    Readonly<{
      definition: SourcingChecklistDefinition;
      minMonths: number | null;
      quantifier: "any" | "current" | "past";
    }>
  > = [];
  for (const requirement of spec.requirements) {
    forEachSourcingChecklistPredicate(requirement.rule, (predicate) => {
      if (predicate.kind !== "employer_definition") return;
      if (!historyDefinitionIds.has(predicate.definitionId)) return;
      const definition = definitionsById.get(predicate.definitionId);
      if (definition === undefined) return;
      relevantPredicates.push({
        definition,
        minMonths: predicate.minMonths,
        quantifier: predicate.quantifier,
      });
    });
  }
  if (relevantPredicates.length === 0) return [];

  const bestEarliestStartByCompany = new Map<
    string,
    PartialCalendarDate | null
  >();

  for (const row of rows) {
    const profile = readProfile(row.profileJson);
    const stints = buildEmployerStints(profile, asOf);
    for (const { definition, minMonths, quantifier } of relevantPredicates) {
      const scope = employerStintsForQuantifier(stints, quantifier);
      for (const stint of scope) {
        if (stint.providerCompanyId === null) continue;
        const snapshot = facts.get(stint.providerCompanyId);
        if (snapshot === undefined || snapshot.snapshotObservedAt === null)
          continue;
        if (
          !assessEmployerDefinitionStint(
            definition,
            snapshot,
            stint,
            null,
            asOf,
            minMonths,
          ).needsHistory
        ) {
          continue;
        }

        const existing = bestEarliestStartByCompany.get(
          stint.providerCompanyId,
        );
        if (existing === undefined) {
          bestEarliestStartByCompany.set(
            stint.providerCompanyId,
            stint.earliestStart,
          );
        } else if (
          stint.earliestStart !== null &&
          (existing === null ||
            earlierDate(existing, stint.earliestStart) === existing)
        ) {
          bestEarliestStartByCompany.set(
            stint.providerCompanyId,
            stint.earliestStart,
          );
        }
      }
    }
  }

  return Object.freeze(
    [...bestEarliestStartByCompany.entries()]
      .sort(([, left], [, right]) => {
        if (left === null) return right === null ? 0 : 1;
        if (right === null) return -1;
        return earlierDate(left, right) === left ? 1 : -1;
      })
      .map(([companyId]) => companyId),
  );
}

// ---------------------------------------------------------------------------
// `ensureCompanyFacts`: the one use case that actually reserves, fetches and
// records company facts. Everything above this line is pure; this function
// is not -- it calls `store` and `provider` -- but every side effect is
// behind an injected port so it stays unit-testable with fakes.
// ---------------------------------------------------------------------------

export type CompanySnapshotWrite = Readonly<{
  logoUrl?: string | null;
  acquisitionStatus: string | null;
  /** Exa only; a Crust snapshot sends none. */
  description?: string | null;
  /** False for an Exa lookup that found no entity. For a company whose facts
   * are still fresh the store then records only that the description was
   * looked up, and leaves the facts a code rule reads as they were. Absent
   * means true. */
  matched?: boolean;
  growthPctTwelveMonthToday: number | null;
  headcountTotal: number | null;
  ipoOn: string | null;
  lastFundraiseOn: string | null;
  lastRoundType: string | null;
  name: string | null;
  provider: CompanyFactsProviderName;
  providerCompanyId: string;
  totalInvestmentUsd: number | null;
  yearFounded: number | null;
}>;

/** Crust only: Exa returns no headcount history or dated rounds. */
export type CompanyHistoryWrite = Readonly<{
  history: readonly CompanyHeadcountPoint[];
  providerCompanyId: string;
  rounds: readonly CompanyFundingRound[];
}>;

export type CompanyFactsReserveOutcome =
  "fresh" | "pending_elsewhere" | "reserve";

export type CompanyFactsAdmitEndpoint = "company_enrich" | "company_search";

export type CompanyFactsAdmitOutcome =
  | Readonly<{ outcome: "admitted" }>
  | Readonly<{ outcome: "credits_exhausted" }>
  | Readonly<{ outcome: "not_entitled" }>
  | Readonly<{ nextEligibleAt: string; outcome: "waiting" }>;

/** The worker-only door surface `packages/database/src/company-facts-repository.ts`
 * implements over `app.company_facts`/`app.company_headcount_history`. */
export type CompanyFactsStorePort = Readonly<{
  admit: (
    endpoint: CompanyFactsAdmitEndpoint,
  ) => Promise<CompanyFactsAdmitOutcome>;
  loadCompanyFacts: (
    provider: CompanyFactsProviderName,
    companyIds: readonly string[],
  ) => Promise<ReadonlyMap<string, CompanyFactsView>>;
  recordHistory: (
    params: Readonly<{
      claimToken: string;
      companyId: string;
      jobId: string;
      status: "complete" | "unavailable";
      write: CompanyHistoryWrite | null;
    }>,
  ) => Promise<void>;
  recordSnapshots: (
    params: Readonly<{
      claimToken: string;
      jobId: string;
      snapshots: readonly CompanySnapshotWrite[];
    }>,
  ) => Promise<void>;
  reserveHistory: (
    params: Readonly<{
      claimToken: string;
      companyIds: readonly string[];
      jobId: string;
      runId: string;
    }>,
  ) => Promise<ReadonlyMap<string, CompanyFactsReserveOutcome>>;
  reserveSnapshots: (
    params: Readonly<{
      claimToken: string;
      companyIds: readonly string[];
      jobId: string;
      /** `description` reserves a company for a description lookup, fresh by
       * the date one last answered rather than by its snapshot; omitted means
       * `snapshot`. */
      kind?: "description" | "snapshot";
      provider: CompanyFactsProviderName;
    }>,
  ) => Promise<ReadonlyMap<string, CompanyFactsReserveOutcome>>;
}>;

/** The Crust adapter surface (`apps/workflows/src/lib/sourcing-company-facts.ts`):
 * one `/company/search` by-id call and one `/company/enrich` call, each
 * already batched to the provider's own accepted size by the caller below. */
export type CompanyFactsProviderPort = Readonly<{
  enrich: (companyIds: readonly string[]) => Promise<
    Readonly<{
      creditsUsedMilli: number | null;
      results: readonly CompanyHistoryWrite[];
    }>
  >;
  /** True once the provider will answer no further lookup this call (a
   * refused one); the batches left are then skipped without an admission. */
  halted?: () => boolean;
  /** Which provider's ids this port resolves; Crust when omitted. */
  name?: CompanyFactsProviderName;
  searchByIds: (companyIds: readonly string[]) => Promise<
    Readonly<{
      creditsUsedMilli: number | null;
      /** An Exa lookup is billed in micro-dollars, which Crust never
       * reports. */
      costMicroUsd?: number | null;
      results: readonly CompanySnapshotWrite[];
    }>
  >;
}>;

export type CompanyFactsClockPort = Readonly<{
  now: () => Date;
  sleep: (milliseconds: number) => Promise<void>;
}>;

export type EnsureCompanyFactsOptions = Readonly<{
  /**
   * S7 (PRO-306): the most this call may spend, in milli-credits (Crust) or
   * micro-dollars (Exa). Each
   * provider batch is admitted only at its worst-case price
   * (`snapshotWorstCaseMilliPerCompany` / `historyWorstCaseMilliPerCompany`,
   * or `snapshotPricePerCompany` for Exa),
   * trimmed to what is still affordable, and the phase stops when not even
   * one company fits -- the unfetched companies stay unverified, which the
   * evaluator bands honestly as Near-miss or Hidden. Omitted means
   * unbounded, the pre-S7 behaviour.
   */
  budgetMilli?: number;
  claimToken: string;
  clock: CompanyFactsClockPort;
  companyIds: readonly string[];
  deadline: Date;
  historyBatchSize?: number;
  historyPageCap?: number;
  /**
   * Milli-credits of `budgetMilli` that history may never spend, because the
   * run still needs them to buy its remaining people-search pages. Snapshots
   * (30 milli each) may use the whole budget; history (2,000 milli each) sees
   * only `budgetMilli - snapshot spend - historyReserveMilli`, so one page's
   * history can no longer consume the entire run cap. Ignored when
   * `budgetMilli` is omitted.
   */
  historyReserveMilli?: number;
  jobId: string;
  /** Pure planning over the phase-1 facts, e.g. `planCompanyHistoryNeeds`
   * bound to the run's spec and rows -- injected so this use case never
   * imports `@provena/contracts` types for the spec shape itself. */
  planHistory: (
    facts: ReadonlyMap<string, CompanyFactsView>,
  ) => readonly string[];
  provider: CompanyFactsProviderPort;
  runId: string;
  snapshotBatchSize?: number;
  /** How many snapshot batches may be in flight at once, each still admitted
   * through the shared gate one at a time. One when omitted: the serial loop
   * Crust, the chat estimate and the LinkedIn import keep. */
  snapshotConcurrency?: number;
  /** Ids reserved per `reserve_company_fact_fetches` call, which accepts 25.
   * `snapshotBatchSize` when omitted, so a caller that fetches one id per
   * request can still reserve a page's employers in a few calls. */
  reserveBatchSize?: number;
  /** What one snapshot lookup may cost, in the unit of `budgetMilli`. Crust's
   * 30 milli-credits when omitted; Exa passes its 7,000 micro-dollars. */
  snapshotPricePerCompany?: number;
  /** `description` reserves each company for a description lookup (fresh by the
   * date one last answered); omitted means a snapshot. */
  reserveKind?: "description" | "snapshot";
  store: CompanyFactsStorePort;
}>;

export type EnsureCompanyFactsResult = Readonly<{
  /** True when the budget trimmed or skipped at least one company that
   * would otherwise have been fetched. */
  budgetExhausted: boolean;
  companyCreditsUsedMilli: number;
  /** What an Exa lookup cost: the provider's reported micro-dollars, or the
   * per-company price for a lookup that reported none. Zero for Crust. */
  companyCostMicroUsd: number;
  facts: ReadonlyMap<string, CompanyFactsView>;
  historyCalls: number;
  snapshotCalls: number;
  timedOut: boolean;
}>;

/** Worst-case milli-credits one company can cost: a by-id snapshot is 0.03
 * credits (plan §12), a headcount and funding history 2 credits. */
export const snapshotWorstCaseMilliPerCompany = 30;
export const historyWorstCaseMilliPerCompany = 2_000;

/** What one people-search result is assumed to cost when the provider never
 * reported it: 0.03 credits, the price `claim_sourcing_run_page` puts on an
 * unreported page. */
export const peopleSearchMilliPerResult = 30 as const;

/** Mirrors `claim_sourcing_run_page`'s own SQL page cap: a paged run claims at
 * most forty pages. */
export const sourcingScanPageCap = 40 as const;

/**
 * What a page's company facts must leave in the run's credit cap so every
 * further page the run could still claim can buy its own people search: the
 * per-page search price (`pageSize` results at 30 milli-credits each, the
 * same conservative price the claim's `credit_cap` stop puts on a page) times
 * the pages still claimable after this one. Only history is held to it;
 * snapshots may use whatever the page's budget has left.
 */
export function companyHistoryReserveMilli(
  page: Readonly<{ pageOrdinal: number; pageSize: number }>,
  pageCap: number = sourcingScanPageCap,
): number {
  const furtherPages = Math.max(0, pageCap - page.pageOrdinal);
  return furtherPages * page.pageSize * peopleSearchMilliPerResult;
}

const defaultSnapshotBatchSize = 15;
const defaultHistoryBatchSize = 10;
const defaultHistoryPageCap = 25;
const maximumAdmitWaitMilliseconds = 8_000;

function chunk<T>(
  items: readonly T[],
  size: number,
): readonly (readonly T[])[] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * Reserve-then-fetch one phase (snapshot or history) in provider-sized
 * batches, admitting each batch through the shared rate gate and stopping
 * the whole phase (never throwing) the moment the deadline, a credit
 * exhaustion or an entitlement refusal is hit -- the caller reads whatever
 * `store.loadCompanyFacts` returns afterward, so a partially completed phase never loses
 * work already recorded.
 *
 * Up to `concurrency` batches are in flight at once (one, the serial loop,
 * when omitted). Within this call admission is one at a time: a single
 * worker polls the gate while the others wait their turn, so one page pass
 * does not have every worker polling it, while the dispatches that follow an
 * admission overlap. Two passes (two scan pages) can still admit at once; the
 * gate's own SQL keeps the global rate. A batch's worst-case charge is held
 * against the budget from before its admission until its reported spend
 * replaces it, so racing workers can never spend past the cap. A stop (a
 * refusal, the deadline, a halted provider, a failed dispatch) pulls no
 * further batch and sends nothing more after an admission already granted;
 * batches already dispatched finish and are recorded.
 */
async function runAdmittedBatches(
  batches: readonly (readonly string[])[],
  endpoint: CompanyFactsAdmitEndpoint,
  store: CompanyFactsStorePort,
  clock: CompanyFactsClockPort,
  deadline: Date,
  dispatch: (batch: readonly string[]) => Promise<number | null>,
  budget?: Readonly<{ perCompanyMilli: number; remainingMilli: number }>,
  halted?: () => boolean,
  concurrency = 1,
): Promise<
  Readonly<{
    budgetExhausted: boolean;
    /** What the budget was charged: the provider's reported spend, or the
     * worst case for a batch whose spend it never reported. */
    chargedMilli: number;
    calls: number;
    creditsUsedMilli: number;
    timedOut: boolean;
  }>
> {
  let calls = 0;
  let creditsUsedMilli = 0;
  // Settled spend plus the worst case held for batches not yet settled.
  let chargedMilli = 0;
  let budgetExhausted = false;
  let timedOut = false;
  let stopped = false;
  let cursor = 0;
  let holders = 0;
  const failures: unknown[] = [];
  const changeWaiters: (() => void)[] = [];
  const announceChange = () => {
    for (const wake of changeWaiters.splice(0)) wake();
  };

  let gateTail: Promise<unknown> = Promise.resolve();
  const atTheGate = <T>(task: () => Promise<T>): Promise<T> => {
    const turn = gateTail.then(task);
    gateTail = turn.catch(() => undefined);
    return turn;
  };
  const admit = async (): Promise<"admitted" | "stopped" | "timed_out"> => {
    for (;;) {
      if (stopped || halted?.() === true) return "stopped";
      if (clock.now().getTime() >= deadline.getTime()) return "timed_out";
      const admission = await store.admit(endpoint);
      if (admission.outcome === "admitted") return "admitted";
      if (
        admission.outcome === "credits_exhausted" ||
        admission.outcome === "not_entitled"
      ) {
        return "stopped";
      }
      await clock.sleep(
        Math.min(
          maximumAdmitWaitMilliseconds,
          Math.max(
            0,
            new Date(admission.nextEligibleAt).getTime() -
              clock.now().getTime(),
          ),
        ),
      );
    }
  };

  const work = async () => {
    while (!stopped && cursor < batches.length) {
      if (halted?.() === true) {
        stopped = true;
        break;
      }
      if (clock.now().getTime() >= deadline.getTime()) {
        timedOut = true;
        stopped = true;
        break;
      }
      let batch = batches[cursor]!;
      if (budget !== undefined) {
        const affordable = Math.floor(
          Math.max(0, budget.remainingMilli - chargedMilli) /
            budget.perCompanyMilli,
        );
        if (affordable <= 0) {
          if (holders > 0) {
            // A batch still in flight may settle under its worst case.
            await new Promise<void>((wake) => changeWaiters.push(wake));
            continue;
          }
          budgetExhausted = true;
          stopped = true;
          break;
        }
        if (batch.length > affordable) {
          batch = batch.slice(0, affordable);
          budgetExhausted = true;
        }
      }
      cursor += 1;
      const heldMilli =
        budget === undefined ? 0 : batch.length * budget.perCompanyMilli;
      chargedMilli += heldMilli;
      holders += 1;
      try {
        const turn = await atTheGate(admit);
        if (turn !== "admitted") {
          chargedMilli -= heldMilli;
          stopped = true;
          timedOut = timedOut || turn === "timed_out";
          break;
        }
        if (stopped) {
          // A stop (a failed dispatch included) reached us between this
          // admission and its dispatch: send nothing further.
          chargedMilli -= heldMilli;
          break;
        }
        let spentMilli: number | null;
        try {
          spentMilli = await dispatch(batch);
        } catch (error) {
          stopped = true;
          throw error;
        }
        calls += 1;
        if (spentMilli !== null) creditsUsedMilli += spentMilli;
        if (budget !== undefined) {
          chargedMilli += (spentMilli ?? heldMilli) - heldMilli;
        }
      } finally {
        holders -= 1;
        announceChange();
      }
    }
    announceChange();
  };

  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, batches.length)) },
    () =>
      work().catch((error: unknown) => {
        // Let batches already admitted finish and be recorded, then rethrow.
        stopped = true;
        failures.push(error);
        announceChange();
      }),
  );
  await Promise.all(workers);
  if (failures.length > 0) throw failures[0];
  return { budgetExhausted, calls, chargedMilli, creditsUsedMilli, timedOut };
}

/**
 * Fetch and cache whatever this run's rows still need before its
 * `employer_definition` requirements can be evaluated confidently: a cheap
 * snapshot for every distinct employer id not already fresh, then (only for
 * the ids `planHistory` names once snapshots are loaded) the expensive
 * weekly headcount history. A second call over the same company ids makes
 * zero provider calls, since `reserveSnapshots`/`reserveHistory` answer
 * `fresh`/`pending_elsewhere` for anything already cached or claimed by
 * another attempt.
 */
export async function ensureCompanyFacts(
  options: EnsureCompanyFactsOptions,
): Promise<EnsureCompanyFactsResult> {
  const {
    budgetMilli,
    claimToken,
    clock,
    companyIds,
    deadline,
    historyBatchSize = defaultHistoryBatchSize,
    historyPageCap = defaultHistoryPageCap,
    historyReserveMilli = 0,
    jobId,
    planHistory,
    provider,
    runId,
    snapshotBatchSize = defaultSnapshotBatchSize,
    snapshotConcurrency = 1,
    reserveBatchSize = snapshotBatchSize,
    snapshotPricePerCompany = snapshotWorstCaseMilliPerCompany,
    store,
  } = options;
  const providerName: CompanyFactsProviderName = provider.name ?? "crust";

  let snapshotCalls = 0;
  let historyCalls = 0;
  let companyCreditsUsedMilli = 0;
  let companyCostMicroUsd = 0;
  let budgetExhausted = false;
  let budgetChargedMilli = 0;
  let timedOut = false;

  if (companyIds.length > 0) {
    // `private.reserve_company_fact_fetches` refuses more than 25 ids in one
    // call, so a caller whose page or sample spans more distinct employers
    // than that (any real page, and S4's 100-profile estimate sample) must
    // reserve in batches of at most that size, merging each batch's outcomes
    // into one map.
    const reservations = new Map<string, CompanyFactsReserveOutcome>();
    for (const batch of chunk(companyIds, reserveBatchSize)) {
      const batchReservations = await store.reserveSnapshots({
        claimToken,
        companyIds: batch,
        jobId,
        ...(options.reserveKind === undefined
          ? {}
          : { kind: options.reserveKind }),
        provider: providerName,
      });
      for (const [id, outcome] of batchReservations) {
        reservations.set(id, outcome);
      }
    }
    const toFetch = companyIds.filter(
      (id) => reservations.get(id) === "reserve",
    );
    if (toFetch.length > 0) {
      const phase1 = await runAdmittedBatches(
        chunk(toFetch, snapshotBatchSize),
        "company_search",
        store,
        clock,
        deadline,
        async (batch) => {
          const response = await provider.searchByIds(batch);
          if (response.results.length > 0) {
            await store.recordSnapshots({
              claimToken,
              jobId,
              snapshots: response.results,
            });
          }
          return providerName === "exa"
            ? (response.costMicroUsd ?? null)
            : response.creditsUsedMilli;
        },
        // An Exa lookup's spend is read back from the budget's own charge,
        // so Exa always runs under one, however large.
        budgetMilli === undefined && providerName === "crust"
          ? undefined
          : {
              perCompanyMilli: snapshotPricePerCompany,
              remainingMilli: budgetMilli ?? Number.POSITIVE_INFINITY,
            },
        provider.halted,
        snapshotConcurrency,
      );
      snapshotCalls = phase1.calls;
      if (providerName === "exa") {
        // A lookup that reported no cost is charged the price it was
        // admitted at, as a Crust batch of unknown spend is against the cap.
        companyCostMicroUsd += phase1.chargedMilli;
      } else {
        companyCreditsUsedMilli += phase1.creditsUsedMilli;
      }
      budgetChargedMilli += phase1.chargedMilli;
      budgetExhausted = phase1.budgetExhausted;
      timedOut = phase1.timedOut;
    }
  }

  let facts = await store.loadCompanyFacts(providerName, companyIds);

  // Exa returns no headcount history or dated rounds, so there is nothing a
  // second, history phase could buy.
  if (
    providerName === "crust" &&
    !timedOut &&
    clock.now().getTime() < deadline.getTime()
  ) {
    const planned = planHistory(facts).slice(0, historyPageCap);
    // History is the expensive phase, and reserving stamps the run's own
    // 100-company history budget, so trim what is affordable *before*
    // reserving rather than reserve companies that will never be fetched.
    const historyBudgetMilli =
      budgetMilli === undefined
        ? undefined
        : Math.max(0, budgetMilli - budgetChargedMilli - historyReserveMilli);
    const historyAffordable =
      historyBudgetMilli === undefined
        ? planned.length
        : Math.floor(historyBudgetMilli / historyWorstCaseMilliPerCompany);
    const needed = planned.slice(0, historyAffordable);
    if (needed.length < planned.length) budgetExhausted = true;
    if (needed.length > 0) {
      const reservations = await store.reserveHistory({
        claimToken,
        companyIds: needed,
        jobId,
        runId,
      });
      const toFetch = needed.filter((id) => reservations.get(id) === "reserve");
      if (toFetch.length > 0) {
        const phase2 = await runAdmittedBatches(
          chunk(toFetch, historyBatchSize),
          "company_enrich",
          store,
          clock,
          deadline,
          async (batch) => {
            const response = await provider.enrich(batch);
            const byId = new Map(
              response.results.map(
                (result) => [result.providerCompanyId, result] as const,
              ),
            );
            for (const id of batch) {
              const write = byId.get(id) ?? null;
              await store.recordHistory({
                claimToken,
                companyId: id,
                jobId,
                status: write === null ? "unavailable" : "complete",
                write,
              });
            }
            return response.creditsUsedMilli;
          },
          historyBudgetMilli === undefined
            ? undefined
            : {
                perCompanyMilli: historyWorstCaseMilliPerCompany,
                remainingMilli: historyBudgetMilli,
              },
        );
        historyCalls = phase2.calls;
        companyCreditsUsedMilli += phase2.creditsUsedMilli;
        budgetExhausted = budgetExhausted || phase2.budgetExhausted;
        timedOut = timedOut || phase2.timedOut;
      }
      facts = await store.loadCompanyFacts(providerName, companyIds);
    }
  }

  return Object.freeze({
    budgetExhausted,
    companyCostMicroUsd,
    companyCreditsUsedMilli,
    facts,
    historyCalls,
    snapshotCalls,
    timedOut,
  });
}
