/**
 * F7 (PRO-257). A completed run's table is ordered by a score this module
 * computes from the approved version's *signal* ranking criteria -- never an
 * AI judgment, unlike the deleted A4/A5 evaluator this shares vocabulary
 * with (`docs/PRD.md` V1-SRC-8's weight/denominator semantics, reused here
 * for a code-only blend). Judgement criteria are counted in
 * `judgementPending` and never scored; F13 is what scores them.
 *
 * Pure and deterministic: no clock, no fetch, no database. `asOfDateUtc` is
 * injected exactly like `compileSourcingSearch`'s option of the same name,
 * so the same spec and rows always produce the same output, and a golden
 * vector pinned today reads the same tomorrow.
 *
 * `profileJson` is read defensively (`isRecord` guards throughout) because
 * it crosses a `jsonb` column: this module is called once, in-process,
 * immediately after `normalizeSourcingSearchRows` in `runSourcingRun`, but
 * its shape is exactly what `sourcing-run-normalizer.ts`'s schema v2 writes,
 * not a trusted TypeScript type. Malformed or missing evidence for a
 * criterion is read as "unknown", never thrown.
 */

import { partialDateDayBounds, partialDateMonthSpan } from "@provena/domain";
import type { PartialCalendarDate } from "@provena/domain";
import {
  sourcingSearchCriterionKey,
  type SourcingSearchCriterion,
  type SourcingSearchSignal,
  type SourcingSearchSpec,
} from "@provena/contracts";
import type {
  SourcingSignalCriterionScore,
  SourcingSignalScoreFacts,
  SourcingSignalScores,
  SourcingSignalScoreStatus,
  SourcingSignalTrajectoryLabel,
} from "@provena/contracts";

export type ScoreSourcingRunRowsOptions = Readonly<{ asOfDateUtc: string }>;

export type SourcingSignalScorerInputRow = Readonly<{
  profileJson: unknown;
  providerRank: number;
}>;

export type SourcingSignalScorerOutputRow = Readonly<{
  matchRank: number;
  matchScore: number | null;
  providerRank: number;
  signalScores: SourcingSignalScores;
}>;

// ---------------------------------------------------------------------------
// Reading profileJson defensively
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPartialCalendarDate(value: unknown): PartialCalendarDate | null {
  if (!isRecord(value)) return null;
  const precision = value.precision;
  const dateValue = value.value;
  if (
    (precision !== "day" && precision !== "month" && precision !== "year") ||
    typeof dateValue !== "string"
  ) {
    return null;
  }
  const candidate: PartialCalendarDate = { precision, value: dateValue };
  return partialDateDayBounds(candidate) === null ? null : candidate;
}

type ScorerEmploymentEntry = Readonly<{
  companyId: number | null;
  employerName: string | null;
  endDate: PartialCalendarDate | null;
  startDate: PartialCalendarDate | null;
  title: string | null;
}>;

function readEmploymentEntries(
  value: unknown,
): readonly ScorerEmploymentEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: ScorerEmploymentEntry[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    entries.push(
      Object.freeze({
        companyId:
          typeof raw.companyId === "number" &&
          Number.isSafeInteger(raw.companyId)
            ? raw.companyId
            : null,
        employerName:
          typeof raw.employerName === "string" && raw.employerName.trim() !== ""
            ? raw.employerName
            : null,
        endDate: readPartialCalendarDate(raw.endDate),
        startDate: readPartialCalendarDate(raw.startDate),
        title:
          typeof raw.title === "string" && raw.title.trim() !== ""
            ? raw.title
            : null,
      }),
    );
  }
  return Object.freeze(entries);
}

type ScorerSchoolEntry = Readonly<{ name: string }>;

function readSchools(value: unknown): readonly ScorerSchoolEntry[] {
  if (!Array.isArray(value)) return [];
  const schools: ScorerSchoolEntry[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    if (typeof raw.name === "string" && raw.name.trim() !== "") {
      schools.push(Object.freeze({ name: raw.name }));
    }
  }
  return Object.freeze(schools);
}

type ScorerProfile = Readonly<{
  currentEmployment: readonly ScorerEmploymentEntry[];
  pastEmployment: readonly ScorerEmploymentEntry[];
  schools: readonly ScorerSchoolEntry[];
}>;

function readProfile(profileJson: unknown): ScorerProfile {
  if (!isRecord(profileJson)) {
    return Object.freeze({
      currentEmployment: Object.freeze([]),
      pastEmployment: Object.freeze([]),
      schools: Object.freeze([]),
    });
  }
  return Object.freeze({
    currentEmployment: readEmploymentEntries(profileJson.currentEmployment),
    pastEmployment: readEmploymentEntries(profileJson.pastEmployment),
    schools: readSchools(profileJson.schools),
  });
}

// ---------------------------------------------------------------------------
// Employer stints: merge current + past entries into whole-company tenure
// ---------------------------------------------------------------------------

type EmployerStint = Readonly<{
  /** Null when no entry in the group carries a known start date. */
  earliestStart: PartialCalendarDate | null;
  isCurrent: boolean;
  /** Whole-company tenure in months, tightest (minimum) bound. Null when
   * `earliestStart` is null. */
  knownSpanMonths: number | null;
  promotions: number;
}>;

function normalizedEmployerKey(entry: ScorerEmploymentEntry): string | null {
  if (entry.companyId !== null) return `id:${String(entry.companyId)}`;
  if (entry.employerName !== null) {
    return `name:${entry.employerName.trim().toLowerCase()}`;
  }
  return null;
}

function earlierDate(
  left: PartialCalendarDate,
  right: PartialCalendarDate,
): PartialCalendarDate {
  const leftBounds = partialDateDayBounds(left);
  const rightBounds = partialDateDayBounds(right);
  if (leftBounds === null) return right;
  if (rightBounds === null) return left;
  const leftEarliest = leftBounds.earliest;
  const rightEarliest = rightBounds.earliest;
  if (leftEarliest.year !== rightEarliest.year) {
    return leftEarliest.year < rightEarliest.year ? left : right;
  }
  if (leftEarliest.month !== rightEarliest.month) {
    return leftEarliest.month < rightEarliest.month ? left : right;
  }
  return leftEarliest.day <= rightEarliest.day ? left : right;
}

/** Whole months between a partial start and a partial end, using the
 * tightest (minimum) bound both precisions allow -- a conservative estimate
 * that never overclaims tenure the provider's dates do not support. */
function monthsBetween(
  start: PartialCalendarDate,
  end: PartialCalendarDate,
): number | null {
  const span = partialDateMonthSpan(start, end);
  return span === null ? null : span.minimumMonths;
}

function titlesDiffer(left: string | null, right: string | null): boolean {
  if (left === null || right === null) return false;
  return left.trim().toLowerCase() !== right.trim().toLowerCase();
}

function buildEmployerStints(
  profile: ScorerProfile,
  asOf: PartialCalendarDate,
): readonly EmployerStint[] {
  const groups = new Map<
    string,
    { entries: ScorerEmploymentEntry[]; hasCurrent: boolean }
  >();

  for (const [entries, isCurrentSource] of [
    [profile.currentEmployment, true],
    [profile.pastEmployment, false],
  ] as const) {
    for (const entry of entries) {
      const key = normalizedEmployerKey(entry);
      if (key === null) continue;
      const group = groups.get(key) ?? { entries: [], hasCurrent: false };
      group.entries.push(entry);
      // An entry is "current" (still ongoing) when it has no end date --
      // sourced from `currentEmployment` in the ordinary case, but an entry
      // with a null end date anywhere is read the same way, since a profile
      // could in principle carry it under either array.
      if (isCurrentSource || entry.endDate === null) group.hasCurrent = true;
      groups.set(key, group);
    }
  }

  const stints: EmployerStint[] = [];
  for (const group of groups.values()) {
    const dated = group.entries.filter((entry) => entry.startDate !== null);
    const sorted = [...dated].sort((left, right) => {
      const ordered = earlierDate(left.startDate!, right.startDate!);
      if (ordered === left.startDate) return -1;
      if (ordered === right.startDate) return 1;
      return 0;
    });

    let promotions = 0;
    for (let index = 1; index < sorted.length; index += 1) {
      if (titlesDiffer(sorted[index - 1]!.title, sorted[index]!.title)) {
        promotions += 1;
      }
    }

    let earliestStart: PartialCalendarDate | null = null;
    for (const entry of sorted) {
      earliestStart =
        earliestStart === null
          ? entry.startDate
          : earlierDate(earliestStart, entry.startDate!);
    }

    let knownSpanMonths: number | null = null;
    if (earliestStart !== null) {
      const stillOngoing = group.entries.some(
        (entry) => entry.endDate === null,
      );
      if (stillOngoing) {
        knownSpanMonths = monthsBetween(earliestStart, asOf);
      } else {
        let latestEnd: PartialCalendarDate | null = null;
        for (const entry of group.entries) {
          if (entry.endDate === null) continue;
          latestEnd =
            latestEnd === null
              ? entry.endDate
              : earlierDate(entry.endDate, latestEnd) === entry.endDate
                ? latestEnd
                : entry.endDate;
        }
        knownSpanMonths =
          latestEnd === null ? null : monthsBetween(earliestStart, latestEnd);
      }
    }

    stints.push(
      Object.freeze({
        earliestStart,
        isCurrent: group.hasCurrent,
        knownSpanMonths:
          knownSpanMonths === null ? null : Math.max(0, knownSpanMonths),
        promotions,
      }),
    );
  }

  return Object.freeze(stints);
}

// ---------------------------------------------------------------------------
// Facts: always computed, independent of the criteria
// ---------------------------------------------------------------------------

/** Months per promotion below this reads as a "fast" trajectory. */
const fastTrajectoryMonthsPerPromotion = 24;

function computeFacts(
  profile: ScorerProfile,
  stints: readonly EmployerStint[],
  asOf: PartialCalendarDate,
): SourcingSignalScoreFacts {
  const employers = stints.length;
  const promotions = stints.reduce(
    (total, stint) => total + stint.promotions,
    0,
  );

  let earliestCareerStart: PartialCalendarDate | null = null;
  for (const stint of stints) {
    if (stint.earliestStart === null) continue;
    earliestCareerStart =
      earliestCareerStart === null
        ? stint.earliestStart
        : earlierDate(earliestCareerStart, stint.earliestStart);
  }
  const spanMonths =
    earliestCareerStart === null
      ? null
      : monthsBetween(earliestCareerStart, asOf);

  let label: SourcingSignalTrajectoryLabel;
  if (spanMonths === null || employers === 0) {
    label = "unknown";
  } else if (promotions === 0) {
    label = "flat";
  } else if (spanMonths / promotions < fastTrajectoryMonthsPerPromotion) {
    label = "fast";
  } else {
    label = "steady";
  }

  const knownSpans = stints
    .map((stint) => stint.knownSpanMonths)
    .filter((value): value is number => value !== null);
  const averageMonths =
    knownSpans.length === 0
      ? null
      : Math.round(
          knownSpans.reduce((total, value) => total + value, 0) /
            knownSpans.length,
        );

  const currentStint = stints.find((stint) => stint.isCurrent) ?? null;
  const currentMonths = currentStint?.knownSpanMonths ?? null;

  void profile; // schools do not feed the facts block

  return Object.freeze({
    tenure: Object.freeze({ averageMonths, currentMonths, employers }),
    trajectory: Object.freeze({
      label,
      promotions,
      spanMonths: spanMonths === null ? null : Math.max(0, spanMonths),
    }),
  });
}

// ---------------------------------------------------------------------------
// Per-signal fulfilment
// ---------------------------------------------------------------------------

type SignalOutcome = Readonly<{
  fulfilment: number;
  status: SourcingSignalScoreStatus;
}>;

const scored = (fulfilment: number): SignalOutcome =>
  Object.freeze({ fulfilment, status: "scored" as const });
const unknown: SignalOutcome = Object.freeze({
  fulfilment: 0,
  status: "unknown" as const,
});
const notScorable: SignalOutcome = Object.freeze({
  fulfilment: 0,
  status: "not_scorable" as const,
});

function normalizedText(value: string): string {
  return value.trim().toLowerCase();
}

function scoreCompanySet(
  criterion: SourcingSearchCriterion,
  profile: ScorerProfile,
): SignalOutcome {
  const hasCompanyIds =
    criterion.companyIds !== null && criterion.companyIds.length > 0;
  const hasValues = criterion.values !== null && criterion.values.length > 0;
  if (!hasCompanyIds && !hasValues) return notScorable;

  const targetIds = new Set(criterion.companyIds ?? []);
  const targetNames = new Set(
    (criterion.values ?? []).map((value) => normalizedText(value)),
  );

  const matches = (entry: ScorerEmploymentEntry): boolean => {
    if (entry.companyId !== null && targetIds.has(entry.companyId)) return true;
    if (
      entry.employerName !== null &&
      targetNames.has(normalizedText(entry.employerName))
    ) {
      return true;
    }
    return false;
  };

  if (
    profile.currentEmployment.length === 0 &&
    profile.pastEmployment.length === 0
  ) {
    return unknown;
  }
  if (profile.currentEmployment.some(matches)) return scored(1);
  if (profile.pastEmployment.some(matches)) return scored(0.6);
  return scored(0);
}

function scoreTitleMatch(
  criterion: SourcingSearchCriterion,
  profile: ScorerProfile,
): SignalOutcome {
  if (criterion.values === null || criterion.values.length === 0)
    return notScorable;
  const targets = criterion.values.map(normalizedText);
  const titleMatches = (entry: ScorerEmploymentEntry): boolean =>
    entry.title !== null &&
    targets.some((target) => normalizedText(entry.title!).includes(target));

  const currentTitles = profile.currentEmployment.filter(
    (entry) => entry.title !== null,
  );
  const pastTitles = profile.pastEmployment.filter(
    (entry) => entry.title !== null,
  );
  if (currentTitles.length === 0 && pastTitles.length === 0) return unknown;
  if (currentTitles.some(titleMatches)) return scored(1);
  if (pastTitles.some(titleMatches)) return scored(0.5);
  return scored(0);
}

function scoreSchoolSet(
  criterion: SourcingSearchCriterion,
  profile: ScorerProfile,
): SignalOutcome {
  if (criterion.values === null || criterion.values.length === 0)
    return notScorable;
  if (profile.schools.length === 0) return unknown;
  const targets = criterion.values.map(normalizedText);
  const matched = profile.schools.some((school) =>
    targets.some((target) => normalizedText(school.name).includes(target)),
  );
  return scored(matched ? 1 : 0);
}

/** Linear decay outside the band: full credit inside `[min, max]` (an open
 * bound reads as unbounded on that side), down to zero five years past the
 * nearer bound. */
function bandFulfilment(
  years: number,
  min: number | null,
  max: number | null,
): number {
  if (min !== null && years < min) return Math.max(0, 1 - (min - years) / 5);
  if (max !== null && years > max) return Math.max(0, 1 - (years - max) / 5);
  return 1;
}

function scoreExperienceFit(
  criterion: SourcingSearchCriterion,
  spanMonths: number | null,
): SignalOutcome {
  if (criterion.min === null && criterion.max === null) return notScorable;
  if (spanMonths === null) return unknown;
  return scored(bandFulfilment(spanMonths / 12, criterion.min, criterion.max));
}

function scorePromotionVelocity(
  facts: SourcingSignalScoreFacts,
): SignalOutcome {
  if (facts.trajectory.label === "unknown") return unknown;
  if (facts.trajectory.promotions === 0) return scored(0);
  const monthsPerPromotion =
    (facts.trajectory.spanMonths ?? 0) / facts.trajectory.promotions;
  if (monthsPerPromotion <= 18) return scored(1);
  if (monthsPerPromotion <= 36) return scored(0.6);
  if (monthsPerPromotion <= 60) return scored(0.3);
  return scored(0.15);
}

function scoreTenureStability(facts: SourcingSignalScoreFacts): SignalOutcome {
  const averageMonths = facts.tenure.averageMonths;
  if (averageMonths === null) return unknown;
  if (averageMonths >= 36) return scored(1);
  if (averageMonths >= 18) return scored(0.6);
  if (averageMonths >= 9) return scored(0.3);
  return scored(0.1);
}

function scoreJobChangeRecency(
  stints: readonly EmployerStint[],
  asOf: PartialCalendarDate,
): SignalOutcome {
  let latestStart: PartialCalendarDate | null = null;
  for (const stint of stints) {
    if (stint.earliestStart === null) continue;
    if (
      latestStart === null ||
      earlierDate(latestStart, stint.earliestStart) === latestStart
    ) {
      latestStart = stint.earliestStart;
    }
  }
  if (latestStart === null) return unknown;
  const monthsSince = monthsBetween(latestStart, asOf);
  if (monthsSince === null) return unknown;
  if (monthsSince <= 6) return scored(1);
  if (monthsSince <= 12) return scored(0.7);
  if (monthsSince <= 24) return scored(0.4);
  return scored(0.1);
}

function scoreSignal(
  signal: SourcingSearchSignal,
  criterion: SourcingSearchCriterion,
  profile: ScorerProfile,
  facts: SourcingSignalScoreFacts,
  stints: readonly EmployerStint[],
  asOf: PartialCalendarDate,
): SignalOutcome {
  switch (signal) {
    case "company_set":
      return scoreCompanySet(criterion, profile);
    case "title_match":
      return scoreTitleMatch(criterion, profile);
    case "school_set":
      return scoreSchoolSet(criterion, profile);
    case "experience_fit":
      return scoreExperienceFit(criterion, facts.trajectory.spanMonths);
    case "promotion_velocity":
      return scorePromotionVelocity(facts);
    case "tenure_stability":
      return scoreTenureStability(facts);
    case "job_change_recency":
      return scoreJobChangeRecency(stints, asOf);
  }
}

// ---------------------------------------------------------------------------
// Weighted blend
// ---------------------------------------------------------------------------

/** High/medium/low magnitudes 3/2/1, `docs/PRD.md` V1-SRC-8's own weight
 * semantics. Exported so F13's `sourcing-judgement-blend.ts` weighs a
 * judgement criterion identically rather than restating the mapping. */
export const weightMagnitude = Object.freeze({
  high: 3,
  medium: 2,
  low: 1,
} as const);

function scoreOneRow(
  spec: SourcingSearchSpec,
  profileJson: unknown,
  asOf: PartialCalendarDate,
): SourcingSignalScores {
  const profile = readProfile(profileJson);
  const stints = buildEmployerStints(profile, asOf);
  const facts = computeFacts(profile, stints, asOf);

  const criteria: SourcingSignalCriterionScore[] = [];
  let judgementPending = 0;

  for (const criterion of spec.ranking) {
    if (criterion.kind !== "signal" || criterion.signal === null) {
      judgementPending += 1;
      continue;
    }
    const outcome = scoreSignal(
      criterion.signal,
      criterion,
      profile,
      facts,
      stints,
      asOf,
    );
    criteria.push(
      Object.freeze({
        fulfilment: outcome.fulfilment,
        key: sourcingSearchCriterionKey(criterion),
        signal: criterion.signal,
        status: outcome.status,
        weight: criterion.weight,
      }),
    );
  }

  // `criteria` stays a plain (not `Object.freeze`d) array here: the
  // contracts schema's inferred type is `SourcingSignalCriterionScore[]`,
  // and TypeScript refuses to assign a `readonly` array into that mutable
  // field, even though nothing in this module ever mutates it afterward.
  return {
    criteria,
    facts,
    judgementPending,
    schemaVersion: 1 as const,
  };
}

function matchScoreFromSignalScores(
  signalScores: SourcingSignalScores,
): number | null {
  let weightedSum = 0;
  let weightTotal = 0;
  for (const criterion of signalScores.criteria) {
    if (criterion.status === "not_scorable") continue;
    const magnitude = weightMagnitude[criterion.weight];
    weightedSum += magnitude * criterion.fulfilment;
    weightTotal += magnitude;
  }
  if (weightTotal === 0) return null;
  const raw = (100 * weightedSum) / weightTotal;
  const clamped = Math.min(100, Math.max(0, raw));
  return Math.round(clamped * 10_000) / 10_000;
}

/**
 * Scores every row against the approved version's ranking criteria and
 * assigns `matchRank` 1..N over the whole batch by `(matchScore desc nulls
 * last, providerRank asc)` -- a total order, since `providerRank` is always
 * unique within one run, so with no ranking criteria at all `matchRank`
 * degenerates to `providerRank`'s own order.
 */
export function scoreSourcingRunRows(
  spec: SourcingSearchSpec,
  rows: readonly SourcingSignalScorerInputRow[],
  options: ScoreSourcingRunRowsOptions,
): readonly SourcingSignalScorerOutputRow[] {
  const asOf: PartialCalendarDate = Object.freeze({
    precision: "day" as const,
    value: options.asOfDateUtc,
  });

  const scoredRows = rows.map((row) => {
    const signalScores = scoreOneRow(spec, row.profileJson, asOf);
    return Object.freeze({
      matchScore: matchScoreFromSignalScores(signalScores),
      providerRank: row.providerRank,
      signalScores,
    });
  });

  const ranked = [...scoredRows].sort((left, right) => {
    if (left.matchScore !== right.matchScore) {
      if (left.matchScore === null) return 1;
      if (right.matchScore === null) return -1;
      return right.matchScore - left.matchScore;
    }
    return left.providerRank - right.providerRank;
  });

  const rankByProviderRank = new Map<number, number>();
  ranked.forEach((row, index) => {
    rankByProviderRank.set(row.providerRank, index + 1);
  });

  return Object.freeze(
    scoredRows.map((row) =>
      Object.freeze({
        matchRank: rankByProviderRank.get(row.providerRank)!,
        matchScore: row.matchScore,
        providerRank: row.providerRank,
        signalScores: row.signalScores,
      }),
    ),
  );
}
