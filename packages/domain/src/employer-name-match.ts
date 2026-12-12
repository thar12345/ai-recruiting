/**
 * Whether the employer a profile names is the employer a Member asked for in
 * words. Candidate decisions are selected from what the Member said ("the big
 * banks"), and the agent that heard it never reads an employer's name, so the
 * match is code and the Member prunes what it got wrong on the card.
 *
 * Both names are lowercased, stripped of accents and punctuation, and cut of
 * trailing legal words (Inc, LLC, Group, Holdings and the like). They match when
 * the profile's employer equals the requested name or extends it by whole words,
 * so a request for "Goldman Sachs" meets "Goldman Sachs Group, Inc." and
 * "Goldman Sachs Asset Management", and never "Gold". The reverse never holds:
 * a request for "Google DeepMind" does not select a profile whose employer is
 * only "Google", and "Apple Bank for Savings" does not select "Apple Inc.".
 */

/**
 * Words a company name may end in that a Member leaves out when writing it. The
 * Role exclusion list reads the same words, in SQL and in TypeScript, so the
 * list is exported in the order the SQL literal keeps.
 */
export const employerLegalSuffixes: readonly string[] = [
  "ag",
  "co",
  "company",
  "corp",
  "corporation",
  "gmbh",
  "group",
  "holding",
  "holdings",
  "inc",
  "incorporated",
  "limited",
  "llc",
  "ltd",
  "nv",
  "plc",
  "sa",
];

const legalSuffixes: ReadonlySet<string> = new Set(employerLegalSuffixes);

const minimumNameLength = 2;

function employerWords(name: string): readonly string[] {
  const words = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("&", " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((word) => word !== "");
  while (words.length > 1 && legalSuffixes.has(words[words.length - 1] ?? "")) {
    words.pop();
  }
  return words;
}

function startsWithWords(
  words: readonly string[],
  prefix: readonly string[],
): boolean {
  return prefix.every((word, index) => words[index] === word);
}

export function employerNameMatches(
  profileEmployer: string | null,
  requestedEmployer: string,
): boolean {
  if (profileEmployer === null) return false;
  const profile = employerWords(profileEmployer);
  const requested = employerWords(requestedEmployer);
  if (
    profile.join(" ").length < minimumNameLength ||
    requested.join(" ").length < minimumNameLength
  ) {
    return false;
  }
  return (
    profile.length >= requested.length && startsWithWords(profile, requested)
  );
}
