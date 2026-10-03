/**
 * PRO-309 (T2). A person's estimated age and graduation year, read from the
 * dated school and job entries of their saved profile. Pure and deterministic:
 * no clock, no fetch, no database; `asOf` is injected like every sibling in
 * `sourcing-profile-facts.ts`.
 *
 * School dates carry year precision only, so every figure here is a whole
 * calendar-year difference. A profile whose dates cannot answer the question
 * yields null, which the evaluator reads as unverified, never as a guess.
 */

import { partialDateDayBounds } from "@provena/domain";
import type { PartialCalendarDate } from "@provena/domain";
import type { SourcingChecklistAgeBasis } from "@provena/contracts";

import { sourcingAgeEstimateRules } from "./sourcing-age-estimate-rules.ts";
import type {
  SourcingProfileSchoolEntry,
  SourcingReadProfile,
} from "./sourcing-profile-facts.ts";

export type SourcingSchoolLevel =
  "high_school" | "undergraduate" | "postgraduate" | "other" | "unknown";

export type SourcingAgeEstimate = Readonly<{
  age: number;
  basis: SourcingChecklistAgeBasis;
}>;

/** `partialDateDayBounds(date)?.earliest.year`, or null for a malformed date. */
export function calendarYearOf(date: PartialCalendarDate): number | null {
  return partialDateDayBounds(date)?.earliest.year ?? null;
}

// The two-letter abbreviations are case-sensitive except at the start of the
// text, because `be`, `ma` and `ab` are also ordinary words.
const undergraduateWords =
  /\b(bachelor\w*|undergrad\w*|bsc|b ?tech|beng|basc|bse|bba|bcom|bfa|bca|llb)\b/iu;
const undergraduateShort = /\b(BA|BS|BE|AB|SB)\b/u;
const undergraduateLeading = /^\s*(ba|bs|be|ab|sb)\b/iu;
const postgraduateWords =
  /\b(master\w*|doctor\w*|postgrad\w*|msc|mba|meng|m ?tech|mphil|mfa|mpa|mph|mres|llm|phd|dphil|pgdm?)\b/iu;
const postgraduateShort = /\b(MS|MA|MD|JD)\b/u;
const postgraduateLeading = /^\s*(ms|ma|md|jd)\b/iu;
const highSchoolDegree =
  /\b(high school|secondary school|higher secondary|senior secondary|hsc|ssc|gcses?|a[ -]?levels?|international baccalaureate|baccalaur[ée]at|abitur|ged|sixth form)\b/iu;
const highSchoolName =
  /\b(high school|secondary school|senior secondary|grammar school|sixth form|lyc[ée]e|gymnasium|preparatory school|prep school)\b/iu;

/**
 * Dots are removed from the degree text first, so `B.Tech` reads as `BTech`
 * and `Ph.D.` as `PhD`. Undergraduate is checked before postgraduate so a
 * joint "BS/MS" entry anchors as the undergraduate entry it starts as.
 */
export function classifySchoolEntry(
  entry: SourcingProfileSchoolEntry,
): SourcingSchoolLevel {
  const degree =
    entry.degree === null ? null : entry.degree.replaceAll(".", "");
  if (degree !== null) {
    if (
      undergraduateWords.test(degree) ||
      undergraduateShort.test(degree) ||
      undergraduateLeading.test(degree)
    ) {
      return "undergraduate";
    }
    if (
      postgraduateWords.test(degree) ||
      postgraduateShort.test(degree) ||
      postgraduateLeading.test(degree)
    ) {
      return "postgraduate";
    }
    if (highSchoolDegree.test(degree)) return "high_school";
  }
  if (highSchoolName.test(entry.name)) return "high_school";
  return degree === null ? "unknown" : "other";
}

type DatedSchool = Readonly<{
  entry: SourcingProfileSchoolEntry;
  startYear: number | null;
  endYear: number | null;
  level: SourcingSchoolLevel;
}>;

function datedSchools(profile: SourcingReadProfile): readonly DatedSchool[] {
  return profile.schools.map((entry) => ({
    endYear: entry.endDate === null ? null : calendarYearOf(entry.endDate),
    entry,
    level: classifySchoolEntry(entry),
    startYear:
      entry.startDate === null ? null : calendarYearOf(entry.startDate),
  }));
}

function orderYearOf(school: DatedSchool): number | null {
  return school.startYear ?? school.endYear;
}

function impliedStartYear(school: DatedSchool): number | null {
  if (school.startYear !== null) return school.startYear;
  if (school.endYear === null) return null;
  return (
    school.endYear -
    (sourcingAgeEstimateRules.ageAtFirstDegreeEnd -
      sourcingAgeEstimateRules.ageAtFirstDegreeStart)
  );
}

function earliestByImpliedStart(
  schools: readonly DatedSchool[],
): DatedSchool | null {
  let best: DatedSchool | null = null;
  let bestStart = Number.POSITIVE_INFINITY;
  for (const school of schools) {
    const start = impliedStartYear(school);
    if (start === null) continue;
    if (start < bestStart) {
      best = school;
      bestStart = start;
    }
  }
  return best;
}

function firstDegreeSchool(profile: SourcingReadProfile): DatedSchool | null {
  const dated = datedSchools(profile).filter(
    (school) => orderYearOf(school) !== null,
  );

  const undergraduates = dated.filter(
    (school) => school.level === "undergraduate",
  );
  if (undergraduates.length > 0) return earliestByImpliedStart(undergraduates);

  const postgraduateOrder = dated
    .filter((school) => school.level === "postgraduate")
    .map((school) => orderYearOf(school)!);
  const earliestPostgraduate =
    postgraduateOrder.length === 0
      ? Number.POSITIVE_INFINITY
      : Math.min(...postgraduateOrder);
  return earliestByImpliedStart(
    dated.filter(
      (school) =>
        school.level === "unknown" &&
        orderYearOf(school)! < earliestPostgraduate,
    ),
  );
}

/**
 * The entry both the age estimate and the graduation year read: the earliest
 * dated bachelor's entry, else the earliest dated entry with no degree text
 * that starts strictly before every dated postgraduate entry.
 */
export function selectFirstDegreeEntry(
  profile: SourcingReadProfile,
): SourcingProfileSchoolEntry | null {
  return firstDegreeSchool(profile)?.entry ?? null;
}

/** Calendar year of the earliest dated entry in either employment array. */
export function earliestEmploymentStartYear(
  profile: SourcingReadProfile,
): number | null {
  let earliest: number | null = null;
  for (const entry of [
    ...profile.currentEmployment,
    ...profile.pastEmployment,
  ]) {
    if (entry.startDate === null) continue;
    const year = calendarYearOf(entry.startDate);
    if (year !== null && (earliest === null || year < earliest))
      earliest = year;
  }
  return earliest;
}

type AgeCandidate = Readonly<{
  basis: SourcingChecklistAgeBasis;
  birthYear: number;
}>;

function ageCandidates(
  profile: SourcingReadProfile,
  firstJobYear: number | null,
): readonly AgeCandidate[] {
  const rules = sourcingAgeEstimateRules;
  const candidates: AgeCandidate[] = [];

  const degree = firstDegreeSchool(profile);
  if (degree !== null) {
    if (degree.startYear !== null) {
      candidates.push({
        basis: "degree_start",
        birthYear: degree.startYear - rules.ageAtFirstDegreeStart,
      });
    } else if (degree.endYear !== null) {
      candidates.push({
        basis: "degree_end",
        birthYear: degree.endYear - rules.ageAtFirstDegreeEnd,
      });
    }
  }

  const highSchoolEnds = datedSchools(profile)
    .filter((school) => school.level === "high_school")
    .map((school) => school.endYear)
    .filter((year): year is number => year !== null);
  if (highSchoolEnds.length > 0) {
    candidates.push({
      basis: "high_school",
      birthYear: Math.max(...highSchoolEnds) - rules.ageAtHighSchoolEnd,
    });
  }

  if (firstJobYear !== null) {
    candidates.push({
      basis: "first_job",
      birthYear: firstJobYear - rules.ageAtFirstJob,
    });
  }
  return candidates;
}

/**
 * The first anchor that survives, in order: first-degree start (birth year
 * start minus 18), first-degree end (end minus 22), the latest high-school
 * end (minus 18), the earliest job start (minus 22). An anchor implying an
 * implausible age is skipped, and the result is then raised so the person is
 * never under 16 in the year of their earliest recorded job (such a raised
 * estimate reports the `first_job` basis).
 */
export function estimateAge(
  profile: SourcingReadProfile,
  asOf: PartialCalendarDate,
): SourcingAgeEstimate | null {
  const rules = sourcingAgeEstimateRules;
  const asOfYear = calendarYearOf(asOf);
  if (asOfYear === null) return null;
  const firstJobYear = earliestEmploymentStartYear(profile);

  for (const candidate of ageCandidates(profile, firstJobYear)) {
    const anchorAge = asOfYear - candidate.birthYear;
    if (
      anchorAge < rules.minimumPlausibleAge ||
      anchorAge > rules.maximumPlausibleAge
    ) {
      continue;
    }
    let { basis, birthYear } = candidate;
    if (
      firstJobYear !== null &&
      birthYear > firstJobYear - rules.minimumAgeAtFirstJob
    ) {
      birthYear = firstJobYear - rules.minimumAgeAtFirstJob;
      basis = "first_job";
    }
    const age = asOfYear - birthYear;
    if (age > rules.maximumPlausibleAge) continue;
    return { age, basis };
  }
  return null;
}

/**
 * The end year of the first-degree entry. Never estimated from a start year,
 * a high-school entry or a postgraduate entry.
 */
export function graduationYear(profile: SourcingReadProfile): number | null {
  return firstDegreeSchool(profile)?.endYear ?? null;
}
