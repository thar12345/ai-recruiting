import {
  contextBrainCompanySections,
  contextBrainRoleSections,
  contextExtractionFactsPerWindowMaximum,
  contextFactQuoteMaximumCharacters,
  contextFactQuotesPerFactMaximum,
  contextFactStatementMaximumCharacters,
  contextFactSubjects,
} from "@provena/domain";
import { z } from "zod";

export const contextItemExtractionSchemaVersion = 1;

/** Every section a fact may name, the Company sections first, then the Role sections. */
export const contextItemExtractionSectionNames = Object.freeze([
  ...contextBrainCompanySections,
  ...contextBrainRoleSections,
] as const);

const contextItemExtractionFactSchema = z
  .object({
    scope: z.enum(["company", "role"]),
    roleRef: z.string().min(1).max(40).nullable(),
    section: z.enum(contextItemExtractionSectionNames),
    subject: z.enum(contextFactSubjects),
    statement: z.string().min(1).max(contextFactStatementMaximumCharacters),
    quotes: z
      .array(
        z
          .object({
            segment: z.number().int().min(1),
            text: z.string().min(1).max(contextFactQuoteMaximumCharacters),
          })
          .strict(),
      )
      .min(1)
      .max(contextFactQuotesPerFactMaximum),
  })
  .strict();

/**
 * What the model returns for one window of an item. Strict, so a key the prompt did not ask for
 * is an invalid answer. Whether a fact is kept is decided afterwards by the quote check in code.
 */
export const contextItemExtractionOutputSchema = z
  .object({
    facts: z
      .array(contextItemExtractionFactSchema)
      .max(contextExtractionFactsPerWindowMaximum),
  })
  .strict();

export type ContextItemExtractionOutput = z.infer<
  typeof contextItemExtractionOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1 of `context_item_extraction`. Every property is
 * required and `roleRef` is the only nullable one, as strict structured output asks. The runtime
 * Zod boundary above stays authoritative for the provider's answer, and the migration embeds this
 * same document (`scripts/database/context-item-extraction-catalogue.test.ts` compares them).
 */
export const contextItemExtractionJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    facts: {
      items: {
        additionalProperties: false,
        properties: {
          quotes: {
            items: {
              additionalProperties: false,
              properties: {
                segment: { minimum: 1, type: "integer" },
                text: {
                  maxLength: contextFactQuoteMaximumCharacters,
                  minLength: 1,
                  type: "string",
                },
              },
              required: ["segment", "text"],
              type: "object",
            },
            maxItems: contextFactQuotesPerFactMaximum,
            minItems: 1,
            type: "array",
          },
          roleRef: { maxLength: 40, minLength: 1, type: ["string", "null"] },
          scope: { enum: ["company", "role"], type: "string" },
          section: { enum: contextItemExtractionSectionNames, type: "string" },
          statement: {
            maxLength: contextFactStatementMaximumCharacters,
            minLength: 1,
            type: "string",
          },
          subject: { enum: contextFactSubjects, type: "string" },
        },
        required: [
          "scope",
          "roleRef",
          "section",
          "subject",
          "statement",
          "quotes",
        ],
        type: "object",
      },
      maxItems: contextExtractionFactsPerWindowMaximum,
      type: "array",
    },
  },
  required: ["facts"],
  type: "object",
} as const);
