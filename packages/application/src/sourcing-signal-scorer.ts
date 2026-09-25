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
import {
  buildEmployerStints,
  earlierDate,
  monthsBetween,
  readProfile,
  titleSeniorityRank,
  wasPromotedIntoCurrentRole,
  type SourcingEmployerStint,
  type SourcingProfileEmploymentEntry,
  type SourcingReadProfile,
} from "./sourcing-profile-facts.ts";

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

type ScorerEmploymentEntry = SourcingProfileEmploymentEntry;
type ScorerProfile = SourcingReadProfile;
type EmployerStint = SourcingEmployerStint;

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

/** S1 (PRO-300) checklist preference signal: 1 when the selected current-role
 * entry was reached by a ladder promotion at the same employer, else 0.
 * Always scorable (a signal with no parameter slots), unless there is no
 * employment evidence at all. */
function scorePromotedIntoCurrentRole(profile: ScorerProfile): SignalOutcome {
  if (
    profile.currentEmployment.length === 0 &&
    profile.pastEmployment.length === 0
  ) {
    return unknown;
  }
  return scored(wasPromotedIntoCurrentRole(profile) ? 1 : 0);
}

/** S1 (PRO-300) checklist preference signal: 1.0 for a full-time stint at a
 * listed company, 0.6 when every matching stint's title reads as an
 * internship on the seniority ladder, 0 when nothing matches. */
function scoreNamedCompanyExperience(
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
  const matchesEmployer = (entry: ScorerEmploymentEntry): boolean => {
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
  const matching = [
    ...profile.currentEmployment,
    ...profile.pastEmployment,
  ].filter(matchesEmployer);
  if (matching.length === 0) return scored(0);
  const allInternship = matching.every(
    (entry) => titleSeniorityRank(entry.title) === 0,
  );
  return scored(allInternship ? 0.6 : 1);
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
    case "promoted_into_current_role":
      return scorePromotedIntoCurrentRole(profile);
    case "named_company_experience":
      return scoreNamedCompanyExperience(criterion, profile);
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

/**
 * Scores one row's `spec.ranking` criteria against its `profileJson`,
 * independent of persistence or batching. `scoreSourcingRunRows` below calls
 * this once per row for a legacy run; the S1 checklist evaluator
 * (`sourcing-checklist-evaluator.ts`) calls it directly for a checklist
 * version's own `ranking` (preferences), together with
 * `matchScoreFromSignalScores`, so preference scoring is the identical code
 * path rather than a restated one.
 */
export function scoreSourcingSignalsForRow(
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

export function matchScoreFromSignalScores(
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
    const signalScores = scoreSourcingSignalsForRow(
      spec,
      row.profileJson,
      asOf,
    );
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
