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
import { readTitleSeniorityRange } from "./seniority.ts";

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
 * the current title states, or null when it states none. A title that states a
 * span of levels records the one of the span nearest the band, so the level
 * never contradicts the fit beside it. `fit` is null only when the pinned
 * version has no band, which leaves the verdict as it was.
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
 *
 * The level stored with a title is the one of its span nearest the band: when
 * the span overlaps the band, its first level inside the band; below the band,
 * the top of the span; above it, the bottom. "Head of Engineering" (manager to
 * executive) against a director to executive band is within at director, not
 * at manager.
 */
export function readAutonomousSourcingSeniority(
  input: AutonomousSourcingSeniorityInput,
): AutonomousSourcingSeniorityReading {
  const { band } = input;
  if (band === null) return Object.freeze({ fit: null, level: null });

  const span =
    input.currentTitle === null
      ? null
      : readTitleSeniorityRange(input.currentTitle);
  if (span !== null) {
    if (
      roleBrainSeniorityLevelRank(span.max) <
      roleBrainSeniorityLevelRank(band.levelMin)
    ) {
      return Object.freeze({ fit: "below", level: span.max });
    }
    if (
      roleBrainSeniorityLevelRank(span.min) >
      roleBrainSeniorityLevelRank(band.levelMax)
    ) {
      return Object.freeze({ fit: "above", level: span.min });
    }
    const inside =
      roleBrainSeniorityLevelRank(span.min) >=
      roleBrainSeniorityLevelRank(band.levelMin)
        ? span.min
        : band.levelMin;
    return Object.freeze({
      fit: "within",
      level:
        roleBrainSeniorityLevelRank(inside) >
        roleBrainSeniorityLevelRank(band.levelMax)
          ? band.levelMax
          : inside,
    });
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
