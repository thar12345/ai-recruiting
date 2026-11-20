import {
  autonomousSourcingPersonaEmployments,
  autonomousSourcingPersonaLimits,
  autonomousSourcingPersonaSchemaVersion,
  autonomousSourcingPersonaSourceGroups,
  personaTextMentionsYear,
} from "@provena/domain";
import { z } from "zod";

import { textMentionsProtectedAttribute } from "./sourcing-checklist.ts";
import { isCanonicalWireLiteral } from "./sourcing-search-spec.ts";

/**
 * PRO-633. What the persona agent is allowed to return for one target company:
 * the part of a search persona only a model can decide. The company and the
 * source group are not in it, because they come from the target row, and a null
 * employment or tenure means "the default", which code fills in.
 *
 * Output that does not match exactly is invalid, never repaired: a cut-off or
 * reworded list of titles would read as a different search.
 */

const limits = autonomousSourcingPersonaLimits;

const employmentSchema = z.enum(autonomousSourcingPersonaEmployments);

function textWithoutYear(value: string): boolean {
  return !personaTextMentionsYear(value);
}

const yearFreeMessage =
  "A persona states experience in years, never a calendar year.";

const titleSchema = z
  .string()
  .max(limits.titleLength)
  .refine(isCanonicalWireLiteral, "A title must be a trimmed single line.")
  .refine(textWithoutYear, yearFreeMessage);

const locationSchema = z
  .string()
  .max(limits.locationLength)
  .refine(isCanonicalWireLiteral, "A location must be a trimmed single line.")
  .refine(textWithoutYear, yearFreeMessage);

const educationSchema = z
  .string()
  .max(limits.educationLength)
  .refine(isCanonicalWireLiteral, "Education must be a trimmed single line.")
  .refine(textWithoutYear, yearFreeMessage);

/** One trimmed, control-free line. A rationale may be longer than a wire literal. */
function isSingleLine(value: string): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

const rationaleSchema = z
  .string()
  .max(limits.rationaleLength)
  .refine(isSingleLine, "A rationale must be one trimmed line.");

const experienceYearsSchema = z
  .object({
    max: z.number().int().min(0).max(limits.experienceYearsMaximum).nullable(),
    min: z.number().int().min(0).max(limits.experienceYearsMaximum),
  })
  .strict()
  .refine((range) => range.max === null || range.min <= range.max, {
    message: "The experience range must not end before it starts.",
  });

const minTenureMonthsSchema = z
  .number()
  .int()
  .min(0)
  .max(limits.minTenureMonthsMaximum);

const titlesSchema = z
  .array(titleSchema)
  .min(limits.titlesMinimum)
  .max(limits.titlesMaximum)
  .refine(
    (titles) =>
      new Set(titles.map((title) => title.toLowerCase())).size ===
      titles.length,
    { message: "Titles must be different from each other." },
  );

export const autonomousSourcingPersonaAgentOutputSchema = z
  .object({
    education: educationSchema.nullable(),
    employment: employmentSchema.nullable(),
    experienceYears: experienceYearsSchema,
    locations: z.array(locationSchema).max(limits.locationsMaximum),
    minTenureMonths: minTenureMonthsSchema.nullable(),
    rationale: rationaleSchema,
    titles: titlesSchema,
  })
  .strict();

export type AutonomousSourcingPersonaAgentOutput = z.infer<
  typeof autonomousSourcingPersonaAgentOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1 and sent unchanged to OpenAI in
 * strict mode: every key is required and nothing else is allowed. The Zod
 * boundary above stays authoritative for what the provider returns.
 */
export const autonomousSourcingPersonaAgentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    education: {
      maxLength: limits.educationLength,
      minLength: 1,
      type: ["string", "null"],
    },
    employment: {
      enum: [...autonomousSourcingPersonaEmployments, null],
      type: ["string", "null"],
    },
    experienceYears: {
      additionalProperties: false,
      properties: {
        max: {
          maximum: limits.experienceYearsMaximum,
          minimum: 0,
          type: ["integer", "null"],
        },
        min: {
          maximum: limits.experienceYearsMaximum,
          minimum: 0,
          type: "integer",
        },
      },
      required: ["min", "max"],
      type: "object",
    },
    locations: {
      items: { maxLength: limits.locationLength, minLength: 1, type: "string" },
      maxItems: limits.locationsMaximum,
      type: "array",
    },
    minTenureMonths: {
      maximum: limits.minTenureMonthsMaximum,
      minimum: 0,
      type: ["integer", "null"],
    },
    rationale: {
      maxLength: limits.rationaleLength,
      minLength: 1,
      type: "string",
    },
    titles: {
      items: { maxLength: limits.titleLength, minLength: 1, type: "string" },
      maxItems: limits.titlesMaximum,
      minItems: limits.titlesMinimum,
      type: "array",
    },
  },
  required: [
    "employment",
    "titles",
    "locations",
    "experienceYears",
    "minTenureMonths",
    "education",
    "rationale",
  ],
  type: "object",
} as const);

/** The persona as stored in `persona_versions.persona_json`: exactly these keys. */
export const autonomousSourcingStoredPersonaSchema = z
  .object({
    company: z
      .object({
        providerCompanyId: z.string().min(1).max(64),
        targetCompanyId: z.uuid(),
      })
      .strict(),
    education: educationSchema.nullable(),
    employment: employmentSchema,
    experienceYears: experienceYearsSchema,
    locations: z.array(locationSchema).max(limits.locationsMaximum),
    minTenureMonths: minTenureMonthsSchema,
    rationale: rationaleSchema,
    schemaVersion: z.literal(autonomousSourcingPersonaSchemaVersion),
    sourceGroup: z.enum(autonomousSourcingPersonaSourceGroups),
    titles: titlesSchema,
  })
  .strict();

export type AutonomousSourcingStoredPersonaJson = z.infer<
  typeof autonomousSourcingStoredPersonaSchema
>;

/**
 * The one place the engine decides that a piece of persona text asks for, or
 * states, an age, a generation or a gender. The persona screen, and the Role
 * Brain text it reads, both go through here, so a later widening of the screen
 * changes this function and nothing else. Today it is the chat sourcing
 * screen: age and gender only, leaning to refusing.
 */
export function autonomousSourcingPersonaTextMentionsProtectedAttribute(
  text: string,
): boolean {
  return textMentionsProtectedAttribute(text);
}

export type AutonomousSourcingPersonaProtectedAttributeFinding = Readonly<{
  /** `titles[2]`, `locations[0]`, `education` or `rationale`. */
  path: string;
}>;

/**
 * Every place in a persona whose text mentions a protected attribute. Checked in
 * code before a persona is saved, never left to the prompt.
 */
export function autonomousSourcingPersonaProtectedAttributeFindings(
  persona: Readonly<{
    titles: readonly string[];
    locations: readonly string[];
    education: string | null;
    rationale: string;
  }>,
): readonly AutonomousSourcingPersonaProtectedAttributeFinding[] {
  const findings: AutonomousSourcingPersonaProtectedAttributeFinding[] = [];
  persona.titles.forEach((title, index) => {
    if (autonomousSourcingPersonaTextMentionsProtectedAttribute(title)) {
      findings.push({ path: `titles[${index}]` });
    }
  });
  persona.locations.forEach((location, index) => {
    if (autonomousSourcingPersonaTextMentionsProtectedAttribute(location)) {
      findings.push({ path: `locations[${index}]` });
    }
  });
  if (
    persona.education !== null &&
    autonomousSourcingPersonaTextMentionsProtectedAttribute(persona.education)
  ) {
    findings.push({ path: "education" });
  }
  if (
    autonomousSourcingPersonaTextMentionsProtectedAttribute(persona.rationale)
  ) {
    findings.push({ path: "rationale" });
  }
  return Object.freeze(findings);
}

/**
 * The one place the engine decides that the text it is about to send an Exa
 * people search asks for an age, a generation or a gender. A later widening of
 * the screen changes this function and nothing else. Checked in code over the
 * whole query, never left to the persona's own screen, because the query adds
 * a company name and a place the persona text never held.
 */
export function autonomousSourcingSearchQueryMentionsProtectedAttribute(
  query: string,
): boolean {
  return textMentionsProtectedAttribute(query);
}

/**
 * Why a search did not store people it returned or was not sent: the closed
 * set the searches table's failure_reason check holds. The first eleven are the
 * provider error codes of one Exa call.
 */
export const autonomousSourcingSearchFailureReasons = Object.freeze([
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
  "search_interrupted",
  "search_outcome_unknown",
  "results_not_stored",
  "query_refused",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "not_enabled",
  "role_inactive",
  "not_reached",
  "configuration_unavailable",
] as const);

export type AutonomousSourcingSearchFailureReason =
  (typeof autonomousSourcingSearchFailureReasons)[number];

/**
 * Why a returned profile was dropped before storage: the keys of a search's
 * drop counts. A dropped profile is a number here and nothing else.
 */
export const autonomousSourcingSearchDropReasons = Object.freeze([
  "quarantined",
  "employer",
  "title",
  "location",
  "experience",
  "tenure",
  "suppressed",
  "pipeline",
  "duplicate",
  "identityConflict",
  "redactedProfile",
] as const);

export type AutonomousSourcingSearchDropReason =
  (typeof autonomousSourcingSearchDropReasons)[number];
