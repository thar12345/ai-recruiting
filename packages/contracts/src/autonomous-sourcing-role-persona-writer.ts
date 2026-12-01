import {
  autonomousSourcingPersonaEmployments,
  autonomousSourcingRolePersonaEducationLevels,
  autonomousSourcingRolePersonaLimits,
  findAutonomousSourcingPolicySetting,
} from "@provena/domain";
import { z } from "zod";

/**
 * PRO-784. What the Role persona writer is allowed to return: the set of personas of one Role,
 * as refs to companies and to existing personas, never ids. `keep` names the agent personas the
 * writer leaves as they are, and each `personas` item either replaces one of them (`replaces`) or
 * is new (`null`); an agent persona named by neither is retired. A Member-held persona is fixed
 * context and has no place in the answer.
 *
 * The shape is strict and the spec has exactly SL-03's eight objective fields, so a must-have, a
 * skill or any other free-text criterion has no key to sit in. The schema checks structure only:
 * what a title, a place or a company may be is decided in code by the domain's validators, which
 * name the refused place so the repair turn can say what to fix.
 */

function policyCeiling(key: string): number {
  const setting = findAutonomousSourcingPolicySetting(key);
  if (setting?.kind !== "integer") {
    throw new Error(
      `${key} is not an integer setting of the policy catalogue.`,
    );
  }
  return setting.maximum;
}

const personaLimits = autonomousSourcingRolePersonaLimits;

/**
 * The ceilings of the policy catalogue, not defaults: code applies the values the run pinned, and
 * the schema only refuses an answer no policy could allow.
 */
export const autonomousSourcingRolePersonaWriterLimits = Object.freeze({
  employersMaximum: policyCeiling("persona_source_companies_max"),
  keepMaximum: policyCeiling("personas_per_role_max"),
  labelLength: personaLimits.labelLength,
  locationLength: personaLimits.locationLength,
  locationsMaximum: personaLimits.locationsMaximum,
  personasMaximum: policyCeiling("personas_per_role_max"),
  rationaleLength: personaLimits.rationaleLength,
  titleLength: personaLimits.titleLength,
  titlesMaximum: personaLimits.titlesMaximum,
});

const limits = autonomousSourcingRolePersonaWriterLimits;

/** `t1` to `t999`: a target company the writer was offered. */
export const autonomousSourcingRolePersonaWriterCompanyRefPattern =
  /^t[1-9][0-9]{0,2}$/u;
/** `p1` to `p99`: a persona the Role has. */
export const autonomousSourcingRolePersonaWriterPersonaRefPattern =
  /^p[1-9][0-9]?$/u;

const companyRefSchema = z
  .string()
  .regex(autonomousSourcingRolePersonaWriterCompanyRefPattern);
const personaRefSchema = z
  .string()
  .regex(autonomousSourcingRolePersonaWriterPersonaRefPattern);

export const autonomousSourcingRolePersonaWriterAnswerSchema = z
  .object({
    keep: z.array(personaRefSchema).max(limits.keepMaximum),
    personas: z
      .array(
        z
          .object({
            label: z.string().max(limits.labelLength),
            rationale: z.string().max(limits.rationaleLength),
            replaces: personaRefSchema.nullable(),
            spec: z
              .object({
                currentEmployers: z
                  .array(companyRefSchema)
                  .max(limits.employersMaximum),
                educationLevel: z.enum(
                  autonomousSourcingRolePersonaEducationLevels,
                ),
                employment: z.enum(autonomousSourcingPersonaEmployments),
                experienceYears: z
                  .object({
                    max: z.number().int().nullable(),
                    min: z.number().int(),
                  })
                  .strict(),
                locations: z
                  .array(z.string().max(limits.locationLength))
                  .max(limits.locationsMaximum),
                minTenureMonths: z.number().int(),
                pastEmployers: z
                  .array(companyRefSchema)
                  .max(limits.employersMaximum),
                titles: z
                  .array(z.string().max(limits.titleLength))
                  .max(limits.titlesMaximum),
              })
              .strict(),
          })
          .strict(),
      )
      .max(limits.personasMaximum),
  })
  .strict();

export type AutonomousSourcingRolePersonaWriterAnswer = z.infer<
  typeof autonomousSourcingRolePersonaWriterAnswerSchema
>;

/**
 * JSON Schema persisted with prompt version 1 and sent unchanged to OpenAI in strict mode: every
 * key is required, nothing else is allowed, and a nullable value is `anyOf` the type and null. The
 * Zod boundary above stays authoritative for what the provider returns.
 */
export const autonomousSourcingRolePersonaWriterJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    keep: {
      items: {
        pattern: autonomousSourcingRolePersonaWriterPersonaRefPattern.source,
        type: "string",
      },
      maxItems: limits.keepMaximum,
      type: "array",
    },
    personas: {
      items: {
        additionalProperties: false,
        properties: {
          label: { maxLength: limits.labelLength, type: "string" },
          rationale: { maxLength: limits.rationaleLength, type: "string" },
          replaces: {
            anyOf: [
              {
                pattern:
                  autonomousSourcingRolePersonaWriterPersonaRefPattern.source,
                type: "string",
              },
              { type: "null" },
            ],
          },
          spec: {
            additionalProperties: false,
            properties: {
              currentEmployers: {
                items: {
                  pattern:
                    autonomousSourcingRolePersonaWriterCompanyRefPattern.source,
                  type: "string",
                },
                maxItems: limits.employersMaximum,
                type: "array",
              },
              educationLevel: {
                enum: [...autonomousSourcingRolePersonaEducationLevels],
                type: "string",
              },
              employment: {
                enum: [...autonomousSourcingPersonaEmployments],
                type: "string",
              },
              experienceYears: {
                additionalProperties: false,
                properties: {
                  max: { anyOf: [{ type: "integer" }, { type: "null" }] },
                  min: { type: "integer" },
                },
                required: ["min", "max"],
                type: "object",
              },
              locations: {
                items: { maxLength: limits.locationLength, type: "string" },
                maxItems: limits.locationsMaximum,
                type: "array",
              },
              minTenureMonths: { type: "integer" },
              pastEmployers: {
                items: {
                  pattern:
                    autonomousSourcingRolePersonaWriterCompanyRefPattern.source,
                  type: "string",
                },
                maxItems: limits.employersMaximum,
                type: "array",
              },
              titles: {
                items: { maxLength: limits.titleLength, type: "string" },
                maxItems: limits.titlesMaximum,
                type: "array",
              },
            },
            required: [
              "titles",
              "currentEmployers",
              "employment",
              "pastEmployers",
              "locations",
              "experienceYears",
              "minTenureMonths",
              "educationLevel",
            ],
            type: "object",
          },
        },
        required: ["replaces", "label", "rationale", "spec"],
        type: "object",
      },
      maxItems: limits.personasMaximum,
      type: "array",
    },
  },
  required: ["keep", "personas"],
  type: "object",
} as const);
