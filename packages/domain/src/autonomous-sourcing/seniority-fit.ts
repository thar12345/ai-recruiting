/**
 * PRO-671. Where a person sits against the seniority band of the Role Brain
 * version a cycle pinned, as the judge reads it. The persona clamp in
 * `seniority.ts` keeps the search inside the band; this reading is what the
 * judge records for each profile it is given, and a person below or above the
 * band is capped at `no` by `boundAutonomousVerdict`. It is pure and holds no
 * state, and the caller passes the months of experience in, so nothing here
 * reads the clock. `seniority-fit.vectors.json` holds the cases and the domain
 * test executes them.
 */

import {
  roleBrainSeniorityLevelRank,
  type RoleBrainSeniorityBand,
  type RoleBrainSeniorityLevel,
} from "../role-brain-seniority-band.ts";
import { readTitleSeniorityLevel } from "./seniority.ts";

/** Where a person sits against the band: `unknown` when neither title nor work dates say. */
export const autonomousSourcingSeniorityFits = Object.freeze([
  "below",
  "within",
  "above",
  "unknown",
] as const);
export type AutonomousSourcingSeniorityFit =
  (typeof autonomousSourcingSeniorityFits)[number];

/**
 * What the judge records of a person's seniority. `level` is the ladder level
 * the current title states, the lowest one when it states a span, or null when
 * it states none. `fit` is null only when the pinned version has no band, which
 * leaves the verdict as it was.
 */
export type AutonomousSourcingSeniorityReading = Readonly<{
  level: RoleBrainSeniorityLevel | null;
  fit: AutonomousSourcingSeniorityFit | null;
}>;

export type AutonomousSourcingSeniorityInput = Readonly<{
  band: RoleBrainSeniorityBand | null;
  /** The title of the role the person holds now, or null when there is none. */
  currentTitle: string | null;
  /**
   * Whole months of professional experience computed from work dates, or null
   * when the dates cannot say. It is compared with the band and never leaves
   * the process: it is not sent to a model and not shown as an age.
   */
  experienceMonths: number | null;
}>;

type TitleLevelSpan = Readonly<{
  min: RoleBrainSeniorityLevel;
  max: RoleBrainSeniorityLevel;
}>;

/**
 * The ladder levels a title may state, as a span, or null when it states none.
 * A title with one marker spans that one level.
 */
function readTitleLevelSpan(title: string): TitleLevelSpan | null {
  const level = readTitleSeniorityLevel(title);
  return level === null ? null : { max: level, min: level };
}

const monthsPerYear = 12;

/**
 * The person's level and fit against the band. The current title decides when
 * it carries an explicit marker: below when the whole span of levels it states
 * is under the band's lowest level, above when the whole span is over its
 * highest, and within otherwise. A title with no marker falls back to the
 * months of experience: below the band's minimum years is below, and a whole
 * number of years above its maximum is above, as the persona's own years filter
 * reads a maximum (a range to ten years takes a person with ten years and
 * eleven months). With neither, the fit is unknown. A null band assesses
 * nothing.
 */
export function readAutonomousSourcingSeniority(
  input: AutonomousSourcingSeniorityInput,
): AutonomousSourcingSeniorityReading {
  const { band } = input;
  if (band === null) return Object.freeze({ fit: null, level: null });

  const span =
    input.currentTitle === null ? null : readTitleLevelSpan(input.currentTitle);
  if (span !== null) {
    const fit =
      roleBrainSeniorityLevelRank(span.max) <
      roleBrainSeniorityLevelRank(band.levelMin)
        ? "below"
        : roleBrainSeniorityLevelRank(span.min) >
            roleBrainSeniorityLevelRank(band.levelMax)
          ? "above"
          : "within";
    return Object.freeze({ fit, level: span.min });
  }

  const months = input.experienceMonths;
  if (months === null) return Object.freeze({ fit: "unknown", level: null });
  const fit =
    months < band.yearsMin * monthsPerYear
      ? "below"
      : months >= (band.yearsMax + 1) * monthsPerYear
        ? "above"
        : "within";
  return Object.freeze({ fit, level: null });
}
