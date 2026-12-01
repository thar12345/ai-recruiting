/**
 * PRO-797. What every version of the learning agent's request screens the same way: the limits of one
 * request, how text is masked and cut, which texts are never sent, and the short refs the agent is
 * given. Shared by the first request builder and the persona-aware one, so the two cannot drift.
 * Nothing here is exported from the package.
 */

import { autonomousSourcingTextMentionsProtectedAttribute } from "@provena/contracts";
import {
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningNoteMaxLength,
  normalizeAutonomousSourcingLearningLine,
  redactPersonalData,
} from "@provena/domain";

/** What one request may hold, whatever the door loaded. */
export const autonomousSourcingLearningInputLimits = Object.freeze({
  brainItemLength: 1_000,
  brainItemsPerSectionMaximum: 20,
  companyNameLength: 200,
  groupLength: 40,
  lineLength: autonomousSourcingLearningLineMaxLength,
});

const inputLimits = autonomousSourcingLearningInputLimits;

/**
 * Cut to at most `maximum` characters without splitting a surrogate pair. The
 * text arrives masked and whole, so a cut can never leave half of an address or a
 * number behind to be read as something else.
 */
export function cut(value: string, maximum: number): string {
  const points = Array.from(value);
  return points.length <= maximum ? value : points.slice(0, maximum).join("");
}

/** Personal-data shapes masked over the whole text, and only then cut. */
export function masked(value: string, maximum: number): string {
  return cut(redactPersonalData(value), maximum);
}

/**
 * A note masked over its whole text and only then cut on a word boundary, so a
 * cut never leaves a half-masked address; the word the limit lands inside is
 * left out whole.
 */
export function maskedNote(note: string): string | null {
  const text = redactPersonalData(note).trim();
  if (text === "") return null;
  const points = Array.from(text);
  if (points.length <= autonomousSourcingLearningNoteMaxLength) return text;
  const head = points
    .slice(0, autonomousSourcingLearningNoteMaxLength)
    .join("");
  const wholeWords = head.replace(/\s+\S*$/u, "");
  return (wholeWords === "" ? head : wholeWords).trim();
}

export function isBlank(text: string): boolean {
  return text.trim() === "";
}

/**
 * Text that mentions a protected attribute is never sent. It is what Members and
 * an earlier model wrote about the people to find, and the agent has no use for a
 * requirement it must then not act on. Fail closed: a line that is left out of
 * the request is still kept by the door when a Member wrote it.
 */
export function sendable(text: string): boolean {
  return (
    !isBlank(text) && !autonomousSourcingTextMentionsProtectedAttribute(text)
  );
}

export function brainTexts(items: readonly string[]): readonly string[] {
  return Object.freeze(
    items
      .filter(sendable)
      .slice(0, inputLimits.brainItemsPerSectionMaximum)
      .map((item) => masked(item, inputLimits.brainItemLength)),
  );
}

export function decisionRef(number: number): string {
  return `d${String(number)}`;
}

export function lineRef(number: number): string {
  return `l${String(number)}`;
}

export function comparable(text: string): string {
  return normalizeAutonomousSourcingLearningLine(text).toLowerCase();
}

export function refNumber(ref: string): number {
  return Number(ref.slice(1));
}
