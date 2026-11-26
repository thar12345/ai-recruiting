import { employerNameMatches } from "./employer-name-match.ts";
import { normalizeCompanyWebsiteDomain } from "./company-website-domain.ts";

/**
 * Which company a provider returned for a company the engine must confirm before
 * it searches it. Exa has no exact company lookup, only a search by meaning, so
 * confirming is a code rule over the provider's best matches and nothing else.
 *
 * A Role Brain target company item is free text a Member or the Role Brain
 * generator wrote ("Stripe, payments infrastructure"), so a match is checked
 * against the words in it: a company counts only when its name, or its domain, is
 * written in the item. A company a Member added names itself, so its website, or
 * its name read in both directions, decides. A provider result neither accepts is
 * a guess the engine never searches.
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

function sameDomain(left: string | null, right: string | null): boolean {
  if (left === null || right === null) return false;
  const leftDomain = normalizeCompanyWebsiteDomain(left);
  return (
    leftDomain !== null && leftDomain === normalizeCompanyWebsiteDomain(right)
  );
}

/**
 * The index of the candidate that is the company a Member added by name and
 * optional website, or null. In order:
 * 1. the first candidate, in the order the provider returned them, whose website
 *    is the requested one (the provider's own aggregator and shortener hosts are
 *    already read as no website);
 * 2. otherwise the only candidate whose name matches in both directions, equal
 *    word for word once legal words are dropped ("Stripe" and "Stripe, Inc.", never
 *    "Stripe Labs"), and for which at least one side has no website to compare.
 *    Two such candidates are ambiguous and match nothing;
 * 3. otherwise null.
 * A name shorter than two characters never matches, and a candidate with a known
 * website that differs from a known requested one never matches by name.
 */
export function matchMemberAddedCompany(
  requested: Readonly<{ name: string; domain: string | null }>,
  candidates: readonly MentionedCompanyCandidate[],
): number | null {
  for (const [index, candidate] of candidates.entries()) {
    if (sameDomain(candidate.domain, requested.domain)) return index;
  }
  let found: number | null = null;
  for (const [index, candidate] of candidates.entries()) {
    if (
      candidate.name === null ||
      !employerNameMatches(candidate.name, requested.name) ||
      !employerNameMatches(requested.name, candidate.name)
    ) {
      continue;
    }
    if (candidate.domain !== null && requested.domain !== null) continue;
    if (found !== null) return null;
    found = index;
  }
  return found;
}

/** A company the engine confirms with the provider before it is searched. */
export type AutonomousSourcingCompanyToConfirm =
  | Readonly<{ kind: "mentioned"; sourceText: string }>
  | Readonly<{ kind: "member"; name: string; domain: string | null }>
  | Readonly<{ kind: "news"; name: string; domain: string | null }>
  | Readonly<{ kind: "recommended"; name: string; domain: string | null }>;

/**
 * The one confirmation rule of the engine: a Role Brain company is confirmed by
 * the words of its item, and a company a Member typed, the target company agent
 * recommended or the market news research named, by its name and website. A
 * recommended or news company is held to the Member rule on purpose: a name the
 * agent invented or misspelled must find no company, never the nearest one. The
 * index of the confirmed candidate, or null.
 */
export function matchConfirmedCompany(
  company: AutonomousSourcingCompanyToConfirm,
  candidates: readonly MentionedCompanyCandidate[],
): number | null {
  return company.kind === "mentioned"
    ? matchMentionedCompany(company.sourceText, candidates)
    : matchMemberAddedCompany(company, candidates);
}
