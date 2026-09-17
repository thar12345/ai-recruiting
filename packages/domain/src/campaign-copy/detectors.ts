/**
 * The danger detectors campaign copy grounding enforces, shared with Triage's
 * reply and submission-note grounding so one sentence of recruiting copy is
 * judged the same way whichever agent wrote it. Callers own the source set and
 * the violation shape; these only find matches.
 */

/**
 * The claims copy may not make about the person reading it. Stored as ordinary
 * English and normalised alongside the copy, so punctuation and casing cannot
 * dodge one.
 */
export const recipientKnowledgePhrases = Object.freeze([
  "came across your",
  "having seen your",
  "I came across",
  "I noticed",
  "I read your",
  "I saw",
  "I see you",
  "I've been following",
  "looking at your",
  "your experience at",
  "your profile",
  "your time at",
  "your work at",
] as const);

/**
 * A currency symbol or code next to a number. Narrow on purpose: this is the
 * money scan, not a scan for every numeral, because copy that may not say
 * "three years" is copy that cannot be written.
 */
const moneyPattern =
  /(?:[$£€]\s?\d[\d,]*(?:\.\d+)?\s?[km]?)|(?:\b\d[\d,]*(?:\.\d+)?\s?[km]?\s?(?:usd|eur|gbp)\b)/giu;

/** A run of capitalised words, or a figure, as candidate unverified spans. */
const properNounPattern =
  /\p{Lu}[\p{L}\p{N}&'’.-]*(?:\s+\p{Lu}[\p{L}\p{N}&'’.-]*)*/gu;
const figurePattern = /\d[\d,]*(?:\.\d+)?%?/gu;

/**
 * Ordinary capitalised words that carry no claim. A sentence-initial word is
 * already excluded, so this catches only the ones that appear mid-sentence.
 */
const ordinaryCapitalisedWords: ReadonlySet<string> = new Set([
  "april",
  "august",
  "december",
  "february",
  "friday",
  "i",
  "january",
  "july",
  "june",
  "march",
  "may",
  "monday",
  "november",
  "october",
  "saturday",
  "september",
  "sunday",
  "thursday",
  "tuesday",
  "wednesday",
]);

/**
 * Casing, accents and punctuation removed, whitespace collapsed. Both sides of
 * every comparison go through it, so "Series-B" and "series b" are one string
 * and a near-match is a match.
 */
export function normalizeGroundingText(value: string): string {
  return value
    .normalize("NFKD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Whether already-normalised text contains a phrase once it is normalised. */
export function containsGroundingPhrase(
  normalizedHaystack: string,
  needle: string,
): boolean {
  const normalized = normalizeGroundingText(needle);
  return normalized !== "" && normalizedHaystack.includes(normalized);
}

/** The recipient-knowledge phrases present, in registry order. */
export function findRecipientKnowledgePhrases(
  normalizedText: string,
): readonly string[] {
  return recipientKnowledgePhrases.filter((phrase) =>
    containsGroundingPhrase(normalizedText, phrase),
  );
}

/**
 * Every money figure in the text that the normalised known text does not
 * already carry, in order of appearance, repeats included.
 */
export function findUnsourcedMoneyFigures(
  text: string,
  normalizedKnownText: string,
): readonly string[] {
  return [...text.matchAll(moneyPattern)]
    .map((match) => match[0])
    .filter(
      (figure) => !normalizedKnownText.includes(normalizeGroundingText(figure)),
    );
}

/** The anti-pattern texts the copy names, in the order they were given. */
export function findAntiPatternMentions(
  normalizedText: string,
  antiPatterns: readonly string[],
): readonly string[] {
  // A one- or two-character item would match almost any sentence, so it is
  // left to the reviewer rather than used to refuse every draft.
  return antiPatterns.filter(
    (antiPattern) =>
      normalizeGroundingText(antiPattern).length > 2 &&
      containsGroundingPhrase(normalizedText, antiPattern),
  );
}

/** Whether a match opens its passage, and so is capitalised by grammar alone. */
function opensSentence(passage: string, index: number): boolean {
  const preceding = passage.slice(0, index).trimEnd();
  return preceding === "" || /[.!?:]$/u.test(preceding);
}

/**
 * Proper nouns and figures the known text lacks, first appearance only.
 *
 * Passages are kept apart rather than joined so a capitalised word that opens a
 * passage is recognised as sentence-initial rather than as a proper noun.
 */
export function findUnverifiedSpans(
  passages: readonly string[],
  normalizedKnownText: string,
): readonly string[] {
  const spans: string[] = [];
  const seen = new Set<string>();

  for (const passage of passages) {
    const candidates = [
      ...passage.matchAll(properNounPattern),
      ...passage.matchAll(figurePattern),
    ];
    for (const candidate of candidates) {
      const raw = candidate[0].replace(/[.\s]+$/u, "");
      const index = candidate.index ?? 0;
      const normalized = normalizeGroundingText(raw);
      if (normalized === "" || normalizedKnownText.includes(normalized)) {
        continue;
      }
      const isFigure = /^\d/u.test(raw);
      if (!isFigure && opensSentence(passage, index)) continue;
      if (!isFigure && !raw.includes(" ")) {
        if (ordinaryCapitalisedWords.has(normalized)) continue;
      }
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      spans.push(raw);
    }
  }

  return spans;
}
