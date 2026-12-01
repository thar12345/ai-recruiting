import {
  autonomousSourcingMeetsEducationLevel,
  autonomousSourcingPersonaSearchFilterCountKeys,
  exclusionMatches,
  type AutonomousSourcingExclusionRule,
  type AutonomousSourcingPersonaEmployment,
  type AutonomousSourcingPersonaSearchCodeCheckReason,
  type AutonomousSourcingPersonaSearchFilterCountKey,
  type AutonomousSourcingPersonaSearchScope,
  type AutonomousSourcingRolePersonaEducationLevel,
  type PartialCalendarDate,
} from "@provena/domain";

import {
  containsTokenSequence,
  employerLocations,
  entriesInScope,
  placeTokens,
  stintsInScope,
} from "../autonomous-sourcing-search-query.ts";
import {
  buildEmployerStints,
  readProfile,
  type SourcingEmployerStint,
  type SourcingProfileEmploymentEntry,
} from "../sourcing-profile-facts.ts";
import { professionalExperienceMonths } from "../sourcing-professional-experience.ts";
import { titleCloseness } from "../sourcing-title-match.ts";

/**
 * The code check of a persona search: whether one returned profile is the person the persona
 * version describes, with the first reason it is not. Exa cannot filter by company, title, place,
 * experience, tenure or school, so the query only steers it and this check decides. Everything here
 * is pure and has no clock: the day the check is made is a parameter.
 *
 * Unknown data fails closed. A job with no start date is not a job at a company, a degree that
 * names no level is not a degree at that level, and a profile with no readable place or no known
 * experience or tenure fails the check it belongs to, unless the persona leaves that check open (no
 * place, a range from zero with no end, a minimum tenure of zero). The employer is the provider's
 * company id, so a company with the same name and another id is a different employer.
 */

/** Titles read as near when their closeness reaches this. */
const nearTitleCloseness = 0.5;

export type AutonomousSourcingRolePersonaMatchCriteria = Readonly<{
  /** A company search names one source company; a market search names none. */
  scope: AutonomousSourcingPersonaSearchScope;
  /** The target company the search was about, preferred when the profile fits it. Null for a market search. */
  searchedTargetCompanyId: string | null;
  titles: readonly string[];
  employment: AutonomousSourcingPersonaEmployment;
  locations: readonly string[];
  experienceYears: Readonly<{ min: number; max: number | null }>;
  minTenureMonths: number;
  educationLevel: AutonomousSourcingRolePersonaEducationLevel;
  /** The persona version's source companies that have a provider company id, in the persona's order. */
  sourceCompanies: readonly Readonly<{
    targetCompanyId: string;
    providerCompanyId: string;
  }>[];
  /** Whether the persona names any past employer, resolved or not: a named one that cannot be read fails. */
  pastEmployersNamed: boolean;
  pastEmployerProviderIds: readonly string[];
  /** The client and every company the Role excludes: nobody working there now is a find. */
  blockedEmployers: readonly AutonomousSourcingExclusionRule[];
}>;

export type AutonomousSourcingRolePersonaMatch =
  | Readonly<{ matched: true; targetCompanyId: string | null }>
  | Readonly<{
      matched: false;
      reason: AutonomousSourcingPersonaSearchCodeCheckReason;
    }>;

function mismatch(
  reason: AutonomousSourcingPersonaSearchCodeCheckReason,
): AutonomousSourcingRolePersonaMatch {
  return Object.freeze({ matched: false, reason });
}

function dayOf(date: Date): PartialCalendarDate {
  return { precision: "day", value: date.toISOString().slice(0, 10) };
}

/**
 * The current job the stage rule reads: among the entries of `currentEmployment`, the one that
 * started latest (the dates compare as text, as the SQL twin compares them), ties to the first
 * listed, and an entry with no start date only when no other has one. Null when there is none.
 */
function selectCurrentEmployer(
  entries: readonly SourcingProfileEmploymentEntry[],
): SourcingProfileEmploymentEntry | null {
  let best: SourcingProfileEmploymentEntry | null = null;
  for (const entry of entries) {
    if (best === null) {
      best = entry;
    } else if (
      entry.startDate !== null &&
      (best.startDate === null || entry.startDate.value > best.startDate.value)
    ) {
      best = entry;
    }
  }
  return best;
}

function datedEntriesAt(
  entries: readonly SourcingProfileEmploymentEntry[],
): readonly SourcingProfileEmploymentEntry[] {
  return entries.filter((entry) => entry.startDate !== null);
}

/** Every returned profile starts here: no check has failed. */
export function autonomousSourcingRolePersonaMatchCounts(): Record<
  AutonomousSourcingPersonaSearchFilterCountKey,
  number
> {
  return Object.fromEntries(
    autonomousSourcingPersonaSearchFilterCountKeys.map((key) => [key, 0]),
  ) as Record<AutonomousSourcingPersonaSearchFilterCountKey, number>;
}

/**
 * The first reason a profile does not fit, in the order of
 * `autonomousSourcingPersonaSearchCodeCheckReasons`, or the target company it is stored for: the
 * searched one when the profile fits it, else the first source company of the persona it fits, and
 * none for a market find.
 */
export function matchAutonomousSourcingProfileToRolePersona(
  profileJson: unknown,
  criteria: AutonomousSourcingRolePersonaMatchCriteria,
  asOf: Date,
): AutonomousSourcingRolePersonaMatch {
  const profile = readProfile(profileJson);
  const asOfDay = dayOf(asOf);
  const market = criteria.scope === "market";
  // A market find is judged on the job it holds now; a company search on the persona's employment.
  const employment = market ? "current" : criteria.employment;
  const currentEmployer = selectCurrentEmployer(profile.currentEmployment);

  // 1. employer: a dated job at a company the search can be about, in the right state.
  let employers: readonly string[];
  if (market) {
    employers =
      currentEmployer !== null &&
      currentEmployer.startDate !== null &&
      currentEmployer.providerCompanyId !== null
        ? [currentEmployer.providerCompanyId]
        : [];
  } else {
    employers = criteria.sourceCompanies
      .map((company) => company.providerCompanyId)
      .filter(
        (providerCompanyId) =>
          datedEntriesAt(entriesInScope(profile, providerCompanyId, employment))
            .length > 0,
      );
  }
  if (employers.length === 0) return mismatch("employer");

  // 2. excludedEmployer: nobody who works now at the client or a company the Role excludes.
  if (currentEmployer !== null) {
    const subject = {
      domain: null,
      id: null,
      name: currentEmployer.employerName ?? "",
      providerCompanyId: currentEmployer.providerCompanyId,
      sourceText: null,
    };
    if (
      criteria.blockedEmployers.some((rule) => exclusionMatches(rule, subject))
    ) {
      return mismatch("excludedEmployer");
    }
  }

  // 3. title: close to one of the persona's titles, on a dated job at one of those companies.
  const titled = employers.filter((providerCompanyId) =>
    datedEntriesAt(entriesInScope(profile, providerCompanyId, employment)).some(
      (entry) =>
        entry.title !== null &&
        titleCloseness(entry.title, criteria.titles) >= nearTitleCloseness,
    ),
  );
  if (titled.length === 0) return mismatch("title");

  // 4. location: a persona place's first part is a run of words in the profile's place or in the
  // place of a job at one of those companies.
  if (criteria.locations.length > 0) {
    const candidates = [
      ...(profile.location === null ? [] : [profile.location]),
      ...titled.flatMap((providerCompanyId) =>
        employerLocations(profileJson, providerCompanyId),
      ),
    ].map(placeTokens);
    const placeFits = criteria.locations.some((location) => {
      const wanted = placeTokens(location.split(",")[0] ?? "");
      return candidates.some((tokens) => containsTokenSequence(tokens, wanted));
    });
    if (!placeFits) return mismatch("location");
  }

  // 5. experience: whole months of professional experience inside the range.
  const months = professionalExperienceMonths(profile, asOfDay);
  const { max, min } = criteria.experienceYears;
  if (months === null) {
    if (!(min === 0 && max === null)) return mismatch("experience");
  } else if (months < min * 12 || (max !== null && months >= (max + 1) * 12)) {
    return mismatch("experience");
  }

  // 6. tenure: a stint at one of those companies that has lasted the minimum, of a known length.
  let tenured = titled;
  if (criteria.minTenureMonths > 0) {
    const stints: readonly SourcingEmployerStint[] = buildEmployerStints(
      profile,
      asOfDay,
    );
    tenured = titled.filter((providerCompanyId) =>
      stintsInScope(stints, providerCompanyId, employment).some(
        (stint) =>
          stint.knownSpanMonths !== null &&
          stint.knownSpanMonths >= criteria.minTenureMonths,
      ),
    );
    if (tenured.length === 0) return mismatch("tenure");
  }

  // 7. pastEmployer: a job at one of the named past employers with both dates.
  if (criteria.pastEmployersNamed) {
    const pastIds: ReadonlySet<string> = new Set(
      criteria.pastEmployerProviderIds,
    );
    const pastFits = [
      ...profile.currentEmployment,
      ...profile.pastEmployment,
    ].some(
      (entry) =>
        entry.providerCompanyId !== null &&
        pastIds.has(entry.providerCompanyId) &&
        entry.startDate !== null &&
        entry.endDate !== null,
    );
    if (!pastFits) return mismatch("pastEmployer");
  }

  // 8. education: a degree at or above the level, read from its text.
  if (
    !autonomousSourcingMeetsEducationLevel(
      profile.schools.map((school) => school.degree),
      criteria.educationLevel,
    )
  ) {
    return mismatch("education");
  }

  if (market) {
    return Object.freeze({ matched: true, targetCompanyId: null });
  }
  const fitting = criteria.sourceCompanies.filter((company) =>
    tenured.includes(company.providerCompanyId),
  );
  const preferred = fitting.find(
    (company) => company.targetCompanyId === criteria.searchedTargetCompanyId,
  );
  return Object.freeze({
    matched: true,
    targetCompanyId: (preferred ?? fitting[0])?.targetCompanyId ?? null,
  });
}
