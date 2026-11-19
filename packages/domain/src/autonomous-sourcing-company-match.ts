/**
 * Which company a provider returned for a Role Brain target company item. The item
 * is free text a Member or the Role Brain generator wrote ("Stripe, payments
 * infrastructure"), so the provider's best matches are checked against the words
 * in it: a company counts only when its name, or its domain, is written in the
 * item. A provider result the item does not mention is a guess the engine never
 * searches.
 */

/** Words a company name may end in that a Member leaves out when writing it. */
const legalSuffixes: ReadonlySet<string> = new Set([
  "ag",
  "bv",
  "co",
  "company",
  "corp",
  "corporation",
  "group",
  "gmbh",
  "holdings",
  "inc",
  "incorporated",
  "limited",
  "llc",
  "ltd",
  "nv",
  "plc",
  "sa",
  "sas",
]);

const minimumNameLength = 2;

/**
 * NFKC, lower case, the dots between single-letter initials dropped ("N.V." is
 * "nv"), every run of characters that are not letters or digits as one space, and
 * no space at either end.
 */
export function normalizeCompanyMatchText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(?<=\b\p{L})\.(?=\p{L}\b)/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function words(text: string): readonly string[] {
  const normalized = normalizeCompanyMatchText(text);
  return normalized === "" ? [] : normalized.split(" ");
}

function nameWords(name: string): readonly string[] {
  const kept = [...words(name)];
  while (kept.length > 1 && legalSuffixes.has(kept[kept.length - 1] ?? "")) {
    kept.pop();
  }
  return kept;
}

function containsWordSequence(
  haystack: readonly string[],
  needle: readonly string[],
): boolean {
  if (needle.length === 0) return false;
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (needle.every((word, offset) => haystack[start + offset] === word)) {
      return true;
    }
  }
  return false;
}

function isLetterOrDigit(character: string | undefined): boolean {
  return character !== undefined && /[\p{L}\p{N}]/u.test(character);
}

/** The domain written out, with no letter or digit against either end of it. */
function mentionsDomain(text: string, domain: string): boolean {
  const needle = domain.normalize("NFKC").toLowerCase().trim();
  if (needle.length < 4 || !needle.includes(".")) return false;
  const haystack = text.normalize("NFKC").toLowerCase();
  for (
    let found = haystack.indexOf(needle);
    found !== -1;
    found = haystack.indexOf(needle, found + 1)
  ) {
    if (
      !isLetterOrDigit(haystack[found - 1]) &&
      !isLetterOrDigit(haystack[found + needle.length])
    ) {
      return true;
    }
  }
  return false;
}

export type MentionedCompanyCandidate = Readonly<{
  providerCompanyId: string | null;
  name: string | null;
  domain: string | null;
}>;

/**
 * The index of the first candidate, in the order the provider returned them,
 * that the item text names. A name matches as a run of whole words after its
 * trailing legal words are dropped, so "Stripe, Inc." matches an item that says
 * "Stripe" and "Meta" never matches "metadata"; a name shorter than two
 * characters never matches. A domain matches when it is written in the item.
 * Null when no candidate is named.
 */
export function matchMentionedCompany(
  sourceText: string,
  candidates: readonly MentionedCompanyCandidate[],
): number | null {
  const sourceWords = words(sourceText);
  for (const [index, candidate] of candidates.entries()) {
    if (candidate.name !== null) {
      const wanted = nameWords(candidate.name);
      if (
        wanted.join(" ").length >= minimumNameLength &&
        containsWordSequence(sourceWords, wanted)
      ) {
        return index;
      }
    }
    if (
      candidate.domain !== null &&
      mentionsDomain(sourceText, candidate.domain)
    ) {
      return index;
    }
  }
  return null;
}
