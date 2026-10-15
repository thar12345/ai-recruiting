/**
 * Grounding for a drafted submission note (`architecture.md` §3.5,
 * requirements V1-TRI-9/10).
 *
 * A note goes to the client and makes claims about a person, so it carries a
 * positive obligation a reply does not: every sentence must trace to the stored
 * profile or to something the candidate wrote on the thread. It also refuses
 * any link or email address at all, any money figure and any claim to know the recipient.
 * Proper nouns the sources lack are recorded rather than refused, as campaign
 * copy records them.
 *
 * Tracing is span matching. Both sides are normalised as campaign grounding
 * normalises them and stripped of function words, leaving content words. A
 * sentence is supported when some run of `noteGroundingSpanWords` consecutive
 * content words in it appears as consecutive content words in the profile text
 * or in one candidate message. Three, because two content words ("sales
 * experience", "open role") coincide between almost any note and any profile,
 * so two would support invented sentences, while a three-word run is a quoted
 * phrase ("closed enterprise deals", "open founding roles") that still leaves
 * the model free to write its own connective wording. A sentence with fewer
 * content words than that must carry all of them as one run, and a sentence
 * with none makes no claim and needs no support. Each source is matched on its
 * own, so a run is never assembled from the end of one message and the start of
 * the next.
 */

import {
  findRecipientKnowledgePhrases,
  findUnverifiedSpans,
  normalizeGroundingText,
} from "../campaign-copy/detectors.ts";
import {
  findMoneyFigures,
  findPlainTextLinks,
  splitPlainTextSentences,
} from "./plain-text.ts";

/** Editorial labels carry no candidate assertions; all other lines still need source evidence. */
export const submissionNoteHeadingLabels = Object.freeze([
  "Why they fit",
  "Relevant experience",
  "Career progression",
  "Technical strengths",
  "Sales strengths",
  "Communication strengths",
  "Transferable strengths",
  "Candidate interest",
  "Motivation",
  "Questions to clarify",
  "Timing and availability",
  "Considerations",
] as const);

export const noteGroundingSpanWords = 3;

export type TriageSubmissionNoteSources = Readonly<{
  profileSnapshotText: string;
  /** Every inbound message on the thread, not only the latest. */
  candidateMessages: readonly string[];
  /** Role requirements inform fit and proper nouns, never establish candidate qualifications. */
  roleBrainText?: string | null;
}>;

export type TriageSubmissionNoteViolation =
  | Readonly<{ code: "unsupported_sentence"; sentence: string }>
  | Readonly<{ code: "compensation_figure"; match: string }>
  | Readonly<{ code: "link"; href: string }>
  | Readonly<{ code: "recipient_knowledge"; phrase: string }>;

export type TriageSubmissionNoteGroundingResult =
  | Readonly<{ ok: true; unverifiedProperNouns: readonly string[] }>
  | Readonly<{
      ok: false;
      violations: readonly TriageSubmissionNoteViolation[];
    }>;

const functionWords: ReadonlySet<string> = new Set([
  "a",
  "about",
  "after",
  "all",
  "also",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "been",
  "before",
  "being",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "he",
  "her",
  "hers",
  "him",
  "his",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "m",
  "me",
  "my",
  "of",
  "on",
  "or",
  "our",
  "s",
  "she",
  "so",
  "some",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "they",
  "this",
  "those",
  "to",
  "very",
  "was",
  "we",
  "were",
  "which",
  "while",
  "who",
  "will",
  "with",
  "would",
  "you",
  "your",
]);

function contentWords(text: string): readonly string[] {
  const normalized = normalizeGroundingText(text);
  if (normalized === "") return [];
  return normalized.split(" ").filter((word) => !functionWords.has(word));
}

/** Words joined with a sentinel on both ends, so a match is whole words. */
function joinedRun(words: readonly string[]): string {
  return ` ${words.join(" ")} `;
}

function sentenceIsSupported(
  sentence: string,
  sourceRuns: readonly string[],
): boolean {
  const words = contentWords(sentence);
  if (words.length === 0) return true;
  const width = Math.min(noteGroundingSpanWords, words.length);
  for (let start = 0; start + width <= words.length; start += 1) {
    const run = joinedRun(words.slice(start, start + width));
    if (sourceRuns.some((source) => source.includes(run))) return true;
  }
  return false;
}

export function groundTriageSubmissionNote(
  note: string,
  sources: TriageSubmissionNoteSources,
): TriageSubmissionNoteGroundingResult {
  const sourceTexts = [
    sources.profileSnapshotText,
    ...sources.candidateMessages,
  ];
  const sourceRuns = sourceTexts.map((text) => joinedRun(contentWords(text)));
  const normalized = normalizeGroundingText(note);
  const violations: TriageSubmissionNoteViolation[] = [];

  const claims = splitPlainTextSentences(note).filter(
    (sentence) =>
      !submissionNoteHeadingLabels.some((label) => sentence === `## ${label}`),
  );
  if (claims.length === 0)
    violations.push(
      Object.freeze({ code: "unsupported_sentence", sentence: note }),
    );
  for (const sentence of claims) {
    if (!sentenceIsSupported(sentence, sourceRuns)) {
      violations.push(
        Object.freeze({ code: "unsupported_sentence", sentence }),
      );
    }
  }
  // Nothing authorises a money figure in a note to the client, however the
  // candidate phrased their own expectations.
  for (const match of findMoneyFigures(note)) {
    violations.push(Object.freeze({ code: "compensation_figure", match }));
  }
  for (const link of findPlainTextLinks(note)) {
    violations.push(Object.freeze({ code: "link", href: link.text }));
  }
  for (const phrase of findRecipientKnowledgePhrases(normalized)) {
    violations.push(Object.freeze({ code: "recipient_knowledge", phrase }));
  }

  if (violations.length > 0) {
    return Object.freeze({ ok: false, violations: Object.freeze(violations) });
  }
  return Object.freeze({
    ok: true,
    unverifiedProperNouns: Object.freeze([
      ...findUnverifiedSpans(
        claims,
        normalizeGroundingText(
          [...sourceTexts, sources.roleBrainText ?? ""].join(" "),
        ),
      ),
    ]),
  });
}
