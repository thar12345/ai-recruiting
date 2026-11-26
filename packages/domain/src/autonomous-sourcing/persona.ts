/**
 * The search persona the autonomous sourcing engine writes for one target
 * company: who to look for there, in plain terms. The persona agent returns the
 * part only a model can decide (titles, locations, experience, tenure,
 * education, rationale). The company and the source group always come from the
 * target row, and the defaults for employment and tenure are applied here, so
 * neither depends on what the prompt asked for.
 */

import {
  autonomousSourcingTargetSourceGroups,
  type AutonomousSourcingTargetSourceGroup,
} from "./target-list.ts";

export const autonomousSourcingPersonaSchemaVersion = 1 as const;

export const autonomousSourcingPersonaEmployments = [
  "current",
  "former",
  "either",
] as const;
export type AutonomousSourcingPersonaEmployment =
  (typeof autonomousSourcingPersonaEmployments)[number];

export const autonomousSourcingPersonaSourceGroups =
  autonomousSourcingTargetSourceGroups;
export type AutonomousSourcingPersonaSourceGroup =
  AutonomousSourcingTargetSourceGroup;

/** People are searched for where they work now unless the Role Brain says otherwise. */
export const defaultPersonaEmployment: AutonomousSourcingPersonaEmployment =
  "current";

/** A profile must have held its role at the company this long, in months. */
export const defaultPersonaMinTenureMonths = 12;

export const autonomousSourcingPersonaLimits = Object.freeze({
  educationLength: 200,
  experienceYearsMaximum: 50,
  locationLength: 100,
  locationsMaximum: 5,
  minTenureMonthsMaximum: 120,
  rationaleLength: 300,
  titleLength: 100,
  titlesMaximum: 8,
  titlesMinimum: 1,
});

/** What the persona agent returns, before code fills in the rest. */
export type AutonomousSourcingPersonaDraft = Readonly<{
  employment: AutonomousSourcingPersonaEmployment | null;
  titles: readonly string[];
  locations: readonly string[];
  experienceYears: Readonly<{ min: number; max: number | null }>;
  minTenureMonths: number | null;
  education: string | null;
  rationale: string;
}>;

/** The persona as it is stored and shown. */
export type AutonomousSourcingStoredPersona = Readonly<{
  schemaVersion: typeof autonomousSourcingPersonaSchemaVersion;
  company: Readonly<{ targetCompanyId: string; providerCompanyId: string }>;
  employment: AutonomousSourcingPersonaEmployment;
  titles: readonly string[];
  locations: readonly string[];
  experienceYears: Readonly<{ min: number; max: number | null }>;
  minTenureMonths: number;
  education: string | null;
  sourceGroup: AutonomousSourcingPersonaSourceGroup;
  rationale: string;
}>;

export type AutonomousSourcingPersonaTarget = Readonly<{
  targetCompanyId: string;
  providerCompanyId: string;
  sourceGroup: AutonomousSourcingPersonaSourceGroup;
}>;

/**
 * True when the text carries a four-digit year. A graduation or start year is a
 * proxy for age, so a persona states experience as a number of years and never
 * as a calendar year.
 */
export function personaTextMentionsYear(text: string): boolean {
  return /(?<!\d)(?:19|20)\d{2}(?!\d)/u.test(text);
}

/**
 * The stored persona for a validated draft. Employment defaults to current and
 * the minimum tenure to 12 months when the agent left them out. The company and
 * the source group come from the target, never from the agent.
 */
export function completeAutonomousSourcingPersona(
  draft: AutonomousSourcingPersonaDraft,
  target: AutonomousSourcingPersonaTarget,
): AutonomousSourcingStoredPersona {
  return Object.freeze({
    company: Object.freeze({
      providerCompanyId: target.providerCompanyId,
      targetCompanyId: target.targetCompanyId,
    }),
    education: draft.education,
    employment: draft.employment ?? defaultPersonaEmployment,
    experienceYears: Object.freeze({
      max: draft.experienceYears.max,
      min: draft.experienceYears.min,
    }),
    locations: Object.freeze([...draft.locations]),
    minTenureMonths: draft.minTenureMonths ?? defaultPersonaMinTenureMonths,
    rationale: draft.rationale,
    schemaVersion: autonomousSourcingPersonaSchemaVersion,
    sourceGroup: target.sourceGroup,
    titles: Object.freeze([...draft.titles]),
  });
}
