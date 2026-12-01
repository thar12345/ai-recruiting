/**
 * PRO-782. The Role persona: one search persona of a Role, written as a closed
 * list of things a profile reliably shows and code can check (titles,
 * employers, places, years, tenure, education level). A requirement that is not
 * one of those fields, such as "worked on payment infrastructure", has no place
 * here and is left to the judge: if a profile does not say it, nobody can know,
 * and a search built on it would be built on a guess.
 *
 * A persona is refused as a whole, never trimmed or repaired. The one
 * transformation is the seniority band clamp. `role-persona.vectors.json`
 * holds the cases and the domain and contracts tests execute them; the
 * age and gender screen needs the contracts word lists, so it runs in the
 * contracts parser before the rules here and its cases sit in their own
 * section of the vectors.
 */

import type { RoleBrainSeniorityBand } from "../role-brain-seniority-band.ts";
import {
  personaTextMentionsYear,
  type AutonomousSourcingPersonaEmployment,
} from "./persona.ts";
import { clampTitlesAndYearsToSeniorityBand } from "./seniority.ts";

export const autonomousSourcingRolePersonaSchemaVersion = 2 as const;

export const autonomousSourcingRolePersonaEducationLevels = [
  "none",
  "bachelor",
  "master",
  "doctorate",
] as const;
export type AutonomousSourcingRolePersonaEducationLevel =
  (typeof autonomousSourcingRolePersonaEducationLevels)[number];

export const autonomousSourcingRolePersonaLimits = Object.freeze({
  experienceYearsMaximum: 50,
  labelLength: 80,
  locationLength: 100,
  locationsMaximum: 5,
  minTenureMonthsMaximum: 120,
  rationaleLength: 300,
  titleLength: 100,
  titlesMaximum: 8,
  titlesMinimum: 1,
  titleWordsMaximum: 6,
});

export type AutonomousSourcingRolePersonaSpec = Readonly<{
  schemaVersion: typeof autonomousSourcingRolePersonaSchemaVersion;
  titles: readonly string[];
  currentEmployers: readonly string[];
  employment: AutonomousSourcingPersonaEmployment;
  pastEmployers: readonly string[];
  locations: readonly string[];
  experienceYears: Readonly<{ min: number; max: number | null }>;
  minTenureMonths: number;
  educationLevel: AutonomousSourcingRolePersonaEducationLevel;
}>;

/** The label and the rationale are for people to read; nothing searches or checks their meaning. */
export type AutonomousSourcingRolePersona = Readonly<{
  label: string;
  rationale: string;
  spec: AutonomousSourcingRolePersonaSpec;
}>;

export const autonomousSourcingRolePersonaRefusalReasons = Object.freeze([
  "unknown_field",
  "shape_invalid",
  "title_invalid",
  "title_too_many_words",
  "title_sentence_punctuation",
  "title_verb_phrase",
  "title_duplicate",
  "location_invalid",
  "location_duplicate",
  "label_invalid",
  "rationale_invalid",
  "calendar_year",
  "protected_attribute",
  "titles_count",
  "current_employers_count",
  "past_employers_count",
  "employer_duplicate",
  "locations_count",
  "experience_years_invalid",
  "min_tenure_invalid",
  "no_title_in_band",
  "persona_count",
  "label_duplicate",
  "spec_duplicate",
  "employer_not_offered",
] as const);
export type AutonomousSourcingRolePersonaRefusalReason =
  (typeof autonomousSourcingRolePersonaRefusalReasons)[number];

/** `path` names the first offending place: `label`, `spec.titles[2]`, `personas[1].label`. */
export type AutonomousSourcingRolePersonaRefusal = Readonly<{
  outcome: "refused";
  reason: AutonomousSourcingRolePersonaRefusalReason;
  path: string;
}>;

export type AutonomousSourcingRolePersonaCheck =
  | Readonly<{ outcome: "accepted"; persona: AutonomousSourcingRolePersona }>
  | AutonomousSourcingRolePersonaRefusal;

export type AutonomousSourcingRolePersonaSetCheck =
  | Readonly<{
      outcome: "accepted";
      personas: readonly AutonomousSourcingRolePersona[];
    }>
  | AutonomousSourcingRolePersonaRefusal;

export type AutonomousSourcingRolePersonaRules = Readonly<{
  /** The `persona_source_companies_max` policy value. */
  sourceCompaniesMax: number;
  /** The band of the Role Brain version the round pinned; a round without one never reaches the check. */
  seniorityBand: RoleBrainSeniorityBand;
}>;

export type AutonomousSourcingRolePersonaSetRules = Readonly<{
  /** The `personas_per_role_max` policy value. */
  personasMax: number;
  /** The target companies offered to the writer, or the Role's target list for a Member edit. */
  targetCompanyIds: readonly string[];
}>;

const limits = autonomousSourcingRolePersonaLimits;

/**
 * Phrases that describe what a person did rather than what a title says. They
 * are matched as whole words, so "Ledger" and "Builder" pass, and a title such
 * as "LED Product Engineer" or "Product-Led Growth Manager" is over-refused:
 * the vectors record both.
 */
const titleVerbPhrasePattern =
  /(?<![\p{L}\p{N}])(?:worked\s+on|working\s+on|worked\s+at|worked\s+with|experience\s+with|experience\s+in|experienced\s+in|responsible\s+for|years\s+of|built|led|who)(?![\p{L}\p{N}])/iu;

function refuse(
  reason: AutonomousSourcingRolePersonaRefusalReason,
  path: string,
): AutonomousSourcingRolePersonaRefusal {
  return Object.freeze({ outcome: "refused", path, reason });
}

function codePointLength(text: string): number {
  return Array.from(text).length;
}

/** A non-empty, trimmed, NFC, control-free line of at most `maximum` characters. */
function isLine(text: string, maximum: number): boolean {
  return (
    text.length > 0 &&
    text === text.trim().normalize("NFC") &&
    !/[\p{Cc}\p{Cs}]/u.test(text) &&
    codePointLength(text) <= maximum
  );
}

/** Titles and places travel to the search provider, where `|` separates values. */
function isWireLine(text: string, maximum: number): boolean {
  return isLine(text, maximum) && !text.includes("|");
}

function textKey(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

function idKey(id: string): string {
  return id.toLowerCase();
}

function hasSentencePunctuation(title: string): boolean {
  if (/[!?;:"“”]/u.test(title)) return true;
  for (let index = title.indexOf("."); index >= 0;) {
    const before = title.slice(0, index);
    if (!/(?:^|[^\p{L}])\p{L}{1,5}$/u.test(before)) return true;
    index = title.indexOf(".", index + 1);
  }
  return false;
}

function titleWordCount(title: string): number {
  return title.split(/\s+/u).filter((token) => /[\p{L}\p{N}]/u.test(token))
    .length;
}

/**
 * Why a title does not look like a title, or null. Checked in this order: not a
 * line, calendar year, sentence punctuation, more than six words, verb phrase.
 * A period is allowed only right after an abbreviation of up to five letters
 * ("Sr. Engineer"); commas, parentheses, `&`, `/` and `-` are allowed.
 */
export function autonomousSourcingRolePersonaTitleRefusal(
  title: string,
): AutonomousSourcingRolePersonaRefusalReason | null {
  if (!isWireLine(title, limits.titleLength)) return "title_invalid";
  if (personaTextMentionsYear(title)) return "calendar_year";
  if (hasSentencePunctuation(title)) return "title_sentence_punctuation";
  if (titleWordCount(title) > limits.titleWordsMaximum) {
    return "title_too_many_words";
  }
  if (titleVerbPhrasePattern.test(title)) return "title_verb_phrase";
  return null;
}

function firstDuplicateIndex(
  values: readonly string[],
  keyOf: (value: string) => string,
): number {
  const seen = new Set<string>();
  for (const [index, value] of values.entries()) {
    const key = keyOf(value);
    if (seen.has(key)) return index;
    seen.add(key);
  }
  return -1;
}

function checkEmployers(
  employers: readonly string[],
  field: "currentEmployers" | "pastEmployers",
  minimum: number,
  maximum: number,
): AutonomousSourcingRolePersonaRefusal | null {
  const path = `spec.${field}`;
  if (employers.length < minimum || employers.length > maximum) {
    return refuse(
      field === "currentEmployers"
        ? "current_employers_count"
        : "past_employers_count",
      path,
    );
  }
  const duplicate = firstDuplicateIndex(employers, idKey);
  return duplicate < 0
    ? null
    : refuse("employer_duplicate", `${path}[${String(duplicate)}]`);
}

function isIntegerInRange(
  value: number,
  minimum: number,
  maximum: number,
): boolean {
  return Number.isInteger(value) && value >= minimum && value <= maximum;
}

function checkLabelAndRationale(
  persona: AutonomousSourcingRolePersona,
): AutonomousSourcingRolePersonaRefusal | null {
  if (!isLine(persona.label, limits.labelLength)) {
    return refuse("label_invalid", "label");
  }
  if (personaTextMentionsYear(persona.label)) {
    return refuse("calendar_year", "label");
  }
  if (!isLine(persona.rationale, limits.rationaleLength)) {
    return refuse("rationale_invalid", "rationale");
  }
  if (personaTextMentionsYear(persona.rationale)) {
    return refuse("calendar_year", "rationale");
  }
  return null;
}

function checkTitles(
  titles: readonly string[],
): AutonomousSourcingRolePersonaRefusal | null {
  if (
    titles.length < limits.titlesMinimum ||
    titles.length > limits.titlesMaximum
  ) {
    return refuse("titles_count", "spec.titles");
  }
  for (const [index, title] of titles.entries()) {
    const reason = autonomousSourcingRolePersonaTitleRefusal(title);
    if (reason !== null) return refuse(reason, `spec.titles[${String(index)}]`);
  }
  const duplicate = firstDuplicateIndex(titles, textKey);
  return duplicate < 0
    ? null
    : refuse("title_duplicate", `spec.titles[${String(duplicate)}]`);
}

function checkLocations(
  locations: readonly string[],
): AutonomousSourcingRolePersonaRefusal | null {
  if (locations.length > limits.locationsMaximum) {
    return refuse("locations_count", "spec.locations");
  }
  for (const [index, location] of locations.entries()) {
    const path = `spec.locations[${String(index)}]`;
    if (!isWireLine(location, limits.locationLength)) {
      return refuse("location_invalid", path);
    }
    if (personaTextMentionsYear(location)) return refuse("calendar_year", path);
  }
  const duplicate = firstDuplicateIndex(locations, textKey);
  return duplicate < 0
    ? null
    : refuse("location_duplicate", `spec.locations[${String(duplicate)}]`);
}

function checkNumbers(
  spec: AutonomousSourcingRolePersonaSpec,
): AutonomousSourcingRolePersonaRefusal | null {
  const { min, max } = spec.experienceYears;
  const yearsMaximum = limits.experienceYearsMaximum;
  if (
    !isIntegerInRange(min, 0, yearsMaximum) ||
    (max !== null && !isIntegerInRange(max, min, yearsMaximum))
  ) {
    return refuse("experience_years_invalid", "spec.experienceYears");
  }
  if (
    !isIntegerInRange(spec.minTenureMonths, 0, limits.minTenureMonthsMaximum)
  ) {
    return refuse("min_tenure_invalid", "spec.minTenureMonths");
  }
  return null;
}

/**
 * Whether one persona is valid, first failure wins: label, rationale, titles,
 * current employers, past employers, locations, years, tenure, then the band
 * clamp. An accepted persona is frozen and carries the clamped titles and
 * years; everything else is copied as given. A persona the clamp leaves
 * without a title is refused `no_title_in_band`.
 */
export function checkAutonomousSourcingRolePersona(
  persona: AutonomousSourcingRolePersona,
  rules: AutonomousSourcingRolePersonaRules,
): AutonomousSourcingRolePersonaCheck {
  const { spec } = persona;
  const refusal =
    checkLabelAndRationale(persona) ??
    checkTitles(spec.titles) ??
    checkEmployers(
      spec.currentEmployers,
      "currentEmployers",
      1,
      rules.sourceCompaniesMax,
    ) ??
    checkEmployers(
      spec.pastEmployers,
      "pastEmployers",
      0,
      rules.sourceCompaniesMax,
    ) ??
    checkLocations(spec.locations) ??
    checkNumbers(spec);
  if (refusal !== null) return refusal;

  const clamped = clampTitlesAndYearsToSeniorityBand(spec, rules.seniorityBand);
  if (clamped.titles.length === 0) {
    return refuse("no_title_in_band", "spec.titles");
  }
  return Object.freeze({
    outcome: "accepted",
    persona: Object.freeze({
      label: persona.label,
      rationale: persona.rationale,
      spec: Object.freeze({
        currentEmployers: Object.freeze([...spec.currentEmployers]),
        educationLevel: spec.educationLevel,
        employment: spec.employment,
        experienceYears: clamped.experienceYears,
        locations: Object.freeze([...spec.locations]),
        minTenureMonths: spec.minTenureMonths,
        pastEmployers: Object.freeze([...spec.pastEmployers]),
        schemaVersion: spec.schemaVersion,
        titles: clamped.titles,
      }),
    }),
  });
}

function sortedKeys(
  values: readonly string[],
  keyOf: (value: string) => string,
): string[] {
  return values.map(keyOf).sort();
}

/**
 * The canonical text two personas are compared by: the spec with titles and
 * places in lower-case NFC and every list sorted, so order and case never make
 * two specs different. Label and rationale are not part of it.
 */
export function autonomousSourcingRolePersonaSpecKey(
  spec: AutonomousSourcingRolePersonaSpec,
): string {
  return JSON.stringify({
    currentEmployers: sortedKeys(spec.currentEmployers, idKey),
    educationLevel: spec.educationLevel,
    employment: spec.employment,
    experienceYears: [spec.experienceYears.min, spec.experienceYears.max],
    locations: sortedKeys(spec.locations, textKey),
    minTenureMonths: spec.minTenureMonths,
    pastEmployers: sortedKeys(spec.pastEmployers, idKey),
    titles: sortedKeys(spec.titles, textKey),
  });
}

/**
 * Whether a set of personas, each already accepted by
 * `checkAutonomousSourcingRolePersona`, is valid together: the count is within
 * the policy maximum, every employer is one of the offered target companies,
 * labels differ and no two specs are equal. A refusal names the later persona.
 */
export function checkAutonomousSourcingRolePersonaSet(
  personas: readonly AutonomousSourcingRolePersona[],
  rules: AutonomousSourcingRolePersonaSetRules,
): AutonomousSourcingRolePersonaSetCheck {
  if (personas.length < 1 || personas.length > rules.personasMax) {
    return refuse("persona_count", "personas");
  }
  const offered = new Set(rules.targetCompanyIds.map(idKey));
  for (const [index, persona] of personas.entries()) {
    for (const field of ["currentEmployers", "pastEmployers"] as const) {
      const missing = persona.spec[field].findIndex(
        (id) => !offered.has(idKey(id)),
      );
      if (missing >= 0) {
        return refuse(
          "employer_not_offered",
          `personas[${String(index)}].spec.${field}[${String(missing)}]`,
        );
      }
    }
  }
  const duplicateLabel = firstDuplicateIndex(
    personas.map((persona) => persona.label),
    textKey,
  );
  if (duplicateLabel >= 0) {
    return refuse(
      "label_duplicate",
      `personas[${String(duplicateLabel)}].label`,
    );
  }
  const duplicateSpec = firstDuplicateIndex(
    personas.map((persona) =>
      autonomousSourcingRolePersonaSpecKey(persona.spec),
    ),
    (key) => key,
  );
  if (duplicateSpec >= 0) {
    return refuse("spec_duplicate", `personas[${String(duplicateSpec)}]`);
  }
  return Object.freeze({
    outcome: "accepted",
    personas: Object.freeze([...personas]),
  });
}

/**
 * The offered target companies no persona covers, in the order offered and
 * without repeats. Searches run once per source company, so only a persona's
 * `currentEmployers` cover a company; one named only in `pastEmployers` stays
 * uncovered.
 */
export function listAutonomousSourcingRolePersonaUncoveredCompanies(
  offeredTargetCompanyIds: readonly string[],
  personas: readonly AutonomousSourcingRolePersona[],
): readonly string[] {
  const covered = new Set(
    personas.flatMap((persona) => persona.spec.currentEmployers.map(idKey)),
  );
  const seen = new Set<string>();
  const uncovered: string[] = [];
  for (const id of offeredTargetCompanyIds) {
    const key = idKey(id);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!covered.has(key)) uncovered.push(id);
  }
  return Object.freeze(uncovered);
}
