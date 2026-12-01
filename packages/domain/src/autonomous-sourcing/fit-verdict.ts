/**
 * The rules that turn the fit judge's answer for one profile into a verdict.
 * The model reads the profile against the Role Brain and answers for every
 * must-have and nice-to-have, names the anti-patterns it found and gives a
 * verdict. Code, not the prompt, decides what that answer is worth, so the
 * rules are the same every time:
 *
 * - a `met` or `not_met` reading counts only when it has at least one quote and
 *   every quote is a verbatim excerpt of the profile that the protected
 *   attribute screen does not flag; otherwise it reads `cant_tell`;
 * - a must-have the model infers from facts on the profile counts only with the
 *   one line saying what it inferred;
 * - silence is not a miss: a `not_met` needs a quote, and one whose inference
 *   line only says the profile does not mention something reads `cant_tell`;
 * - any final `not_met`, or any verified anti-pattern hit, is `no`; `strong`
 *   needs at least one must-have and every must-have `met`; anything else is at
 *   most `maybe`;
 * - a person below or above the Role's seniority band is `no`;
 * - the final verdict is the lower of the model's and the cap, so code never
 *   raises a verdict;
 * - `fitRank` counts the nice-to-haves finally `met` and never changes a
 *   verdict;
 * - a reason, still-to-check line or inference that the screen flags makes the
 *   whole answer invalid.
 *
 * The screen lives in the contracts package, so it is passed in as a predicate.
 * `fit-verdict.vectors.json` pins every rule: the domain test runs it with a
 * stub screen and the contracts test with the real one, and its `bounds` cases
 * are the rules the stored judgement must satisfy, which the SQL bound check
 * mirrors.
 */

import type { AutonomousSourcingSeniorityFit } from "./seniority-fit.ts";
import {
  autonomousSourcingReadings,
  autonomousSourcingVerdicts,
  evidenceAppearsInProfile,
  type AutonomousSourcingReading,
  type AutonomousSourcingVerdict,
} from "./verdict.ts";

export const autonomousSourcingFitBases = ["stated", "inferred"] as const;
export type AutonomousSourcingFitBasis =
  (typeof autonomousSourcingFitBases)[number];

export const autonomousSourcingFitConfidences = [
  "high",
  "medium",
  "low",
] as const;
export type AutonomousSourcingFitConfidence =
  (typeof autonomousSourcingFitConfidences)[number];

/**
 * Why an answer was not kept. When several apply, `protected_attribute` wins,
 * then `must_have_coverage`, `nice_to_have_coverage` and `unknown_anti_pattern`.
 */
export const autonomousSourcingFitJudgeInvalidReasons = [
  "output_invalid",
  "must_have_coverage",
  "nice_to_have_coverage",
  "unknown_anti_pattern",
  "protected_attribute",
] as const;
export type AutonomousSourcingFitJudgeInvalidReason =
  (typeof autonomousSourcingFitJudgeInvalidReasons)[number];

export const autonomousSourcingFitRejectionCodes = [
  "output_invalid",
  "missing_answer",
  "duplicate_answer",
  "unknown_id",
  "protected_reason",
  "protected_still_to_check",
  "protected_inference",
  "quote_not_on_profile",
  "quote_protected",
  "reading_without_quote",
  "inference_missing",
  "not_met_from_silence",
] as const;
export type AutonomousSourcingFitRejectionCode =
  (typeof autonomousSourcingFitRejectionCodes)[number];

export const autonomousSourcingFitRejectionSections = [
  "answer",
  "must_have",
  "nice_to_have",
  "anti_pattern",
] as const;
export type AutonomousSourcingFitRejectionSection =
  (typeof autonomousSourcingFitRejectionSections)[number];

/**
 * What code rejected, by code and id only. It never holds profile text or a
 * quote, because a repair request is stored, logged and sent back to the model
 * as untrusted input. `quote` is the 1-based index of the quote in the answer.
 */
export type AutonomousSourcingFitRejection = Readonly<{
  code: AutonomousSourcingFitRejectionCode;
  section: AutonomousSourcingFitRejectionSection;
  id: string | null;
  quote: number | null;
}>;

/**
 * The phrases that make a `not_met` inference line a statement of silence. The
 * match is case-insensitive and word-bounded. Code cannot tell whether a quote
 * contradicts a must-have, so this list and the quote requirement are what keep
 * "the profile does not say" from becoming "the person does not have it".
 */
export const autonomousSourcingFitAbsencePhrases = Object.freeze([
  "does not mention",
  "doesn't mention",
  "no mention",
  "not mentioned",
  "does not say",
  "doesn't say",
  "does not list",
  "doesn't list",
  "not listed",
  "no evidence",
  "no indication",
  "silent on",
  "absent",
] as const);

export type AutonomousSourcingFitMustHaveAnswer = Readonly<{
  id: string;
  reading: AutonomousSourcingReading;
  basis: AutonomousSourcingFitBasis;
  quotes: readonly string[];
  inference: string | null;
}>;

export type AutonomousSourcingFitNiceToHaveAnswer = Readonly<{
  id: string;
  reading: AutonomousSourcingReading;
  quotes: readonly string[];
}>;

export type AutonomousSourcingFitAntiPatternAnswer = Readonly<{
  id: string;
  quotes: readonly string[];
}>;

/** The answer for one profile, as the strict output schema describes it. */
export type AutonomousSourcingFitJudgeAnswer = Readonly<{
  mustHaves: readonly AutonomousSourcingFitMustHaveAnswer[];
  niceToHaves: readonly AutonomousSourcingFitNiceToHaveAnswer[];
  antiPatterns: readonly AutonomousSourcingFitAntiPatternAnswer[];
  verdict: AutonomousSourcingVerdict;
  reason: string;
  stillToCheck: string;
  confidence: AutonomousSourcingFitConfidence;
}>;

/** The ids the model was shown. Opaque: the caller maps them to stable keys. */
export type AutonomousSourcingFitJudgeBrief = Readonly<{
  mustHaveIds: readonly string[];
  niceToHaveIds: readonly string[];
  antiPatternIds: readonly string[];
}>;

export type ResolveAutonomousSourcingFitAnswerInput = Readonly<{
  brief: AutonomousSourcingFitJudgeBrief;
  answer: AutonomousSourcingFitJudgeAnswer;
  /** Every text of the profile the model was given. */
  profileTexts: readonly string[];
  /** Where the person sits against the seniority band, or null with no band. */
  seniorityFit: AutonomousSourcingSeniorityFit | null;
  /** The protected attribute screen. True means the text is flagged. */
  mentionsProtectedAttribute: (text: string) => boolean;
}>;

/** A must-have reading as it is stored: the model's and the one code kept. */
export type AutonomousSourcingFitMustHaveReading = Readonly<{
  id: string;
  modelReading: AutonomousSourcingReading;
  reading: AutonomousSourcingReading;
  basis: AutonomousSourcingFitBasis;
  /** The valid quotes only. */
  quotes: readonly string[];
  /** Kept only when the basis is `inferred`. */
  inference: string | null;
}>;

export type AutonomousSourcingFitNiceToHaveReading = Readonly<{
  id: string;
  modelReading: AutonomousSourcingReading;
  reading: AutonomousSourcingReading;
  /** The valid quotes only. */
  quotes: readonly string[];
}>;

/** An anti-pattern hit whose every quote is a valid excerpt of the profile. */
export type AutonomousSourcingFitAntiPatternHit = Readonly<{
  id: string;
  quotes: readonly string[];
}>;

export type AutonomousSourcingFitResolution =
  | Readonly<{
      outcome: "judged";
      modelVerdict: AutonomousSourcingVerdict;
      finalVerdict: AutonomousSourcingVerdict;
      /**
       * True when the seniority band, and nothing else, made the verdict `no`.
       * A caller that keeps the model's reason uses this to write a true one.
       */
      seniorityCapped: boolean;
      /** One reading for every must-have, in brief order. */
      mustHaves: readonly AutonomousSourcingFitMustHaveReading[];
      /** One reading for every nice-to-have, in brief order. */
      niceToHaves: readonly AutonomousSourcingFitNiceToHaveReading[];
      antiPatternHits: readonly AutonomousSourcingFitAntiPatternHit[];
      /** The number of nice-to-haves finally `met`. */
      fitRank: number;
      reason: string;
      stillToCheck: string;
      confidence: AutonomousSourcingFitConfidence;
      /** What code lowered or dropped, for the repair turn. */
      rejections: readonly AutonomousSourcingFitRejection[];
    }>
  | Readonly<{
      outcome: "invalid";
      invalidReason: AutonomousSourcingFitJudgeInvalidReason;
      rejections: readonly AutonomousSourcingFitRejection[];
    }>;

export type AutonomousSourcingFitRepairRequest = Readonly<{
  rejections: readonly AutonomousSourcingFitRejection[];
}>;

const verdictRank: Readonly<Record<AutonomousSourcingVerdict, number>> =
  Object.freeze({ maybe: 1, no: 0, strong: 2 });

function lowerOf(
  left: AutonomousSourcingVerdict,
  right: AutonomousSourcingVerdict,
): AutonomousSourcingVerdict {
  return verdictRank[left] <= verdictRank[right] ? left : right;
}

// Unicode-aware word edges, as the protected attribute screen uses.
const wordStart = String.raw`(?<![\p{L}\p{N}_])`;
const wordEnd = String.raw`(?![\p{L}\p{N}_])`;

const absencePattern = new RegExp(
  `${wordStart}(?:${autonomousSourcingFitAbsencePhrases
    .map((phrase) => phrase.replace(/ /gu, String.raw`\s+`))
    .join("|")})${wordEnd}`,
  "u",
);

function statesAbsence(inference: string): boolean {
  return absencePattern.test(
    inference.normalize("NFKC").toLowerCase().replace(/[‘’]/gu, "'"),
  );
}

function reject(
  code: AutonomousSourcingFitRejectionCode,
  section: AutonomousSourcingFitRejectionSection,
  id: string | null,
  quote: number | null = null,
): AutonomousSourcingFitRejection {
  return Object.freeze({ code, id, quote, section });
}

/** The first entry for each id, the ids that repeat and the ids not in the brief. */
function groupById<T extends Readonly<{ id: string }>>(
  entries: readonly T[],
  knownIds: ReadonlySet<string>,
): Readonly<{
  first: ReadonlyMap<string, T>;
  repeated: ReadonlySet<string>;
  unknown: readonly string[];
}> {
  const first = new Map<string, T>();
  const repeated = new Set<string>();
  const unknown: string[] = [];
  for (const entry of entries) {
    if (first.has(entry.id)) {
      repeated.add(entry.id);
      continue;
    }
    first.set(entry.id, entry);
    if (!knownIds.has(entry.id)) unknown.push(entry.id);
  }
  return { first, repeated, unknown };
}

type QuoteCheck = Readonly<{
  /** The quotes that are valid evidence. */
  valid: readonly string[];
  problems: readonly AutonomousSourcingFitRejection[];
}>;

function checkQuotes(
  quotes: readonly string[],
  section: AutonomousSourcingFitRejectionSection,
  id: string,
  input: ResolveAutonomousSourcingFitAnswerInput,
): QuoteCheck {
  const valid: string[] = [];
  const problems: AutonomousSourcingFitRejection[] = [];
  quotes.forEach((quote, index) => {
    if (!evidenceAppearsInProfile(quote, input.profileTexts)) {
      problems.push(reject("quote_not_on_profile", section, id, index + 1));
    } else if (input.mentionsProtectedAttribute(quote)) {
      problems.push(reject("quote_protected", section, id, index + 1));
    } else {
      valid.push(quote);
    }
  });
  return { problems, valid };
}

/**
 * Applies the fit rules to one answer. See the module comment for the rules.
 *
 * - An answer that does not cover the brief exactly once, names an anti-pattern
 *   the brief does not have, or has a protected reason, still-to-check line or
 *   inference is `invalid`. Its rejections still list every problem found, so
 *   one repair turn can fix them together.
 * - A reading with a quote problem, a missing inference or a statement of
 *   silence reads `cant_tell`, keeps the model's reading beside it and keeps
 *   only its valid quotes. A `cant_tell` model reading relies on no quote, so
 *   its quotes are filtered and never rejected.
 * - An anti-pattern hit with any invalid quote is dropped and still caps the
 *   verdict at `maybe`: a person the model doubted is never `strong`, but a
 *   hit nobody can check never hides them. A repeated anti-pattern id keeps the
 *   first.
 */
export function resolveAutonomousSourcingFitAnswer(
  input: ResolveAutonomousSourcingFitAnswerInput,
): AutonomousSourcingFitResolution {
  const { answer } = input;
  const mustHaveIds = [...new Set(input.brief.mustHaveIds)];
  const niceToHaveIds = [...new Set(input.brief.niceToHaveIds)];
  const antiPatternIds = new Set(input.brief.antiPatternIds);

  const answerLevel: AutonomousSourcingFitRejection[] = [];
  if (input.mentionsProtectedAttribute(answer.reason)) {
    answerLevel.push(reject("protected_reason", "answer", null));
  }
  if (input.mentionsProtectedAttribute(answer.stillToCheck)) {
    answerLevel.push(reject("protected_still_to_check", "answer", null));
  }

  const mustHaveGroups = groupById(answer.mustHaves, new Set(mustHaveIds));
  const niceToHaveGroups = groupById(
    answer.niceToHaves,
    new Set(niceToHaveIds),
  );

  let protectedAnswer = answerLevel.length > 0;
  let mustHaveCoverageBroken = false;
  let niceToHaveCoverageBroken = false;
  let unknownAntiPattern = false;

  const mustHaveRejections: AutonomousSourcingFitRejection[] = [];
  const mustHaves: AutonomousSourcingFitMustHaveReading[] = [];
  for (const id of mustHaveIds) {
    const entry = mustHaveGroups.first.get(id);
    if (entry === undefined) {
      mustHaveCoverageBroken = true;
      mustHaveRejections.push(reject("missing_answer", "must_have", id));
      continue;
    }
    if (mustHaveGroups.repeated.has(id)) {
      mustHaveCoverageBroken = true;
      mustHaveRejections.push(reject("duplicate_answer", "must_have", id));
    }
    const { valid, problems } = checkQuotes(
      entry.quotes,
      "must_have",
      id,
      input,
    );
    const inference = entry.inference?.trim() ?? "";
    const inferenceProtected =
      inference.length > 0 && input.mentionsProtectedAttribute(inference);
    if (inferenceProtected) {
      protectedAnswer = true;
      mustHaveRejections.push(reject("protected_inference", "must_have", id));
    }
    const relied = entry.reading !== "cant_tell";
    const reliedProblems: AutonomousSourcingFitRejection[] = [];
    if (relied) {
      if (entry.quotes.length === 0) {
        reliedProblems.push(reject("reading_without_quote", "must_have", id));
      }
      reliedProblems.push(...problems);
      if (entry.basis === "inferred" && inference.length === 0) {
        reliedProblems.push(reject("inference_missing", "must_have", id));
      }
      if (
        entry.reading === "not_met" &&
        entry.basis === "inferred" &&
        inference.length > 0 &&
        statesAbsence(inference)
      ) {
        reliedProblems.push(reject("not_met_from_silence", "must_have", id));
      }
    }
    mustHaveRejections.push(...reliedProblems);
    mustHaves.push(
      Object.freeze({
        basis: entry.basis,
        id,
        inference:
          entry.basis === "inferred" && inference.length > 0 ? inference : null,
        modelReading: entry.reading,
        quotes: Object.freeze(valid),
        reading: reliedProblems.length === 0 ? entry.reading : "cant_tell",
      }),
    );
  }
  for (const id of mustHaveGroups.unknown) {
    mustHaveCoverageBroken = true;
    mustHaveRejections.push(reject("unknown_id", "must_have", id));
  }

  const niceToHaveRejections: AutonomousSourcingFitRejection[] = [];
  const niceToHaves: AutonomousSourcingFitNiceToHaveReading[] = [];
  for (const id of niceToHaveIds) {
    const entry = niceToHaveGroups.first.get(id);
    if (entry === undefined) {
      niceToHaveCoverageBroken = true;
      niceToHaveRejections.push(reject("missing_answer", "nice_to_have", id));
      continue;
    }
    if (niceToHaveGroups.repeated.has(id)) {
      niceToHaveCoverageBroken = true;
      niceToHaveRejections.push(reject("duplicate_answer", "nice_to_have", id));
    }
    const { valid, problems } = checkQuotes(
      entry.quotes,
      "nice_to_have",
      id,
      input,
    );
    const reliedProblems: AutonomousSourcingFitRejection[] = [];
    if (entry.reading !== "cant_tell") {
      if (entry.quotes.length === 0) {
        reliedProblems.push(
          reject("reading_without_quote", "nice_to_have", id),
        );
      }
      reliedProblems.push(...problems);
    }
    niceToHaveRejections.push(...reliedProblems);
    niceToHaves.push(
      Object.freeze({
        id,
        modelReading: entry.reading,
        quotes: Object.freeze(valid),
        reading: reliedProblems.length === 0 ? entry.reading : "cant_tell",
      }),
    );
  }
  for (const id of niceToHaveGroups.unknown) {
    niceToHaveCoverageBroken = true;
    niceToHaveRejections.push(reject("unknown_id", "nice_to_have", id));
  }

  const antiPatternRejections: AutonomousSourcingFitRejection[] = [];
  const antiPatternHits: AutonomousSourcingFitAntiPatternHit[] = [];
  const seenAntiPatterns = new Set<string>();
  let unverifiedHit = false;
  for (const entry of answer.antiPatterns) {
    if (seenAntiPatterns.has(entry.id)) continue;
    seenAntiPatterns.add(entry.id);
    if (!antiPatternIds.has(entry.id)) {
      unknownAntiPattern = true;
      antiPatternRejections.push(
        reject("unknown_id", "anti_pattern", entry.id),
      );
      continue;
    }
    const { valid, problems } = checkQuotes(
      entry.quotes,
      "anti_pattern",
      entry.id,
      input,
    );
    if (entry.quotes.length === 0) {
      unverifiedHit = true;
      antiPatternRejections.push(
        reject("reading_without_quote", "anti_pattern", entry.id),
      );
    } else if (problems.length > 0) {
      unverifiedHit = true;
      antiPatternRejections.push(...problems);
    } else {
      antiPatternHits.push(
        Object.freeze({ id: entry.id, quotes: Object.freeze(valid) }),
      );
    }
  }

  const rejections = Object.freeze([
    ...answerLevel,
    ...mustHaveRejections,
    ...niceToHaveRejections,
    ...antiPatternRejections,
  ]);

  const invalidReason = protectedAnswer
    ? "protected_attribute"
    : mustHaveCoverageBroken
      ? "must_have_coverage"
      : niceToHaveCoverageBroken
        ? "nice_to_have_coverage"
        : unknownAntiPattern
          ? "unknown_anti_pattern"
          : null;
  if (invalidReason !== null) {
    return Object.freeze({
      invalidReason,
      outcome: "invalid",
      rejections,
    });
  }

  let cap: AutonomousSourcingVerdict = "strong";
  if (
    mustHaves.some((reading) => reading.reading === "not_met") ||
    antiPatternHits.length > 0
  ) {
    cap = "no";
  } else if (
    unverifiedHit ||
    mustHaves.length === 0 ||
    mustHaves.some((reading) => reading.reading !== "met")
  ) {
    cap = "maybe";
  }

  const withoutBand = lowerOf(answer.verdict, cap);
  const outsideBand =
    input.seniorityFit === "below" || input.seniorityFit === "above";
  const finalVerdict: AutonomousSourcingVerdict = outsideBand
    ? "no"
    : withoutBand;

  return Object.freeze({
    antiPatternHits: Object.freeze(antiPatternHits),
    confidence: answer.confidence,
    finalVerdict,
    fitRank: niceToHaves.filter((reading) => reading.reading === "met").length,
    modelVerdict: answer.verdict,
    mustHaves: Object.freeze(mustHaves),
    niceToHaves: Object.freeze(niceToHaves),
    outcome: "judged",
    reason: answer.reason,
    rejections,
    seniorityCapped: finalVerdict === "no" && withoutBand !== "no",
    stillToCheck: answer.stillToCheck,
  });
}

/**
 * What the model is told about the answer code could not use as it stands, or
 * null when there is nothing to repair or the answer should be retried from
 * scratch instead: a protected answer or output that failed the schema is not
 * repaired. It holds codes and ids only, never profile text or a quote.
 */
export function autonomousSourcingFitRepairRequest(
  resolution: AutonomousSourcingFitResolution,
): AutonomousSourcingFitRepairRequest | null {
  if (resolution.rejections.length === 0) return null;
  if (
    resolution.outcome === "invalid" &&
    (resolution.invalidReason === "protected_attribute" ||
      resolution.invalidReason === "output_invalid")
  ) {
    return null;
  }
  return Object.freeze({ rejections: resolution.rejections });
}

export type AutonomousSourcingFitStoredMustHave = Readonly<{
  key: string;
  modelReading: AutonomousSourcingReading;
  reading: AutonomousSourcingReading;
  basis: AutonomousSourcingFitBasis;
  quotes: readonly string[];
  inference: string | null;
}>;

export type AutonomousSourcingFitStoredNiceToHave = Readonly<{
  key: string;
  modelReading: AutonomousSourcingReading;
  reading: AutonomousSourcingReading;
  quotes: readonly string[];
}>;

export type AutonomousSourcingFitStoredAntiPatternHit = Readonly<{
  key: string;
  quotes: readonly string[];
}>;

/** A judgement as it is stored, keyed by Role Brain stable keys. */
export type AutonomousSourcingFitStoredJudgement = Readonly<{
  mustHaves: readonly AutonomousSourcingFitStoredMustHave[];
  niceToHaves: readonly AutonomousSourcingFitStoredNiceToHave[];
  antiPatternHits: readonly AutonomousSourcingFitStoredAntiPatternHit[];
  modelVerdict: AutonomousSourcingVerdict;
  finalVerdict: AutonomousSourcingVerdict;
  seniorityFit: AutonomousSourcingSeniorityFit | null;
  fitRank: number;
  confidence: AutonomousSourcingFitConfidence;
}>;

const storedKeyLength = 200;
const storedQuoteLength = 300;
const storedQuotesMaximum = 3;
const seniorityFitValues: readonly string[] = [
  "below",
  "within",
  "above",
  "unknown",
];

function isOneOf(values: readonly string[], value: unknown): boolean {
  return typeof value === "string" && values.includes(value);
}

function keysAreValid(keys: readonly string[]): boolean {
  return (
    new Set(keys).size === keys.length &&
    keys.every((key) => key.length >= 1 && key.length <= storedKeyLength)
  );
}

function quotesAreValid(quotes: readonly string[], minimum: number): boolean {
  return (
    quotes.length >= minimum &&
    quotes.length <= storedQuotesMaximum &&
    quotes.every(
      (quote) => quote.length >= 1 && quote.length <= storedQuoteLength,
    )
  );
}

function readingIsBounded(
  modelReading: AutonomousSourcingReading,
  reading: AutonomousSourcingReading,
  quotes: readonly string[],
): boolean {
  if (reading !== modelReading && reading !== "cant_tell") return false;
  return reading === "cant_tell" || quotes.length >= 1;
}

/**
 * True only when a stored judgement could have come from the rules above. The
 * SQL bound check holds the same rules, so a bug in the code that stores a
 * judgement cannot store a verdict the rules forbid. It cannot check that a
 * quote is on the profile, because the stored row does not hold the profile.
 */
export function isAutonomousSourcingFitJudgementBounded(
  stored: AutonomousSourcingFitStoredJudgement,
): boolean {
  if (
    !isOneOf(autonomousSourcingVerdicts, stored.modelVerdict) ||
    !isOneOf(autonomousSourcingVerdicts, stored.finalVerdict) ||
    !isOneOf(autonomousSourcingFitConfidences, stored.confidence) ||
    (stored.seniorityFit !== null &&
      !isOneOf(seniorityFitValues, stored.seniorityFit))
  ) {
    return false;
  }
  if (
    !keysAreValid(stored.mustHaves.map((entry) => entry.key)) ||
    !keysAreValid(stored.niceToHaves.map((entry) => entry.key)) ||
    !keysAreValid(stored.antiPatternHits.map((entry) => entry.key))
  ) {
    return false;
  }

  for (const entry of stored.mustHaves) {
    if (
      !isOneOf(autonomousSourcingReadings, entry.modelReading) ||
      !isOneOf(autonomousSourcingReadings, entry.reading) ||
      !isOneOf(autonomousSourcingFitBases, entry.basis) ||
      !quotesAreValid(entry.quotes, 0) ||
      !readingIsBounded(entry.modelReading, entry.reading, entry.quotes)
    ) {
      return false;
    }
    if (
      entry.basis === "inferred" &&
      entry.reading !== "cant_tell" &&
      (entry.inference === null || entry.inference.trim().length === 0)
    ) {
      return false;
    }
  }
  for (const entry of stored.niceToHaves) {
    if (
      !isOneOf(autonomousSourcingReadings, entry.modelReading) ||
      !isOneOf(autonomousSourcingReadings, entry.reading) ||
      !quotesAreValid(entry.quotes, 0) ||
      !readingIsBounded(entry.modelReading, entry.reading, entry.quotes)
    ) {
      return false;
    }
  }
  for (const hit of stored.antiPatternHits) {
    if (!quotesAreValid(hit.quotes, 1)) return false;
  }

  if (verdictRank[stored.finalVerdict] > verdictRank[stored.modelVerdict]) {
    return false;
  }
  if (
    (stored.mustHaves.some((entry) => entry.reading === "not_met") ||
      stored.antiPatternHits.length > 0) &&
    stored.finalVerdict !== "no"
  ) {
    return false;
  }
  if (
    stored.finalVerdict === "strong" &&
    (stored.mustHaves.length === 0 ||
      stored.mustHaves.some((entry) => entry.reading !== "met"))
  ) {
    return false;
  }
  if (
    (stored.seniorityFit === "below" || stored.seniorityFit === "above") &&
    stored.finalVerdict !== "no"
  ) {
    return false;
  }
  return (
    stored.fitRank ===
    stored.niceToHaves.filter((entry) => entry.reading === "met").length
  );
}
