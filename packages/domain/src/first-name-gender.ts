import { firstNameGenderData } from "./first-name-gender-data.ts";

export type InferredFirstNameGender = "male" | "female";

export type FirstNameGenderTable = Readonly<{
  marker: string;
  female: string;
  male: string;
}>;

export type FirstNameGenderInference = (
  name: string | null | undefined,
) => InferredFirstNameGender | null;

const maximumNameLength = 300;

/** Titles that precede a given name. `don`, `dona`, `sir`, `dame`, `major` and
 * `sri` are left out on purpose: they are also given names. */
export const firstNameGenderTitles: readonly string[] = [
  "dr",
  "mr",
  "mrs",
  "ms",
  "mx",
  "miss",
  "prof",
  "professor",
  "rev",
  "reverend",
  "hon",
  "capt",
  "col",
  "lt",
  "sgt",
  "cmdr",
  "engr",
  "shri",
  "smt",
  "mme",
  "mlle",
  "sra",
  "srta",
  "dra",
  "herr",
  "frau",
  "sheikh",
];

/** Letters that Unicode decomposition leaves whole. */
const undecomposedLetters: Readonly<Record<string, string>> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  þ: "th",
  ı: "i",
};

function fold(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøđðłþı]/gu, (letter) => undecomposedLetters[letter]!)
    .replace(/[’ʼ]/gu, "'")
    .replace(/[‐-―]/gu, "-");
}

function hasLetter(token: string): boolean {
  return /\p{L}/u.test(token);
}

function isNameLength(value: string): boolean {
  return value.length >= 2 && value.length <= 15;
}

function readSet(
  packed: string,
  marker: string,
  label: string,
): ReadonlySet<string> {
  const [first, ...names] = packed.split(" ");
  if (first !== marker) {
    throw new Error(
      `The first-name ${label} table does not start with its marker.`,
    );
  }
  return new Set(names);
}

/** Binds the name rules below to one table. Exported so tests can bind a
 * small synthetic table; production code uses `inferGenderFromFirstName`. */
export function createFirstNameGenderInference(
  table: FirstNameGenderTable,
): FirstNameGenderInference {
  let sets: Readonly<{
    titles: ReadonlySet<string>;
    female: ReadonlySet<string>;
    male: ReadonlySet<string>;
  }> | null = null;

  // A cache of a constant: the answer for a given name never depends on it.
  function load() {
    sets ??= {
      titles: new Set(firstNameGenderTitles),
      female: readSet(table.female, table.marker, "female"),
      male: readSet(table.male, table.marker, "male"),
    };
    return sets;
  }

  function lookup(name: string): InferredFirstNameGender | null {
    const { female, male } = load();
    if (!isNameLength(name)) {
      return null;
    }
    if (female.has(name)) {
      return "female";
    }
    return male.has(name) ? "male" : null;
  }

  return (name) => {
    if (typeof name !== "string" || name.length > maximumNameLength) {
      return null;
    }
    const { titles } = load();
    const tokens = fold(name)
      .split(/\s+/u)
      .filter((token) => token !== "");

    let skippedPrefix = false;
    let candidate: string | null = null;
    let candidateIndex = -1;
    for (const [index, token] of tokens.entries()) {
      const stripped = token.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
      if (stripped === "") {
        continue;
      }
      if (/^\p{L}(?:\.\p{L})*$/u.test(stripped)) {
        skippedPrefix = true;
        continue;
      }
      if (titles.has(stripped.replace(/[.'-]/g, ""))) {
        skippedPrefix = true;
        continue;
      }
      candidate = stripped;
      candidateIndex = index;
      break;
    }
    if (candidate === null) {
      return null;
    }

    const later = tokens.slice(candidateIndex + 1);
    const laterHasLetter = later.some(hasLetter);
    if (skippedPrefix && !laterHasLetter) {
      return null;
    }
    if (tokens[candidateIndex]!.endsWith(",") && laterHasLetter) {
      return null;
    }
    if (!/^[a-z]+(?:['.-][a-z]+)*$/.test(candidate)) {
      return null;
    }

    // SSA records hyphenated and apostrophe names joined ("Maryjane").
    const joined = lookup(candidate.replace(/['.-]/g, ""));
    if (joined !== null) {
      return joined;
    }
    if (!candidate.includes("-")) {
      return null;
    }
    let agreed: InferredFirstNameGender | null = null;
    for (const segment of candidate.split("-")) {
      const value = lookup(segment.replace(/['.]/g, ""));
      if (value === null || (agreed !== null && value !== agreed)) {
        return null;
      }
      agreed = value;
    }
    return agreed;
  };
}

// Built on first use, with no top-level call or Object.freeze in this module or
// the data module: Turbopack then proves the table unused and drops it from web
// client chunks, which the provider-free build checks.
let bound: FirstNameGenderInference | null = null;

/** Accepts a bare first name or a whole display name; only the first usable
 * token is read. Returns null whenever the name does not decide. */
export const inferGenderFromFirstName: FirstNameGenderInference = (name) => {
  bound ??= createFirstNameGenderInference(firstNameGenderData);
  return bound(name);
};
