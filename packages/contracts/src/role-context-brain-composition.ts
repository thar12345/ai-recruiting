import {
  contextBrainCompositionConflictsMaximum,
  contextBrainCompositionItemsPerSectionMaximum,
  contextBrainCompositionRefsPerItemMaximum,
  contextBrainCoverages,
  contextBrainItemTextMaximumCharacters,
  contextBrainRoleSections,
  roleBrainSeniorityLevels,
  roleBrainSeniorityYearsMaximum,
} from "@provena/domain";
import { z } from "zod";

export const roleContextBrainCompositionSchemaVersion = 1;

const factRefPattern = "^f[1-9][0-9]{0,3}$";
const previousRefPattern = "^p[1-9][0-9]{0,2}$";

const factRefSchema = z.string().regex(new RegExp(factRefPattern, "u"));
const factRefsSchema = z
  .array(factRefSchema)
  .min(1)
  .max(contextBrainCompositionRefsPerItemMaximum);

const roleContextBrainCompositionItemSchema = z
  .object({
    text: z.string().min(1).max(contextBrainItemTextMaximumCharacters),
    factRefs: factRefsSchema,
    previousRef: z
      .string()
      .regex(new RegExp(previousRefPattern, "u"))
      .nullable(),
    contradictsPrevious: z.boolean(),
  })
  .strict();

const roleSeniorityBandProposalSchema = z
  .object({
    levelMin: z.enum(roleBrainSeniorityLevels),
    levelMax: z.enum(roleBrainSeniorityLevels),
    yearsMin: z.number().int().min(0).max(roleBrainSeniorityYearsMaximum),
    yearsMax: z.number().int().min(0).max(roleBrainSeniorityYearsMaximum),
    factRefs: factRefsSchema,
  })
  .strict();

/**
 * What the model returns for a Role Brain build: for each of the nine Role sections it covers, the
 * items it proposes, each naming the facts (`f<n>`) of the Role it rests on, the disagreements it
 * saw between two facts, and a seniority band with the facts that support it, or null when they
 * support none. Strict, so a key the prompt did not ask for is an invalid answer. Whether an item or
 * the band stands is decided afterwards in code: a reference that names nothing the build was given
 * drops the item, and the evidence is built from the references, never taken from the model.
 */
export const roleContextBrainCompositionOutputSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            section: z.enum(contextBrainRoleSections),
            coverage: z.enum(contextBrainCoverages),
            items: z
              .array(roleContextBrainCompositionItemSchema)
              .max(contextBrainCompositionItemsPerSectionMaximum),
          })
          .strict(),
      )
      .min(1)
      .max(contextBrainRoleSections.length),
    conflicts: z
      .array(
        z
          .object({
            section: z.enum(contextBrainRoleSections),
            refs: z.tuple([factRefSchema, factRefSchema]),
          })
          .strict(),
      )
      .max(contextBrainCompositionConflictsMaximum),
    seniorityBand: roleSeniorityBandProposalSchema.nullable(),
  })
  .strict();

export type RoleContextBrainCompositionOutput = z.infer<
  typeof roleContextBrainCompositionOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1 of `role_context_brain_composition`. Every property
 * is required; `previousRef` and `seniorityBand` are the nullable ones, as strict structured output
 * asks. The runtime Zod boundary above stays authoritative for the provider's answer, and the
 * migration embeds this same document (`scripts/database/context-brain-build-catalogue.test.ts`
 * compares them).
 */
export const roleContextBrainCompositionJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    conflicts: {
      items: {
        additionalProperties: false,
        properties: {
          refs: {
            items: { pattern: factRefPattern, type: "string" },
            maxItems: 2,
            minItems: 2,
            type: "array",
          },
          section: { enum: contextBrainRoleSections, type: "string" },
        },
        required: ["section", "refs"],
        type: "object",
      },
      maxItems: contextBrainCompositionConflictsMaximum,
      type: "array",
    },
    sections: {
      items: {
        additionalProperties: false,
        properties: {
          coverage: { enum: contextBrainCoverages, type: "string" },
          items: {
            items: {
              additionalProperties: false,
              properties: {
                contradictsPrevious: { type: "boolean" },
                factRefs: {
                  items: { pattern: factRefPattern, type: "string" },
                  maxItems: contextBrainCompositionRefsPerItemMaximum,
                  minItems: 1,
                  type: "array",
                },
                previousRef: {
                  pattern: previousRefPattern,
                  type: ["string", "null"],
                },
                text: {
                  maxLength: contextBrainItemTextMaximumCharacters,
                  minLength: 1,
                  type: "string",
                },
              },
              required: [
                "text",
                "factRefs",
                "previousRef",
                "contradictsPrevious",
              ],
              type: "object",
            },
            maxItems: contextBrainCompositionItemsPerSectionMaximum,
            type: "array",
          },
          section: { enum: contextBrainRoleSections, type: "string" },
        },
        required: ["section", "coverage", "items"],
        type: "object",
      },
      maxItems: contextBrainRoleSections.length,
      minItems: 1,
      type: "array",
    },
    seniorityBand: {
      anyOf: [
        {
          additionalProperties: false,
          properties: {
            factRefs: {
              items: { pattern: factRefPattern, type: "string" },
              maxItems: contextBrainCompositionRefsPerItemMaximum,
              minItems: 1,
              type: "array",
            },
            levelMax: { enum: roleBrainSeniorityLevels, type: "string" },
            levelMin: { enum: roleBrainSeniorityLevels, type: "string" },
            yearsMax: {
              maximum: roleBrainSeniorityYearsMaximum,
              minimum: 0,
              type: "integer",
            },
            yearsMin: {
              maximum: roleBrainSeniorityYearsMaximum,
              minimum: 0,
              type: "integer",
            },
          },
          required: [
            "levelMin",
            "levelMax",
            "yearsMin",
            "yearsMax",
            "factRefs",
          ],
          type: "object",
        },
        { type: "null" },
      ],
    },
  },
  required: ["sections", "conflicts", "seniorityBand"],
  type: "object",
} as const);
