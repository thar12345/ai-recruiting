/**
 * The verdict rules of the autonomous sourcing judge. The model reads a profile
 * against the Role Brain and returns a reading for each must-have, the
 * anti-patterns it found and a verdict. Code, not the prompt, decides what that
 * answer is worth, so the rules are the same every time:
 *
 * - a `met` or `not_met` reading counts only when its evidence is an excerpt the
 *   profile really contains, and otherwise reads as `cant_tell`;
 * - any `not_met` reading, or any anti-pattern hit, is `no`;
 * - `strong` needs at least one must-have and every must-have `met`;
 * - a person below or above the Role's seniority band is `no`, whichever side
 *   of the band, and a fit that is `within`, `unknown` or absent changes nothing;
 * - the final verdict is never above the model's.
 *
 * The SQL check `private.autonomous_sourcing_judgement_is_bounded` holds the same
 * rules over what is stored, so a bug here cannot store a verdict they forbid.
 */

import type { AutonomousSourcingSeniorityFit } from "./seniority-fit.ts";

export const autonomousSourcingReadings = [
  "met",
  "not_met",
  "cant_tell",
] as const;
export type AutonomousSourcingReading =
  (typeof autonomousSourcingReadings)[number];

export const autonomousSourcingVerdicts = ["strong", "maybe", "no"] as const;
export type AutonomousSourcingVerdict =
  (typeof autonomousSourcingVerdicts)[number];

/** What the model said about one must-have, keyed by the Role Brain item. */
export type AutonomousSourcingMustHaveAnswer = Readonly<{
  stableKey: string;
  reading: AutonomousSourcingReading;
  evidence: string | null;
}>;

/** What the model said about one anti-pattern it found. */
export type AutonomousSourcingAntiPatternAnswer = Readonly<{
  stableKey: string;
  evidence: string;
}>;

/** A must-have reading as it is stored: the model's and the one code kept. */
export type AutonomousSourcingStoredReading = Readonly<{
  stableKey: string;
  modelReading: AutonomousSourcingReading;
  reading: AutonomousSourcingReading;
  evidence: string | null;
}>;

export type AutonomousSourcingStoredAntiPatternHit = Readonly<{
  stableKey: string;
  evidence: string;
}>;

export type BoundAutonomousVerdictInput = Readonly<{
  /** Every must-have stable key of the pinned Role Brain version. */
  mustHaveKeys: readonly string[];
  readings: readonly AutonomousSourcingMustHaveAnswer[];
  antiPatternHits: readonly AutonomousSourcingAntiPatternAnswer[];
  modelVerdict: AutonomousSourcingVerdict;
  /** Every text of the profile the model was given. */
  profileTexts: readonly string[];
  /**
   * Where the person sits against the seniority band of the pinned Role Brain
   * version, or null when that version has no band. The band can only lower
   * the verdict.
   */
  seniorityFit: AutonomousSourcingSeniorityFit | null;
}>;

export type BoundAutonomousVerdict = Readonly<{
  /** One reading for every must-have, in `mustHaveKeys` order. */
  readings: readonly AutonomousSourcingStoredReading[];
  /** The hits whose evidence is an excerpt of the profile. */
  antiPatternHits: readonly AutonomousSourcingStoredAntiPatternHit[];
  finalVerdict: AutonomousSourcingVerdict;
  /**
   * True when the seniority band, and nothing else, made the verdict `no`: the
   * model and the other rules would have left a higher one. A caller that
   * keeps the model's reason uses this to write one that is true.
   */
  seniorityCapped: boolean;
}>;

const minimumEvidenceCharacters = 3;

const quoteAndEllipsisPattern = /^["'“”‘’«»`.…\s]+|["'“”‘’«»`.…\s]+$/gu;

/**
 * An excerpt as it is compared: NFKC, lower case, whitespace collapsed to one
 * space, and surrounding quotes and ellipses removed. Models often wrap a quote
 * or trail it with an ellipsis, which says nothing about the profile.
 */
function normalizeExcerpt(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(quoteAndEllipsisPattern, "")
    .trim();
}

/**
 * True when the evidence is a verbatim excerpt of one text of the profile, after
 * the normalization above. A very short excerpt proves nothing, because one
 * letter appears in every profile, so it never counts. An excerpt is taken from
 * one text, never stitched together from two.
 */
export function evidenceAppearsInProfile(
  evidence: string,
  profileTexts: readonly string[],
): boolean {
  const excerpt = normalizeExcerpt(evidence);
  if ([...excerpt].length < minimumEvidenceCharacters) return false;
  return profileTexts.some((text) => normalizeExcerpt(text).includes(excerpt));
}

/** Every string a profile object holds, at any depth. Keys are not evidence. */
export function autonomousProfileTexts(profile: unknown): readonly string[] {
  const texts: string[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > 8) return;
    if (typeof value === "string") {
      if (value.length > 0) texts.push(value);
    } else if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
    } else if (typeof value === "object" && value !== null) {
      for (const entry of Object.values(value)) visit(entry, depth + 1);
    }
  };
  visit(profile, 0);
  return Object.freeze(texts);
}

const verdictRank: Readonly<Record<AutonomousSourcingVerdict, number>> =
  Object.freeze({ maybe: 1, no: 0, strong: 2 });

function lowerOf(
  left: AutonomousSourcingVerdict,
  right: AutonomousSourcingVerdict,
): AutonomousSourcingVerdict {
  return verdictRank[left] <= verdictRank[right] ? left : right;
}

/**
 * Applies the verdict rules to one model answer.
 *
 * - A must-have the model did not answer, or that was not sent, reads
 *   `cant_tell`. A `met` or `not_met` whose evidence the profile does not
 *   contain reads `cant_tell` too, and its evidence is dropped.
 * - An anti-pattern hit whose evidence the profile does not contain is dropped,
 *   and it still caps the verdict at `maybe`: a person the model doubted is never
 *   `strong`, but a hit nobody can check never hides them.
 * - With no must-have at all there is nothing to call `met`, so the verdict is
 *   at most `maybe`.
 * - A seniority fit of `below` or `above` is one cap, `no`, for both sides. The
 *   band lowers a verdict and never raises one.
 */
export function boundAutonomousVerdict(
  input: BoundAutonomousVerdictInput,
): BoundAutonomousVerdict {
  const answers = new Map<string, AutonomousSourcingMustHaveAnswer>();
  for (const answer of input.readings) {
    if (!answers.has(answer.stableKey)) answers.set(answer.stableKey, answer);
  }

  const readings: AutonomousSourcingStoredReading[] = [];
  const seenKeys = new Set<string>();
  for (const stableKey of input.mustHaveKeys) {
    if (seenKeys.has(stableKey)) continue;
    seenKeys.add(stableKey);
    const answer = answers.get(stableKey);
    const modelReading = answer?.reading ?? "cant_tell";
    const evidence = answer?.evidence?.trim() ?? null;
    const counts =
      modelReading !== "cant_tell" &&
      evidence !== null &&
      evidence.length > 0 &&
      evidenceAppearsInProfile(evidence, input.profileTexts);
    readings.push(
      Object.freeze({
        evidence: counts ? evidence : null,
        modelReading,
        reading: counts ? modelReading : "cant_tell",
        stableKey,
      }),
    );
  }

  const antiPatternHits: AutonomousSourcingStoredAntiPatternHit[] = [];
  const hitKeys = new Set<string>();
  let unverifiedHit = false;
  for (const hit of input.antiPatternHits) {
    if (hitKeys.has(hit.stableKey)) continue;
    hitKeys.add(hit.stableKey);
    const evidence = hit.evidence.trim();
    if (
      evidence.length > 0 &&
      evidenceAppearsInProfile(evidence, input.profileTexts)
    ) {
      antiPatternHits.push(
        Object.freeze({ evidence, stableKey: hit.stableKey }),
      );
    } else {
      unverifiedHit = true;
    }
  }

  let cap: AutonomousSourcingVerdict = "strong";
  if (
    readings.some((reading) => reading.reading === "not_met") ||
    antiPatternHits.length > 0
  ) {
    cap = "no";
  } else if (
    unverifiedHit ||
    readings.length === 0 ||
    readings.some((reading) => reading.reading !== "met")
  ) {
    cap = "maybe";
  }

  const withoutBand = lowerOf(input.modelVerdict, cap);
  const outsideBand =
    input.seniorityFit === "below" || input.seniorityFit === "above";
  const finalVerdict = outsideBand ? lowerOf(withoutBand, "no") : withoutBand;

  return Object.freeze({
    antiPatternHits: Object.freeze(antiPatternHits),
    finalVerdict,
    readings: Object.freeze(readings),
    seniorityCapped: finalVerdict === "no" && withoutBand !== "no",
  });
}
