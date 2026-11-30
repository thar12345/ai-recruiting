/**
 * Tenure baselines: how long people usually stay at one tracked company in one team, and in the teams of
 * the companies of one size band, so a person's time at their employer can be read against it.
 *
 * A baseline is the median of completed employer spans, one per person and company, with the number of
 * spans behind it. Biases are built in and are why the number of spans always travels with the figure: the
 * people are those Provena sourced, who were findable and in a role, so very short stays are under-counted;
 * only completed stays count, so people who are still there are left out and the median leans short; and a
 * person who left and came back is one span, so the time away counts as tenure and leans it long.
 *
 * The database selects the eligible spans and counts them into a histogram of months. This module decides:
 * which span is eligible (held equal to the SQL helper by the shared vectors), the median, whether the
 * sample reaches its minimum, which level answers a read and how a person's months compare. Every month is
 * the first day of a month as `YYYY-MM-01` text, every figure an integer, and no function reads a clock.
 */

import { careerFactsMonthsMaximum } from "./career-facts.ts";
import type { CompanySizeBand } from "./company-as-of.ts";
import type { TalentIntelligencePolicyValues } from "./policy.ts";
import { talentFunctionKeys, type TalentFunctionKey } from "./role-function.ts";

/** The rule that picks and counts spans. A change to it is a new version, and every baseline is recomputed. */
export const tenureBaselineRuleVersion = 1;

export const tenureBaselineLevels = ["company", "size_band"] as const;
export type TenureBaselineLevel = (typeof tenureBaselineLevels)[number];

export const tenureBaselineStatuses = ["usable", "insufficient"] as const;
export type TenureBaselineStatus = (typeof tenureBaselineStatuses)[number];

/**
 * Why a group is due, in the order the claim serves them. `policy_changed` means the run settings the row
 * was computed under (the two minimums and the age limit) differ from the current ones, not that some other
 * setting of the policy changed.
 */
export const tenureBaselineClaimReasons = [
  "empty",
  "missing",
  "rule_changed",
  "policy_changed",
  "inputs_changed",
] as const;
export type TenureBaselineClaimReason =
  (typeof tenureBaselineClaimReasons)[number];

export const tenureBaselineClaimOutcomes = [
  "claimed",
  "empty",
  "invalid_request",
] as const;
export type TenureBaselineClaimOutcome =
  (typeof tenureBaselineClaimOutcomes)[number];

export const tenureBaselineWriteOutcomes = [
  "written",
  "policy_changed",
  "invalid_request",
] as const;
export type TenureBaselineWriteOutcome =
  (typeof tenureBaselineWriteOutcomes)[number];

export const tenureBaselineWriteSkipReasons = [
  "older_rule",
  "company_missing",
] as const;
export type TenureBaselineWriteSkipReason =
  (typeof tenureBaselineWriteSkipReasons)[number];

export const tenureBaselineLoadOutcomes = [
  "loaded",
  "invalid_request",
] as const;
export type TenureBaselineLoadOutcome =
  (typeof tenureBaselineLoadOutcomes)[number];

export const tenureBaselineAnswerLevels = [
  "company",
  "size_band",
  "none",
] as const;
export type TenureBaselineAnswerLevel =
  (typeof tenureBaselineAnswerLevels)[number];

export const tenureComparisons = [
  "shorter",
  "typical",
  "longer",
  "much_longer",
  "unknown",
] as const;
export type TenureComparisonName = (typeof tenureComparisons)[number];

export const tenureComparisonUnknownReasons = [
  "tenure_unknown",
  "no_baseline",
] as const;
export type TenureComparisonUnknownReason =
  (typeof tenureComparisonUnknownReasons)[number];

/** The most groups one claim returns. */
export const tenureBaselineClaimLimitMaximum = 500;
/** The most keys one run sets aside because the write did not settle them. */
export const tenureBaselineExcludedMaximum = 5000;
/** The most (company, team) pairs one read answers. */
export const tenureBaselineLoadPairMaximum = 1000;
/** The most spans a group may hold. */
export const tenureBaselineStintCountMaximum = 10_000_000;
/** The longest stay a span may count as, in months. */
export const tenureBaselineMonthsMaximum = careerFactsMonthsMaximum;

export type TenureBaselineFunctionKey = Exclude<TalentFunctionKey, "other">;

/** The teams that get a baseline. `other` holds every title no team claims, so it names no team. */
export const tenureBaselineFunctionKeys: readonly TenureBaselineFunctionKey[] =
  Object.freeze(
    talentFunctionKeys.filter(
      (key): key is TenureBaselineFunctionKey => key !== "other",
    ),
  );

export type TenureBaselineSettings = Readonly<{
  minCompanyStints: number;
  minSizeBandStints: number;
  maxAgeYears: number;
  typicalFromPercent: number;
  longerFromPercent: number;
  muchLongerFromPercent: number;
}>;

/** What a claim carries of the settings: the three the run itself needs. */
export type TenureBaselineRunSettings = Pick<
  TenureBaselineSettings,
  "minCompanyStints" | "minSizeBandStints" | "maxAgeYears"
>;

/** Months and how many eligible spans stayed that long, by ascending distinct months. */
export type TenureHistogram = readonly (readonly [
  months: number,
  count: number,
])[];

export type TenureSpan = Readonly<{
  startMonth: string | null;
  startPrecision: "month" | "year" | null;
  endMonth: string | null;
  endPrecision: "month" | "year" | null;
  isCurrent: boolean;
}>;

/** What the table holds for one group. */
export type StoredTenureBaseline = Readonly<{
  status: TenureBaselineStatus;
  medianMonths: number | null;
  stintCount: number;
  computedOn: string;
}>;

/** A median is never without the number of spans behind it. */
export type TenureBaselineFigure = Readonly<{
  medianMonths: number;
  stintCount: number;
}>;

export type ResolvedTenureBaseline =
  | Readonly<{
      level: "company";
      marketCompanyId: string;
      functionKey: TenureBaselineFunctionKey;
      figure: TenureBaselineFigure;
      computedOn: string;
    }>
  | Readonly<{
      level: "size_band";
      marketCompanyId: string;
      functionKey: TenureBaselineFunctionKey;
      sizeBand: CompanySizeBand;
      figure: TenureBaselineFigure;
      computedOn: string;
    }>
  | Readonly<{
      level: "none";
      marketCompanyId: string;
      functionKey: TalentFunctionKey;
      sizeBand: CompanySizeBand | null;
      companyStintCount: number;
      sizeBandStintCount: number;
    }>;

export type TenureComparison =
  | Readonly<{
      comparison: Exclude<TenureComparisonName, "unknown">;
      monthsAtEmployer: number;
      baseline: Exclude<ResolvedTenureBaseline, { level: "none" }>;
    }>
  | Readonly<{
      comparison: "unknown";
      reason: TenureComparisonUnknownReason;
      monthsAtEmployer: number | null;
      baseline: ResolvedTenureBaseline;
    }>;

const policyKeys = {
  minCompanyStints: "tenure_baseline_min_company_stints",
  minSizeBandStints: "tenure_baseline_min_size_band_stints",
  maxAgeYears: "tenure_baseline_max_age_years",
  typicalFromPercent: "tenure_typical_from_percent",
  longerFromPercent: "tenure_longer_from_percent",
  muchLongerFromPercent: "tenure_much_longer_from_percent",
} as const;

/** The six settings out of a policy version's values. A missing or non-integer one is a defect, not a default. */
export function tenureBaselineSettingsFromPolicy(
  values: TalentIntelligencePolicyValues,
): TenureBaselineSettings {
  const read = (key: string): number => {
    const value = values[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new RangeError(`The policy setting ${key} is not an integer.`);
    }
    return value;
  };
  return Object.freeze({
    minCompanyStints: read(policyKeys.minCompanyStints),
    minSizeBandStints: read(policyKeys.minSizeBandStints),
    maxAgeYears: read(policyKeys.maxAgeYears),
    typicalFromPercent: read(policyKeys.typicalFromPercent),
    longerFromPercent: read(policyKeys.longerFromPercent),
    muchLongerFromPercent: read(policyKeys.muchLongerFromPercent),
  });
}

/** `company:<market company id>:<team>` or `size_band:<band>:<team>`, the key a claim and a write name a group by. */
export function tenureBaselineGroupKey(
  level: TenureBaselineLevel,
  idOrBand: string,
  functionKey: string,
): string {
  return `${level}:${idOrBand}:${functionKey}`;
}

const monthStartPattern = /^([0-9]{4})-(0[1-9]|1[0-2])-01$/u;

function monthIndex(text: string): number {
  const match = monthStartPattern.exec(text);
  if (match === null) {
    throw new RangeError(`${text} is not the first day of a month.`);
  }
  return Number(match[1]) * 12 + Number(match[2]) - 1;
}

/** The first day of the month `maxAgeYears` whole years before `figuresAsOf`. */
export function tenureBaselineCutoffMonth(
  figuresAsOf: string,
  maxAgeYears: number,
): string {
  const index = monthIndex(figuresAsOf);
  if (!Number.isSafeInteger(maxAgeYears) || maxAgeYears < 1) {
    throw new RangeError("The span age limit is a whole number of years.");
  }
  const cutoff = index - maxAgeYears * 12;
  if (cutoff < 12) throw new RangeError("The cut-off is before year 1.");
  const year = Math.floor(cutoff / 12);
  const month = (cutoff % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
}

/**
 * The months an employer span counts as, or null when it does not count: it is current, it lacks a start or
 * an end or either is only a year, it ended before the cut-off month, or it is not 1 to 1200 months. The
 * months are inclusive, `end - start + 1`: someone who left in month E stayed until the first of E + 1,
 * which is how `months_at_current_employer` counts a person who is still there.
 */
export function tenureSpanMonths(
  span: TenureSpan,
  cutoffMonth: string,
): number | null {
  const cutoff = monthIndex(cutoffMonth);
  if (
    span.isCurrent ||
    span.startMonth === null ||
    span.endMonth === null ||
    span.startPrecision !== "month" ||
    span.endPrecision !== "month"
  ) {
    return null;
  }
  const start = monthIndex(span.startMonth);
  const end = monthIndex(span.endMonth);
  if (end < cutoff) return null;
  const months = end - start + 1;
  return months >= 1 && months <= tenureBaselineMonthsMaximum ? months : null;
}

function histogramTotal(histogram: TenureHistogram): number {
  if (histogram.length === 0) {
    throw new RangeError("A histogram holds at least one span.");
  }
  let total = 0;
  let previous = 0;
  for (const entry of histogram) {
    const [months, count] = entry;
    if (
      !Number.isSafeInteger(months) ||
      months < 1 ||
      months > tenureBaselineMonthsMaximum ||
      months <= previous
    ) {
      throw new RangeError(
        "A histogram lists distinct months from 1 to 1200 in ascending order.",
      );
    }
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new RangeError("A histogram count is a positive whole number.");
    }
    previous = months;
    total += count;
  }
  if (total > tenureBaselineStintCountMaximum) {
    throw new RangeError("A histogram holds more spans than a group may.");
  }
  return total;
}

function histogramValueAt(histogram: TenureHistogram, position: number) {
  let seen = 0;
  for (const [months, count] of histogram) {
    seen += count;
    if (position < seen) return months;
  }
  throw new RangeError("The position lies outside the histogram.");
}

/** The median of the spans a histogram counts, in whole months: the middle one, or the floor of the mean of the two middle ones. */
export function tenureHistogramMedian(histogram: TenureHistogram): number {
  const total = histogramTotal(histogram);
  const upper = Math.floor(total / 2);
  if (total % 2 === 1) return histogramValueAt(histogram, upper);
  const lower = histogramValueAt(histogram, upper - 1);
  const higher = histogramValueAt(histogram, upper);
  return Math.floor((lower + higher) / 2);
}

export type BuiltTenureBaseline = Readonly<{
  status: TenureBaselineStatus;
  medianMonths: number | null;
  stintCount: number;
}>;

/** A group's row: `usable` with its median when the spans reach the level's minimum, else `insufficient` with none. */
export function buildTenureBaseline(
  level: TenureBaselineLevel,
  histogram: TenureHistogram,
  settings: Pick<
    TenureBaselineSettings,
    "minCompanyStints" | "minSizeBandStints"
  >,
): BuiltTenureBaseline {
  const stintCount = histogramTotal(histogram);
  const minimum =
    level === "company"
      ? settings.minCompanyStints
      : settings.minSizeBandStints;
  if (stintCount < minimum) {
    return Object.freeze({
      status: "insufficient",
      medianMonths: null,
      stintCount,
    });
  }
  return Object.freeze({
    status: "usable",
    medianMonths: tenureHistogramMedian(histogram),
    stintCount,
  });
}

export type TenureBaselineResolveInput = Readonly<{
  marketCompanyId: string;
  functionKey: TalentFunctionKey;
  sizeBand: CompanySizeBand | null;
  company: StoredTenureBaseline | null;
  sizeBandBaseline: StoredTenureBaseline | null;
}>;

function figureOf(
  row: StoredTenureBaseline | null,
  minimum: number,
): TenureBaselineFigure | null {
  if (
    row === null ||
    row.status !== "usable" ||
    row.medianMonths === null ||
    row.stintCount < minimum
  ) {
    return null;
  }
  return Object.freeze({
    medianMonths: row.medianMonths,
    stintCount: row.stintCount,
  });
}

/**
 * Which level answers: the company's own baseline when it is usable and still reaches the company minimum
 * now, else the size band's under the same rule, else none with the counts it saw. The minimum is read
 * again here, so a Member who raises it hides a stored figure before the next run recomputes it.
 */
export function resolveTenureBaseline(
  input: TenureBaselineResolveInput,
  settings: Pick<
    TenureBaselineSettings,
    "minCompanyStints" | "minSizeBandStints"
  >,
): ResolvedTenureBaseline {
  if (input.functionKey === "other") {
    return Object.freeze({
      level: "none",
      marketCompanyId: input.marketCompanyId,
      functionKey: input.functionKey,
      sizeBand: input.sizeBand,
      companyStintCount: 0,
      sizeBandStintCount: 0,
    });
  }
  const functionKey: TenureBaselineFunctionKey = input.functionKey;
  const company = figureOf(input.company, settings.minCompanyStints);
  if (company !== null && input.company !== null) {
    return Object.freeze({
      level: "company",
      marketCompanyId: input.marketCompanyId,
      functionKey,
      figure: company,
      computedOn: input.company.computedOn,
    });
  }
  const sizeBandRow = input.sizeBand === null ? null : input.sizeBandBaseline;
  const band = figureOf(sizeBandRow, settings.minSizeBandStints);
  if (band !== null && sizeBandRow !== null && input.sizeBand !== null) {
    return Object.freeze({
      level: "size_band",
      marketCompanyId: input.marketCompanyId,
      functionKey,
      sizeBand: input.sizeBand,
      figure: band,
      computedOn: sizeBandRow.computedOn,
    });
  }
  return Object.freeze({
    level: "none",
    marketCompanyId: input.marketCompanyId,
    functionKey,
    sizeBand: input.sizeBand,
    companyStintCount: input.company?.stintCount ?? 0,
    sizeBandStintCount: sizeBandRow?.stintCount ?? 0,
  });
}

/**
 * How a person's whole months at their employer compare with the baseline that answered: below `typical`
 * from the median is shorter, below `longer` from it typical, below `much longer` from it longer, else much
 * longer. Integer arithmetic only. It names the baseline it used or saw, so the figure never travels without
 * the number of spans behind it, and answers unknown when the months or a baseline is missing.
 */
export function compareTenureWithBaseline(
  monthsAtEmployer: number | null,
  resolved: ResolvedTenureBaseline,
  settings: Pick<
    TenureBaselineSettings,
    "typicalFromPercent" | "longerFromPercent" | "muchLongerFromPercent"
  >,
): TenureComparison {
  if (
    monthsAtEmployer !== null &&
    (!Number.isSafeInteger(monthsAtEmployer) || monthsAtEmployer < 0)
  ) {
    throw new RangeError("Months at an employer are a whole number from 0.");
  }
  if (monthsAtEmployer === null) {
    return Object.freeze({
      comparison: "unknown",
      reason: "tenure_unknown",
      monthsAtEmployer: null,
      baseline: resolved,
    });
  }
  if (resolved.level === "none") {
    return Object.freeze({
      comparison: "unknown",
      reason: "no_baseline",
      monthsAtEmployer,
      baseline: resolved,
    });
  }
  const scaled = monthsAtEmployer * 100;
  const median = resolved.figure.medianMonths;
  const comparison =
    scaled < median * settings.typicalFromPercent
      ? "shorter"
      : scaled < median * settings.longerFromPercent
        ? "typical"
        : scaled < median * settings.muchLongerFromPercent
          ? "longer"
          : "much_longer";
  return Object.freeze({
    comparison,
    monthsAtEmployer,
    baseline: resolved,
  });
}
