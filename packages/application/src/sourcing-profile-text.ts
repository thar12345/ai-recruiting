/**
 * The narrative text of an Exa people result, reduced to what the profile judge
 * may read. Exa returns markdown that opens with a heading holding the person's
 * name, then sections such as About, Experience, Education, Social and
 * Recommendations. Only About and Experience are kept, in that order, and the
 * text is scrubbed before it is stored so that the stored profile never holds
 * the person's name, a gendered pronoun, a link, an email address or a
 * graduation statement.
 *
 * Age and gender rules run in code and are never model inputs, and the judge's
 * projection is identity stripped (`toModelPreviewSample`); this keeps both
 * true for the text as far as is practical without a model in the loop. Text
 * can still say things this cannot recognise (see the unit tests for the
 * boundary). A result with no text, or text with neither section, yields null:
 * a profile without text is complete and is never refused for it.
 *
 * Pure and deterministic: no clock, no fetch, no database.
 */

export const sourcingProfileTextMaximumLength = 4_000;

/** About is read first and capped so a long one cannot crowd Experience out,
 * where the evidence for what a person did day to day usually lives. */
const aboutMaximumLength = 1_500;

type KeptSection = "about" | "experience";

const sectionHeadingPattern = /^(#{1,6})[ \t]+(.+?)[ \t#]*$/u;

/** The bodies of the About and Experience sections of a markdown profile, each
 * under its own heading line; everything else in the markdown is dropped. */
export function extractSourcingProfileTextSections(
  markdown: string,
): Readonly<Record<KeptSection, string>> | null {
  const bodies: Record<KeptSection, string[]> = { about: [], experience: [] };
  const seen = new Set<KeptSection>();
  let current: KeptSection | null = null;
  for (const line of markdown.split(/\r\n|\r|\n/u)) {
    const heading = sectionHeadingPattern.exec(line);
    if (heading !== null && heading[1]!.length <= 2) {
      const title = heading[2]!.trim().toLowerCase();
      current =
        heading[1]!.length === 2 &&
        (title === "about" || title === "experience") &&
        !seen.has(title)
          ? title
          : null;
      if (current !== null) seen.add(current);
      continue;
    }
    if (current !== null) bodies[current].push(line);
  }
  const about = bodies.about.join("\n").trim();
  const experience = bodies.experience.join("\n").trim();
  return about === "" && experience === ""
    ? null
    : Object.freeze({ about, experience });
}

// ---------------------------------------------------------------------------
// Scrubbing
// ---------------------------------------------------------------------------

const controlCharacters =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu;
const invisibleCharacters = /[​-‏‪-‮⁠-⁤﻿]/gu;
const loneSurrogates =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu;
const imageLink = /!\[([^\]]{0,300})\]\([^)]{0,2000}\)/gu;
const markdownLink = /\[([^\]]{0,300})\]\([^)]{0,2000}\)/gu;
const autolink = /<(?:https?:\/\/|www\.)[^>\s]*>/giu;
const bareUrl = /\b(?:https?:\/\/|www\.)[^\s<>)\]]*[^\s<>)\].,;:!?]/giu;
/** A domain followed by a path, as in a profile link written without its
 * scheme; a bare company domain such as "example.com" is ordinary text. */
const schemelessUrl =
  /(?<![a-z0-9.-])(?:[a-z0-9-]+\.)+(?:com|org|net|io|co|ai|dev|app|us|uk)\/[^\s<>)\]]*[^\s<>)\].,;:!?]/giu;
// Anchored at the start of a token, so one long run of word characters is
// scanned once rather than from every position.
const emailAddress =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;

const pronounPair =
  /\(?\b(?:he|she|they)[ \t]*\/[ \t]*(?:him|her|them)(?:[ \t]*\/[ \t]*(?:his|hers|their|theirs))?\b\)?/giu;

const neutralPronounForms: Readonly<Record<string, string>> = Object.freeze({
  he: "they",
  she: "they",
  him: "them",
  himself: "themselves",
  herself: "themselves",
  hers: "theirs",
});

function matchCase(original: string, replacement: string): string {
  return original[0] !== undefined && original[0] === original[0].toUpperCase()
    ? replacement.charAt(0).toUpperCase() + replacement.slice(1)
    : replacement;
}

/** Subject pronouns before a contraction ("she's been promoted") become the
 * subject itself, since "they's" is neither neutral nor English. */
const contractedSubject = /\b(he|she)(?=['\u2019](?:s|d|ll|ve)\b)/giu;
const gendered = /\b(he|she|him|himself|herself|hers|his|her)\b/giu;

function neutralizePronouns(text: string): string {
  const withoutPairs = text
    .replace(pronounPair, "")
    .replace(/\([ \t]*\)/gu, "")
    .replace(contractedSubject, (word) => matchCase(word, "this person"));
  return withoutPairs.replace(
    gendered,
    (word: string, _group: string, offset: number, whole: string) => {
      const lower = word.toLowerCase();
      const fixed = neutralPronounForms[lower];
      if (fixed !== undefined) return matchCase(word, fixed);
      // "his" and "her" are possessive before a word ("her team") and object
      // or standalone otherwise ("promoted her").
      const beforeWord = /^[ \t]*\p{L}/u.test(
        whole.slice(offset + word.length),
      );
      return matchCase(
        word,
        beforeWord ? "their" : lower === "his" ? "theirs" : "them",
      );
    },
  );
}

function escapeForPattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function nameTerms(
  names: Readonly<{
    firstName: string | null;
    fullName: string | null;
    lastName: string | null;
  }>,
): readonly string[] {
  const terms = new Set<string>();
  const add = (value: string | null, minimum: number) => {
    const trimmed = value?.replace(/\s+/gu, " ").trim() ?? "";
    if (trimmed.length >= minimum) terms.add(trimmed);
  };
  add(names.fullName, 2);
  add(names.firstName, 2);
  add(names.lastName, 2);
  for (const token of (names.fullName ?? "").split(/\s+/u)) {
    add(token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""), 3);
  }
  return Object.freeze(
    [...terms].sort((left, right) => right.length - left.length),
  );
}

function replaceNames(text: string, terms: readonly string[]): string {
  let scrubbed = text;
  for (const term of terms) {
    const flexible = escapeForPattern(term).replace(/ /gu, "\\s+");
    scrubbed = scrubbed.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${flexible}(?![\\p{L}\\p{N}])`, "giu"),
      "this person",
    );
  }
  return scrubbed;
}

const graduationWords =
  /\b(?:graduat\w*|class of|alumn\w*|matriculat\w*|commencement)\b/iu;
const fourDigitYear = /\b(?:19[5-9]\d|20[0-3]\d)\b/u;

/** A sentence that says when someone graduated tells a reader about how old
 * they are, so it is dropped whole. Sentences are cut at a full stop followed
 * by a space, so a year in an unrelated sentence is kept. */
function dropGraduationSentences(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .split(/(?<=[.!?])\s+/u)
        .filter(
          (sentence) =>
            !(graduationWords.test(sentence) && fourDigitYear.test(sentence)),
        )
        .join(" "),
    )
    .join("\n");
}

/** Removes everything a judge should not read from a profile's narrative text.
 * The names are the person's own, as the provider gave them. */
export function scrubSourcingProfileText(
  text: string,
  names: Readonly<{
    firstName: string | null;
    fullName: string | null;
    lastName: string | null;
  }>,
): string {
  const cleaned = text
    .replace(loneSurrogates, "")
    .replace(controlCharacters, "")
    .replace(invisibleCharacters, "")
    .replace(/\t/gu, " ")
    .replace(imageLink, "$1")
    .replace(markdownLink, "$1")
    .replace(autolink, "")
    .replace(bareUrl, "")
    .replace(schemelessUrl, "")
    .replace(emailAddress, "");
  const unnamed = replaceNames(cleaned, nameTerms(names));
  return dropGraduationSentences(neutralizePronouns(unnamed))
    .replace(/[ ]{2,}/gu, " ")
    .replace(/[ ]+([,.;:!?)])/gu, "$1")
    .replace(/[ ]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function cutAtWhitespace(text: string, maximum: number): string {
  if (text.length <= maximum) return text;
  const slice = text.slice(0, maximum);
  if (/\s/u.test(text.charAt(maximum))) return slice.trimEnd();
  const boundary = slice.search(/\s\S*$/u);
  const cut = boundary > 0 ? slice.slice(0, boundary) : slice;
  // A cut that landed inside a surrogate pair would leave half a character.
  return cut.replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
}

/**
 * The stored `profileText` for one Exa result: its About and Experience
 * sections, scrubbed, cut at a whitespace boundary at 4,000 characters in all.
 * Null when the result has no text, no recognisable section, or nothing left
 * once scrubbed.
 */
export function sourcingProfileTextFromExaMarkdown(
  markdown: string | null | undefined,
  names: Readonly<{
    firstName: string | null;
    fullName: string | null;
    lastName: string | null;
  }>,
): string | null {
  if (typeof markdown !== "string" || markdown.trim() === "") return null;
  const sections = extractSourcingProfileTextSections(markdown);
  if (sections === null) return null;
  const about = cutAtWhitespace(
    scrubSourcingProfileText(sections.about, names),
    aboutMaximumLength,
  );
  const experience = scrubSourcingProfileText(sections.experience, names);
  const parts: string[] = [];
  if (about !== "") parts.push(`## About\n${about}`);
  const remaining =
    sourcingProfileTextMaximumLength -
    parts.join("\n\n").length -
    (parts.length > 0 ? 2 : 0) -
    "## Experience\n".length;
  if (experience !== "" && remaining > 0) {
    const cut = cutAtWhitespace(experience, remaining);
    if (cut !== "") parts.push(`## Experience\n${cut}`);
  }
  const text = parts.join("\n\n");
  return text === "" ? null : text;
}
