/**
 * PRO-634. Turns a persona into one Exa people search, and checks every profile
 * the search returns against the persona in code. Exa cannot filter by company,
 * title or place, so the query only steers it: the company goes into the text and
 * the code enforces the employer, the title, the place, the experience and the
 * tenure afterwards. Everything here is pure: no clock, no fetch, no database.
 */

import { autonomousSourcingSearchQueryMentionsProtectedAttribute } from "@provena/contracts";
import type {
  AutonomousSourcingStoredPersona,
  PartialCalendarDate,
} from "@provena/domain";

import {
  buildEmployerStints,
  isRecord,
  readProfile,
  type SourcingEmployerStint,
  type SourcingProfileEmploymentEntry,
} from "./sourcing-profile-facts.ts";
import { professionalExperienceMonths } from "./sourcing-professional-experience.ts";
import { titleCloseness } from "./sourcing-title-match.ts";

/** The most characters the Exa adapter and the searches table accept. */
export const autonomousSourcingSearchQueryMaximumLength = 500;

/** Titles read as near when their closeness reaches this. */
const nearTitleCloseness = 0.5;

export type AutonomousSourcingSearchQueryResult =
  | Readonly<{ outcome: "compiled"; query: string }>
  | Readonly<{
      outcome: "refused";
      reason: "protected_attribute" | "empty" | "too_long";
    }>;

function oneLine(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function employmentPhrase(
  employment: AutonomousSourcingStoredPersona["employment"],
): string {
  if (employment === "current") return "currently at";
  if (employment === "former") return "formerly at";
  return "at";
}

function queryText(
  titles: readonly string[],
  employment: AutonomousSourcingStoredPersona["employment"],
  company: string,
  domain: string | null,
  locations: readonly string[],
): string {
  const place = locations.length === 0 ? "" : ` in ${locations.join(" or ")}`;
  const site = domain === null ? "" : ` (${domain})`;
  return `${titles.join(" or ")} ${employmentPhrase(employment)} ${company}${site}${place}`;
}

/**
 * The one query for a persona: the titles, whether the person is there now or
 * was, the company, its domain when known, and the places. Experience, tenure
 * and education are never in the text; code checks them. A text over 500
 * characters loses its trailing titles first (one stays), then its places, then
 * the domain, and is refused when that is still too long. The protected screen
 * runs last, over the whole text, because the query adds a company name and a
 * place the persona's own screen never read.
 */
export function compileAutonomousSourcingSearchQuery(input: {
  persona: Pick<
    AutonomousSourcingStoredPersona,
    "employment" | "locations" | "titles"
  >;
  companyName: string;
  companyDomain: string | null;
}): AutonomousSourcingSearchQueryResult {
  const company = oneLine(input.companyName);
  const titles = input.persona.titles
    .map(oneLine)
    .filter((title) => title !== "");
  const locations = input.persona.locations
    .map(oneLine)
    .filter((location) => location !== "");
  const domain =
    input.companyDomain === null ? null : oneLine(input.companyDomain) || null;
  if (company === "" || titles.length === 0) {
    return Object.freeze({
      outcome: "refused" as const,
      reason: "empty" as const,
    });
  }

  const fits = (text: string) =>
    text.length <= autonomousSourcingSearchQueryMaximumLength;
  let keptTitles = titles;
  let keptLocations = locations;
  let keptDomain = domain;
  let text = queryText(
    keptTitles,
    input.persona.employment,
    company,
    keptDomain,
    keptLocations,
  );
  while (!fits(text) && keptTitles.length > 1) {
    keptTitles = keptTitles.slice(0, -1);
    text = queryText(
      keptTitles,
      input.persona.employment,
      company,
      keptDomain,
      keptLocations,
    );
  }
  while (!fits(text) && keptLocations.length > 0) {
    keptLocations = keptLocations.slice(0, -1);
    text = queryText(
      keptTitles,
      input.persona.employment,
      company,
      keptDomain,
      keptLocations,
    );
  }
  if (!fits(text) && keptDomain !== null) {
    keptDomain = null;
    text = queryText(
      keptTitles,
      input.persona.employment,
      company,
      keptDomain,
      keptLocations,
    );
  }
  if (!fits(text)) {
    return Object.freeze({
      outcome: "refused" as const,
      reason: "too_long" as const,
    });
  }
  if (autonomousSourcingSearchQueryMentionsProtectedAttribute(text)) {
    return Object.freeze({
      outcome: "refused" as const,
      reason: "protected_attribute" as const,
    });
  }
  return Object.freeze({ outcome: "compiled" as const, query: text });
}

// ---------------------------------------------------------------------------
// The post-filter
// ---------------------------------------------------------------------------

export type AutonomousSourcingPersonaMismatch =
  "employer" | "title" | "location" | "experience" | "tenure";

export type AutonomousSourcingPersonaMatch =
  | Readonly<{ matched: true }>
  | Readonly<{ matched: false; reason: AutonomousSourcingPersonaMismatch }>;

const matched: AutonomousSourcingPersonaMatch = Object.freeze({
  matched: true,
});

function mismatch(
  reason: AutonomousSourcingPersonaMismatch,
): AutonomousSourcingPersonaMatch {
  return Object.freeze({ matched: false, reason });
}

function dayOf(date: Date): PartialCalendarDate {
  return { precision: "day", value: date.toISOString().slice(0, 10) };
}

/** Words as the match reads them: lower case, no accents, letters and digits only. */
function placeTokens(text: string): readonly string[] {
  const words = text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
  // A small alias table: the same country written two ways reads the same.
  const tokens: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    const next = words[index + 1];
    if (word === "united" && next === "kingdom") {
      tokens.push("uk");
      index += 1;
    } else if (word === "united" && next === "states") {
      tokens.push("us");
      index += 1;
      if (words[index + 1] === "of" && words[index + 2] === "america") {
        index += 2;
      }
    } else if (word === "usa") {
      tokens.push("us");
    } else {
      tokens.push(word);
    }
  }
  return tokens;
}

function containsTokenSequence(
  haystack: readonly string[],
  needle: readonly string[],
): boolean {
  if (needle.length === 0) return false;
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (needle.every((token, offset) => haystack[start + offset] === token)) {
      return true;
    }
  }
  return false;
}

/** The place text of the entries at one employer, read from the stored profile. */
function employerLocations(
  profileJson: unknown,
  providerCompanyId: string,
): readonly string[] {
  if (!isRecord(profileJson)) return [];
  const places: string[] = [];
  for (const key of ["currentEmployment", "pastEmployment"] as const) {
    const entries = profileJson[key];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries as readonly unknown[]) {
      if (
        isRecord(entry) &&
        entry.providerCompanyId === providerCompanyId &&
        typeof entry.location === "string" &&
        entry.location.trim() !== ""
      ) {
        places.push(entry.location);
      }
    }
  }
  return places;
}

function entriesInScope(
  profile: ReturnType<typeof readProfile>,
  providerCompanyId: string,
  employment: AutonomousSourcingStoredPersona["employment"],
): readonly SourcingProfileEmploymentEntry[] {
  const scoped: SourcingProfileEmploymentEntry[] = [];
  for (const [entries, fromCurrent] of [
    [profile.currentEmployment, true],
    [profile.pastEmployment, false],
  ] as const) {
    for (const entry of entries) {
      if (entry.providerCompanyId !== providerCompanyId) continue;
      const isCurrent = fromCurrent || entry.endDate === null;
      if (employment === "either" || (employment === "current") === isCurrent) {
        scoped.push(entry);
      }
    }
  }
  return scoped;
}

function stintsInScope(
  stints: readonly SourcingEmployerStint[],
  providerCompanyId: string,
  employment: AutonomousSourcingStoredPersona["employment"],
): readonly SourcingEmployerStint[] {
  return stints.filter(
    (stint) =>
      stint.providerCompanyId === providerCompanyId &&
      (employment === "either" ||
        (employment === "current") === stint.isCurrent),
  );
}

/**
 * Whether one returned profile is the person the persona describes, with the
 * first reason it is not. Unknown data fails closed: a profile with no place, no
 * dated experience or no dated tenure at the company is dropped unless the
 * persona leaves that open (no place, a range from zero with no end, a minimum
 * tenure of zero). The employer is the provider's company id, so a company with
 * the same name and another id is a different employer. Education is not
 * enforced here; the judge reads it against the Role Brain.
 */
export function matchAutonomousSourcingProfileToPersona(
  profileJson: unknown,
  persona: AutonomousSourcingStoredPersona,
  asOf: Date,
): AutonomousSourcingPersonaMatch {
  const profile = readProfile(profileJson);
  const asOfDay = dayOf(asOf);
  const providerCompanyId = persona.company.providerCompanyId;
  const scoped = entriesInScope(profile, providerCompanyId, persona.employment);
  if (scoped.length === 0) return mismatch("employer");

  const titleFits = scoped.some(
    (entry) =>
      entry.title !== null &&
      titleCloseness(entry.title, persona.titles) >= nearTitleCloseness,
  );
  if (!titleFits) return mismatch("title");

  if (persona.locations.length > 0) {
    const candidates = [
      ...(profile.location === null ? [] : [profile.location]),
      ...employerLocations(profileJson, providerCompanyId),
    ].map(placeTokens);
    const placeFits = persona.locations.some((location) => {
      const wanted = placeTokens(location.split(",")[0] ?? "");
      return candidates.some((tokens) => containsTokenSequence(tokens, wanted));
    });
    if (!placeFits) return mismatch("location");
  }

  const months = professionalExperienceMonths(profile, asOfDay);
  const { max, min } = persona.experienceYears;
  if (months === null) {
    if (!(min === 0 && max === null)) return mismatch("experience");
  } else if (months < min * 12 || (max !== null && months >= (max + 1) * 12)) {
    return mismatch("experience");
  }

  if (persona.minTenureMonths > 0) {
    // An employer none of whose entries is dated has no stint, so its tenure is
    // unknown and fails like any other unknown tenure.
    const stints = stintsInScope(
      buildEmployerStints(profile, asOfDay),
      providerCompanyId,
      persona.employment,
    );
    const tenureFits = stints.some(
      (stint) =>
        stint.knownSpanMonths !== null &&
        stint.knownSpanMonths >= persona.minTenureMonths,
    );
    if (!tenureFits) return mismatch("tenure");
  }
  return matched;
}
