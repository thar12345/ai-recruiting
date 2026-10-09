/**
 * The fixed ages the checklist's estimated-age reading assumes (PRO-309).
 * Constants only, so the evaluator's estimate and the pool narrowing derived
 * from it read the same figures.
 */
export const sourcingAgeEstimateRules = Object.freeze({
  /** Age in the calendar year a first degree starts. */
  ageAtFirstDegreeStart: 18,
  /** Age in the calendar year a first degree ends. */
  ageAtFirstDegreeEnd: 22,
  /** Age in the calendar year high school ends. */
  ageAtHighSchoolEnd: 18,
  /** Age in the calendar year of the earliest recorded job, when no school
   * entry can anchor the estimate. */
  ageAtFirstJob: 22,
  /** No estimate may imply the person was younger than this in the calendar
   * year of their earliest recorded job. */
  minimumAgeAtFirstJob: 16,
  /** An anchor that implies an age outside this window is ignored. */
  minimumPlausibleAge: 14,
  maximumPlausibleAge: 100,
} as const);
