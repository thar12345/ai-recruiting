/**
 * The narrative text of an Exa people result, reduced to what the profile judge
 * may read. Exa returns markdown that opens with a heading holding the person's
 * name, then sections such as About, Experience, Education, Social and
 * Recommendations. Only About and Experience are kept, in that order, and the
 * text is scrubbed before it is stored so that the stored profile never holds
 * the person's name, a gendered pronoun, a link, a handle, an email address, a
 * phone number, a graduation statement, a sentence stating an age, or a
 * sentence using an explicitly gendered term.
 *
 * Age and gender rules run in code and are never model inputs, and the judge's
 * projection is identity stripped (`toModelPreviewSample`); this keeps both
 * true for what the text says outright, by dropping the whole sentence or line
 * that holds an age statement or a term from a bounded list. It is a word list
 * and a few patterns, not a reader: text can still imply an age or a gender
 * without any of them, a nickname is not a name this knows, and the test named
 * for the known residual documents exactly what passes through. A result with no text, or text with neither section, yields null:
 * a profile without text is complete and is never refused for it.
 *
 * Pure and deterministic: no clock, no fetch, no database.
 */

import { personalDataPhonePattern } from "@provena/domain";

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
// Zero-width, bidirectional, soft-hyphen and joiner characters: invisible, and
// they split a name or a word so that a match misses it.
const invisibleCharacters =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/gu;
const loneSurrogates =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu;
const imageLink = /!\[([^\]]{0,300})\]\([^)]{0,2000}\)/gu;
const markdownLink = /\[([^\]]{0,300})\]\([^)]{0,2000}\)/gu;
const autolink = /<(?:https?:\/\/|www\.)[^>\s]*>/giu;
const bareUrl = /\b(?:https?:\/\/|www\.)[^\s<>)\]]*[^\s<>)\].,;:!?]/giu;
/** A domain on any top-level domain followed by a path, as in a profile link
 * written without its scheme (about.me/x); a bare company domain such as
 * "example.com" is ordinary text. The lookbehind starts a match only at the
 * start of a token, so a long dotted run is scanned once. */
const schemelessUrl =
  /(?<![\p{L}\p{N}._%+@-])(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}\/[^\s<>)\]]*[^\s<>)\].,;:!?]/gu;
// Anchored at the start of a token, so one long run of word characters is
// scanned once rather than from every position.
const emailAddress =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
/** A social handle written as @name, left once emails are gone. */
const handle = /(?<![\p{L}\p{N}._%+@-])@[\p{L}\p{N}_][\p{L}\p{N}_.]{1,}/gu;
const yearRange = /^\d{4}\s*[-\u2013\u2014]\s*\d{4}$/u;

/** Phone numbers by the domain's own pattern, except a span of years such as
 * "2019 - 2022", which the pattern also fits and which is not contact data. */
function withoutPhoneNumbers(text: string): string {
  return text.replace(personalDataPhonePattern, (match) =>
    yearRange.test(match) ? match : "",
  );
}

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

/** Letters that do not decompose into a base letter and a mark. */
const looseLetters: Readonly<Record<string, string>> = Object.freeze({
  d: "[dđð]",
  l: "[lł]",
  o: "[oø]",
});

const nameSeparator = /[\s\-‐-―'’ʼ]+/u;

type PersonNames = Readonly<{
  firstName: string | null;
  fullName: string | null;
  lastName: string | null;
}>;

/** A name without its marks, so "José" and "Jose" are one name. */
function foldedName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(invisibleCharacters, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Every spelling of the person's name worth replacing: the full name, the
 * first and last name (read from the full name when the provider gave none, so
 * a missing field changes nothing), and each part of those split at spaces,
 * hyphens and apostrophes. A first or last name is replaced from two letters; a
 * part of one, or a middle name, only from three, so a short common word is not
 * taken for a name.
 */
function nameTerms(names: PersonNames): readonly string[] {
  const terms = new Set<string>();
  const add = (value: string | null | undefined, minimum: number) => {
    const folded = foldedName(value ?? "").replace(
      /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,
      "",
    );
    if (folded.length >= minimum) terms.add(folded);
  };
  const full = foldedName(names.fullName ?? "");
  const tokens = full.split(/\s+/u).filter((token) => token !== "");
  const first = names.firstName ?? tokens[0] ?? null;
  const last = names.lastName ?? (tokens.length > 1 ? tokens.at(-1)! : null);
  add(full, 2);
  for (const whole of [first, last, tokens[0], tokens.at(-1)]) {
    add(whole, 2);
    for (const part of foldedName(whole ?? "").split(nameSeparator)) {
      add(part, 3);
    }
  }
  for (const token of tokens.slice(1, -1)) {
    add(token, 3);
    for (const part of token.split(nameSeparator)) add(part, 3);
  }
  return Object.freeze(
    [...terms].sort((left, right) => right.length - left.length),
  );
}

/** A pattern matching the folded term in text of any Unicode form: each letter
 * may carry marks, an apostrophe or a hyphen matches its usual variants, and a
 * run of spaces matches any whitespace. */
function nameTermPattern(term: string): RegExp {
  const body = [...term]
    .map((character) => {
      if (/\s/u.test(character)) return "\\s+";
      if (/['’ʼ]/u.test(character)) return "['\\u2019\\u02BC]";
      if (/[-‐-―]/u.test(character)) return "[-\\u2010-\\u2015]";
      if (/\p{L}/u.test(character)) {
        const letter = looseLetters[character.toLowerCase()];
        return `${letter ?? escapeForPattern(character)}\\p{M}*`;
      }
      return escapeForPattern(character);
    })
    .join("");
  return new RegExp(
    `(?<![\\p{L}\\p{N}\\p{M}])${body}(?![\\p{L}\\p{N}\\p{M}])`,
    "giu",
  );
}

function replaceNames(text: string, terms: readonly string[]): string {
  // Decomposed, so a mark is its own character and the patterns can skip it.
  let scrubbed = text.normalize("NFD");
  for (const term of terms) {
    scrubbed = scrubbed.replace(nameTermPattern(term), "this person");
  }
  return scrubbed.normalize("NFC");
}

const graduationWords =
  /\b(?:graduat\w*|class of|alumn\w*|matriculat\w*|commencement)\b/iu;
const fourDigitYear = /\b(?:19[5-9]\d|20[0-3]\d)\b/u;

/** A sentence that states an age: "52-year-old", "aged 40", "in my forties",
 * "born in 1979", a birthday, "40 years young". A length of experience ("5
 * years of cold calling", "ten years' experience") states none and stays. */
const ageStatement = new RegExp(
  [
    String.raw`\b\d{1,3}[\s-]*years?[\s-]*old\b`,
    String.raw`\b(?:aged?|age of)\s*:?\s*\d{1,3}\b`,
    String.raw`\b\d{1,3}\s+years\s+young\b`,
    String.raw`\bin\s+(?:my|his|her|their)\s+(?:(?:early|mid|late)[\s-]+)?(?:teens|twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties|\d0'?s)\b`,
    String.raw`\bborn\s+(?:in|on|around|circa)\b`,
    String.raw`\bborn\b[^.!?\n]{0,30}\b(?:19|20)\d{2}\b`,
    String.raw`\bbirth\s*-?\s*(?:date|day)\b`,
    String.raw`\bdate\s+of\s+birth\b`,
    String.raw`\bdob\b`,
  ].join("|"),
  "iu",
);

/** A bounded list of explicitly gendered words, with their usual plurals and
 * possessives. A sentence holding one is dropped whole. */
const genderedWords = [
  "mother",
  "mothers",
  "mom",
  "moms",
  "mum",
  "mums",
  "mommy",
  "grandmother",
  "grandma",
  "father",
  "fathers",
  "dad",
  "dads",
  "daddy",
  "grandfather",
  "grandpa",
  "wife",
  "wives",
  "husband",
  "husbands",
  "son",
  "sons",
  "daughter",
  "daughters",
  "sister",
  "sisters",
  "brother",
  "brothers",
  "girlfriend",
  "boyfriend",
  "fiancee",
  "widow",
  "widower",
  "woman",
  "women",
  "womens",
  "man",
  "men",
  "mens",
  "girl",
  "girls",
  "boy",
  "boys",
  "lady",
  "ladies",
  "gentleman",
  "gentlemen",
  "guy",
  "guys",
  "gal",
  "gals",
  "female",
  "females",
  "male",
  "males",
  "waitress",
  "actress",
  "stewardess",
  "hostess",
  "chairwoman",
  "chairman",
  "businesswoman",
  "businesswomen",
  "businessman",
  "businessmen",
  "salesman",
  "salesmen",
  "saleswoman",
  "saleswomen",
  "spokesman",
  "spokeswoman",
  "craftsman",
  "foreman",
  "policeman",
  "policewoman",
  "fireman",
  "cameraman",
];
const genderedWord = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${genderedWords.join("|")})(?![\\p{L}\\p{N}])`,
  "iu",
);
/** Titles, which are only titles when capitalised ("MS" and "ms" are not Ms),
 * and "Miss" only before a capitalised name. */
const genderedTitle =
  /(?<![\p{L}\p{N}])(?:Mr|Mrs|Ms|Mister|Madam|Madame|Sir|Ma'am)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])Miss(?=\s+\p{Lu})/u;

/** Abbreviations whose full stop does not end a sentence. */
const abbreviation = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Inc|Ltd|Corp|vs)\./gu;
const protectedStop = "\u0001";

function statesAgeOrGender(sentence: string): boolean {
  return (
    ageStatement.test(sentence) ||
    genderedWord.test(sentence) ||
    genderedTitle.test(sentence) ||
    (graduationWords.test(sentence) && fourDigitYear.test(sentence))
  );
}

/**
 * Drops every sentence, or bare line, that states an age, says when someone
 * graduated or uses an explicitly gendered word: a sentence in the profile's
 * own words tells a reader how old a person is, or whether they are a man or a
 * woman, whatever else it says. Sentences are cut at a full stop, question or
 * exclamation mark followed by a space, and a line with no stop is one
 * sentence, so a year or a length of experience in an unrelated sentence stays.
 */
function dropAgeAndGenderSentences(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(abbreviation, (match) => match.replace(".", protectedStop))
        .split(/(?<=[.!?])\s+/u)
        .filter((sentence) => !statesAgeOrGender(sentence))
        .join(" ")
        .replaceAll(protectedStop, "."),
    )
    .join("\n");
}

/** Removes everything a judge should not read from a profile's narrative text.
 * The names are the person's own, as the provider gave them. */
export function scrubSourcingProfileText(
  text: string,
  names: PersonNames,
): string {
  const cleaned = withoutPhoneNumbers(
    text
      .replace(loneSurrogates, "")
      .replace(controlCharacters, "")
      .replace(invisibleCharacters, "")
      .replace(/\t/gu, " ")
      .replace(imageLink, "$1")
      .replace(markdownLink, "$1")
      .replace(autolink, "")
      .replace(bareUrl, "")
      .replace(schemelessUrl, "")
      .replace(emailAddress, "")
      .replace(handle, ""),
  );
  // Sentences first, while the person's own name and the pronouns are still
  // words ("Ms. Rivera", "she is a mother of two").
  const kept = dropAgeAndGenderSentences(cleaned);
  const unnamed = replaceNames(kept, nameTerms(names));
  return neutralizePronouns(unnamed)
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
