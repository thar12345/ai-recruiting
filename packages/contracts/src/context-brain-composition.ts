import {
  contextBrainCompanySections,
  contextBrainCompositionConflictsMaximum,
  contextBrainCompositionItemsPerSectionMaximum,
  contextBrainCompositionRefsPerItemMaximum,
  contextBrainCoverages,
  contextBrainItemTextMaximumCharacters,
} from "@provena/domain";
import { z } from "zod";

export const contextBrainCompositionSchemaVersion = 1;

const factRefPattern = "^f[1-9][0-9]{0,3}$";
const webRefPattern = "^w[1-9][0-9]{0,3}$";
const previousRefPattern = "^p[1-9][0-9]{0,2}$";
const anyRefPattern = "^[fw][1-9][0-9]{0,3}$";

const contextBrainCompositionItemSchema = z
  .object({
    text: z.string().min(1).max(contextBrainItemTextMaximumCharacters),
    factRefs: z
      .array(z.string().regex(new RegExp(factRefPattern, "u")))
      .max(contextBrainCompositionRefsPerItemMaximum),
    webRefs: z
      .array(z.string().regex(new RegExp(webRefPattern, "u")))
      .max(contextBrainCompositionRefsPerItemMaximum),
    previousRef: z
      .string()
      .regex(new RegExp(previousRefPattern, "u"))
      .nullable(),
    contradictsPrevious: z.boolean(),
  })
  .strict();

/**
 * What the model returns for a Company Brain build: for each section it covers, the items it
 * proposes, each naming the client facts (`f<n>`) and web research items (`w<n>`) it rests on, and
 * the disagreements it saw between two of them. Strict, so a key the prompt did not ask for is an
 * invalid answer. Whether an item stands is decided afterwards in code: a reference that names
 * nothing the build was given drops the item, and the evidence is built from the references, never
 * taken from the model.
 */
export const contextBrainCompositionOutputSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            section: z.enum(contextBrainCompanySections),
            coverage: z.enum(contextBrainCoverages),
            items: z
              .array(contextBrainCompositionItemSchema)
              .max(contextBrainCompositionItemsPerSectionMaximum),
          })
          .strict(),
      )
      .min(1)
      .max(contextBrainCompanySections.length),
    conflicts: z
      .array(
        z
          .object({
            section: z.enum(contextBrainCompanySections),
            refs: z.tuple([
              z.string().regex(new RegExp(anyRefPattern, "u")),
              z.string().regex(new RegExp(anyRefPattern, "u")),
            ]),
          })
          .strict(),
      )
      .max(contextBrainCompositionConflictsMaximum),
  })
  .strict();

export type ContextBrainCompositionOutput = z.infer<
  typeof contextBrainCompositionOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1 of `company_context_brain_composition`. Every
 * property is required and `previousRef` is the only nullable one, as strict structured output
 * asks. The runtime Zod boundary above stays authoritative for the provider's answer, and the
 * migration embeds this same document (`scripts/database/context-brain-build-catalogue.test.ts`
 * compares them).
 */
export const contextBrainCompositionJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    conflicts: {
      items: {
        additionalProperties: false,
        properties: {
          refs: {
            items: { pattern: anyRefPattern, type: "string" },
            maxItems: 2,
            minItems: 2,
            type: "array",
          },
          section: { enum: contextBrainCompanySections, type: "string" },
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
                webRefs: {
                  items: { pattern: webRefPattern, type: "string" },
                  maxItems: contextBrainCompositionRefsPerItemMaximum,
                  type: "array",
                },
              },
              required: [
                "text",
                "factRefs",
                "webRefs",
                "previousRef",
                "contradictsPrevious",
              ],
              type: "object",
            },
            maxItems: contextBrainCompositionItemsPerSectionMaximum,
            type: "array",
          },
          section: { enum: contextBrainCompanySections, type: "string" },
        },
        required: ["section", "coverage", "items"],
        type: "object",
      },
      maxItems: contextBrainCompanySections.length,
      minItems: 1,
      type: "array",
    },
  },
  required: ["sections", "conflicts"],
  type: "object",
} as const);
