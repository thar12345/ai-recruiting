/**
 * What a degree's text says about the level of study. A persona's education level is checked in
 * code against the degrees of a returned profile, and a profile's degree is free text ("B.Sc.",
 * "Master of Arts", "Ph.D."), so the text is read word by word against closed lists. A degree no
 * list names reads as unknown, never as a level: unknown fails a persona that sets a level.
 * Everything here is pure.
 */

import type { AutonomousSourcingRolePersonaEducationLevel } from "./role-persona.ts";

export type AutonomousSourcingDegreeLevel = Exclude<
  AutonomousSourcingRolePersonaEducationLevel,
  "none"
>;

const doctorateWords: ReadonlySet<string> = new Set([
  "phd",
  "dphil",
  "doctorate",
  "edd",
  "dba",
]);
const masterWords: ReadonlySet<string> = new Set([
  "master",
  "masters",
  "msc",
  "ms",
  "ma",
  "mba",
  "meng",
  "mphil",
  "mres",
  "llm",
  "mfa",
  "mpa",
  "mph",
]);
const bachelorWords: ReadonlySet<string> = new Set([
  "bachelor",
  "bachelors",
  "bsc",
  "bs",
  "ba",
  "beng",
  "btech",
  "bba",
  "llb",
  "bcom",
  "bfa",
]);

const levelRank: Readonly<Record<AutonomousSourcingDegreeLevel, number>> =
  Object.freeze({ bachelor: 1, doctorate: 3, master: 2 });

function degreeWords(degree: string): readonly string[] {
  return degree
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[.'’ʼ`]/gu, "")
    .split(/[^\p{L}]+/u)
    .filter((word) => word !== "");
}

/**
 * The level a degree's text names, or null when it names none. Dots and apostrophes are dropped
 * ("M.S." and "Master's" read as `ms` and `masters`), and the highest level a word names wins, so
 * "Bachelor and Master of Science" is a master's. Words that look like a level but are not on a
 * list ("MD", "JD", "Associate", "Diploma") are unknown on purpose.
 */
export function autonomousSourcingDegreeLevel(
  degree: string | null,
): AutonomousSourcingDegreeLevel | null {
  if (degree === null) return null;
  const words = degreeWords(degree);
  if (
    words.some(
      (word, index) =>
        doctorateWords.has(word) ||
        (word === "doctor" && words[index + 1] === "of"),
    )
  ) {
    return "doctorate";
  }
  if (words.some((word) => masterWords.has(word))) return "master";
  if (words.some((word) => bachelorWords.has(word))) return "bachelor";
  return null;
}

/**
 * Whether the degrees reach the level a persona requires. `none` needs nothing, so a profile with
 * no school passes it. Any other level needs one degree whose text names that level or a higher
 * one; a degree that names no level, or no degree at all, fails it.
 */
export function autonomousSourcingMeetsEducationLevel(
  degrees: readonly (string | null)[],
  required: AutonomousSourcingRolePersonaEducationLevel,
): boolean {
  if (required === "none") return true;
  const wanted = levelRank[required];
  return degrees.some((degree) => {
    const level = autonomousSourcingDegreeLevel(degree);
    return level !== null && levelRank[level] >= wanted;
  });
}
