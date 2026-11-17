/**
 * The career length the checklist's `years_of_experience` requirement reads:
 * professional work, not the span from the first job of any kind. Pure and
 * deterministic like its siblings in `sourcing-profile-facts.ts`; a profile
 * whose dates cannot answer yields null, which the evaluator reads as
 * unverified.
 */

import type { PartialCalendarDate } from "@provena/domain";

import {
  calendarYearOf,
  selectFirstDegreeEntry,
} from "./sourcing-age-estimate.ts";
import { sourcingAgeEstimateRules } from "./sourcing-age-estimate-rules.ts";
import {
  earlierDate,
  monthsBetween,
  normalizedEmployerKey,
  type SourcingReadProfile,
} from "./sourcing-profile-facts.ts";

/** A title carrying one of these words marks an internship or student job,
 * which never counts as professional experience. */
const studentWorkTitle =
  /\b(intern|interns|internship|internships|co-?op|student|summer|part[- ]time|werkstudent)\b/iu;

/** How many years before a degree a job must begin to be a career of its own. */
const careerBeforeDegreeYears = 4;

function isStudentWorkTitle(title: string | null): boolean {
  return title !== null && studentWorkTitle.test(title);
}

/**
 * Graduation is the end of the first-degree entry (`selectFirstDegreeEntry`,
 * the entry `graduationYear` reads). School dates are usually bare years, and
 * a bare year reads as June of that year, the usual end of an academic year.
 */
function graduationDate(
  profile: SourcingReadProfile,
): Readonly<{ date: PartialCalendarDate; startYear: number }> | null {
  const entry = selectFirstDegreeEntry(profile);
  if (entry === null || entry.endDate === null) return null;
  const endYear = calendarYearOf(entry.endDate);
  if (endYear === null) return null;
  const date: PartialCalendarDate =
    entry.endDate.precision === "year"
      ? { precision: "month", value: `${String(endYear)}-06` }
      : entry.endDate;
  const startYear =
    (entry.startDate === null ? null : calendarYearOf(entry.startDate)) ??
    endYear -
      (sourcingAgeEstimateRules.ageAtFirstDegreeEnd -
        sourcingAgeEstimateRules.ageAtFirstDegreeStart);
  return { date, startYear };
}

/**
 * Whole months of professional experience to `asOf`: from the earliest dated
 * job that is not an internship or student job, or from graduation when that
 * job began while studying. A job that began at least four years before the
 * first degree did is a career the degree interrupted (a mature or part-time
 * student), so its time before graduation still counts; a shorter lead is a
 * school-age or gap-year job (a cashier at 17), which does not. Only jobs with an
 * employer count, as in `buildEmployerStints`. Null when no counted job
 * carries a start date or the earliest one starts after `asOf`; zero when
 * every dated job is student work or graduation is still ahead.
 */
export function professionalExperienceMonths(
  profile: SourcingReadProfile,
  asOf: PartialCalendarDate,
): number | null {
  let anyDated = false;
  let earliest: PartialCalendarDate | null = null;
  for (const entry of [
    ...profile.currentEmployment,
    ...profile.pastEmployment,
  ]) {
    if (entry.startDate === null || normalizedEmployerKey(entry) === null) {
      continue;
    }
    anyDated = true;
    if (isStudentWorkTitle(entry.title)) continue;
    earliest =
      earliest === null
        ? entry.startDate
        : earlierDate(earliest, entry.startDate);
  }
  if (earliest === null) return anyDated ? 0 : null;

  const fromFirstJob = monthsBetween(earliest, asOf);
  if (fromFirstJob === null) return null;
  const graduation = graduationDate(profile);
  const firstJobYear = calendarYearOf(earliest);
  if (
    graduation === null ||
    firstJobYear === null ||
    firstJobYear <= graduation.startYear - careerBeforeDegreeYears
  ) {
    return Math.max(0, fromFirstJob);
  }
  // Counting from the later of the first job and graduation is the smaller
  // of the two spans; a graduation after `asOf` has no span and counts zero.
  const fromGraduation = monthsBetween(graduation.date, asOf) ?? 0;
  return Math.max(0, Math.min(fromFirstJob, fromGraduation));
}
