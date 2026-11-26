import { normalizeCompanyWebsiteDomain } from "../company-website-domain.ts";
import { employerLegalSuffixes } from "../employer-name-match.ts";

/**
 * Why a company is on a Role's exclusion list. `client_self` is the Role's own
 * Company, written when the engine is switched on. `member_added` is a company a
 * Member excluded, from a listed row or by typing a name. `client_affiliate` and
 * `role_brain_anti_pattern` are reserved for later writers, so the database
 * check and every decoder accept them before anything writes one.
 *
 * `scripts/database/autonomous-sourcing-exclusion-catalogue.test.ts` fails when
 * the CHECKs in SQL differ from these tuples.
 */
export const autonomousSourcingExclusionKinds = [
  "client_self",
  "client_affiliate",
  "member_added",
  "role_brain_anti_pattern",
] as const;
export type AutonomousSourcingExclusionKind =
  (typeof autonomousSourcingExclusionKinds)[number];

/** Who wrote the exclusion: the engine, the agent or a Member. */
export const autonomousSourcingExclusionOrigins = [
  "system",
  "agent",
  "member",
] as const;
export type AutonomousSourcingExclusionOrigin =
  (typeof autonomousSourcingExclusionOrigins)[number];

/**
 * Words dropped from the end of a company name before two names are compared.
 * The same list is the SQL literal `$legal_suffixes$`, and the catalogue test
 * fails when they differ.
 */
export const autonomousSourcingExclusionLegalSuffixes: readonly string[] =
  employerLegalSuffixes;

const legalSuffixes: ReadonlySet<string> = new Set(
  autonomousSourcingExclusionLegalSuffixes,
);

/** A name with fewer characters than this never matches by name. */
export const autonomousSourcingExclusionMinimumKeyLength = 2;

// The ranges are listed, not `\p{M}`, because PostgreSQL has no property
// classes and the SQL key must give the same answer.
const combiningMarks = /[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-︯]/gu;

function textWords(text: string): string[] {
  return text
    .replaceAll("&", " and ")
    .normalize("NFKD")
    .replace(combiningMarks, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((word) => word !== "");
}

/**
 * The words of a company name, compared by `exclusionMatches`: `&` read as
 * "and", accents and case dropped, every run of other characters as one space,
 * one leading "the" and the trailing legal words (Inc, Ltd, GmbH, Group and the
 * like) dropped while a word remains. The result may be empty.
 */
export function companyNameKey(text: string): string {
  const words = textWords(text);
  if (words.length > 1 && words[0] === "the") words.shift();
  while (words.length > 1 && legalSuffixes.has(words[words.length - 1] ?? "")) {
    words.pop();
  }
  return words.join(" ");
}

/** Free text read word by word, with no word dropped. */
function companyTextKey(text: string): string {
  return textWords(text).join(" ");
}

/**
 * A website or hostname reduced to the bare host the Role's exclusions and
 * target companies compare: no scheme, `www.`, port, path or trailing dot.
 * Null when the value is not a dotted hostname.
 */
export function companyDomainKey(value: string | null): string | null {
  return value === null ? null : normalizeCompanyWebsiteDomain(value);
}

export interface AutonomousSourcingExclusionRule {
  /** The listed row the exclusion was made from, when it was. */
  readonly targetCompanyId: string | null;
  readonly providerCompanyId: string | null;
  /** A host as `companyDomainKey` writes it. */
  readonly domain: string | null;
  readonly name: string;
}

export interface AutonomousSourcingExclusionSubject {
  readonly id: string | null;
  readonly providerCompanyId: string | null;
  readonly domain: string | null;
  readonly name: string;
  /** The Role Brain item text a company was read from, when it was. */
  readonly sourceText: string | null;
}

function hostAppearsIn(host: string, text: string): boolean {
  const escaped = host.replaceAll(".", String.raw`\.`);
  return new RegExp(
    `(^|[^a-z0-9-])${escaped}($|[^a-z0-9.-]|\\.($|[^a-z0-9]))`,
    "u",
  ).test(text.normalize("NFKC").toLowerCase());
}

/**
 * Whether an exclusion covers a company. Any one of these holds:
 * 1. the exclusion was made from that listed row;
 * 2. both name the same provider company;
 * 3. the company's website is the excluded host or a subdomain of it, so
 *    `acme.com` covers `eu.acme.com` and never the reverse;
 * 4. the excluded host is written in the text the company was read from;
 * 5. the name key has two characters or more and either the company's name
 *    equals it or extends it by whole words ("Acme" covers "Acme Labs", never
 *    "Acmeco", and "Acme Labs" does not cover "Acme"), or it is written as a
 *    run of whole words in the text the company was read from.
 *
 * The rule is broad and runs one way on purpose, so it refuses a company when
 * unsure. `private.autonomous_sourcing_exclusion_matches` is the same rule in
 * SQL, and the shared vectors fail when either differs.
 */
export function exclusionMatches(
  rule: AutonomousSourcingExclusionRule,
  subject: AutonomousSourcingExclusionSubject,
): boolean {
  if (rule.targetCompanyId !== null && rule.targetCompanyId === subject.id) {
    return true;
  }
  if (
    rule.providerCompanyId !== null &&
    rule.providerCompanyId === subject.providerCompanyId
  ) {
    return true;
  }
  if (rule.domain !== null) {
    const subjectDomain = companyDomainKey(subject.domain);
    if (
      subjectDomain !== null &&
      (subjectDomain === rule.domain ||
        subjectDomain.endsWith(`.${rule.domain}`))
    ) {
      return true;
    }
    if (
      subject.sourceText !== null &&
      hostAppearsIn(rule.domain, subject.sourceText)
    ) {
      return true;
    }
  }
  const key = companyNameKey(rule.name);
  if (key.length < autonomousSourcingExclusionMinimumKeyLength) return false;
  const subjectKey = companyNameKey(subject.name);
  if (subjectKey === key || subjectKey.startsWith(`${key} `)) return true;
  return (
    subject.sourceText !== null &&
    ` ${companyTextKey(subject.sourceText)} `.includes(` ${key} `)
  );
}
