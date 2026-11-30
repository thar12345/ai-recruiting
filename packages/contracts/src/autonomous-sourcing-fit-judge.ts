import {
  autonomousSourcingFitBases,
  autonomousSourcingFitConfidences,
  autonomousSourcingReadings,
  autonomousSourcingVerdicts,
  resolveAutonomousSourcingFitAnswer,
  type AutonomousSourcingFitJudgeBrief,
  type AutonomousSourcingFitResolution,
  type AutonomousSourcingSeniorityFit,
} from "@provena/domain";
import { z } from "zod";

import {
  autonomousSourcingJudgeAntiPatternIdPattern,
  autonomousSourcingJudgeMustHaveIdPattern,
} from "./autonomous-sourcing-judgement.ts";
import { autonomousSourcingTextMentionsProtectedAttribute } from "./autonomous-sourcing-protected-attribute.ts";

/**
 * What the fit judge is allowed to return for one profile: a reading, a basis,
 * quotes and, for an inferred reading, one line of inference for each
 * must-have; a reading with quotes for each nice-to-have; the anti-patterns it
 * found with their quotes; and a verdict, a reason, one line on what is still to
 * check and a confidence. The model sees short ids (`m1`, `n1`, `a1`) and never
 * a person, result or Role Brain item identifier; code maps them back.
 *
 * Output that does not match exactly is invalid and is not repaired here. What
 * valid output is worth is decided in code afterwards
 * (`resolveAutonomousSourcingFitAnswer`), with the protected attribute screen
 * applied to the reason, the still-to-check line, every inference and every
 * quote.
 */

export const autonomousSourcingFitJudgeLimits = Object.freeze({
  antiPatternsMaximum: 20,
  inferenceLength: 200,
  mustHavesMaximum: 20,
  niceToHavesMaximum: 20,
  quoteLength: 300,
  quotesMaximum: 3,
  reasonLength: 300,
  stillToCheckLength: 200,
});

const limits = autonomousSourcingFitJudgeLimits;

/**
 * The version of the profile projection the fit judge is given: the next number in the judge's
 * projection sequence, since version 1 is the batch judge's. Any change to
 * `toAutonomousSourcingFitProfile` bumps it, and each fit judgement stores it. Version 2 is
 * version 1 without an employment entry's company id and without the current employer's
 * description.
 */
export const autonomousSourcingFitProfileProjectionVersion = 2 as const;

export const autonomousSourcingFitJudgeNiceToHaveIdPattern = /^n[0-9]{1,2}$/u;

/** One trimmed, control-free line. */
function isSingleLine(value: string): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

const mustHaveIdSchema = z
  .string()
  .regex(autonomousSourcingJudgeMustHaveIdPattern);
const niceToHaveIdSchema = z
  .string()
  .regex(autonomousSourcingFitJudgeNiceToHaveIdPattern);
const antiPatternIdSchema = z
  .string()
  .regex(autonomousSourcingJudgeAntiPatternIdPattern);

/** An excerpt of the profile. It may run across a line break, so it is not a wire literal. */
const quoteSchema = z.string().min(1).max(limits.quoteLength);

const lineSchema = (maximum: number) =>
  z
    .string()
    .max(maximum)
    .refine(isSingleLine, "A line must be one trimmed line.");

export const autonomousSourcingFitJudgeOutputSchema = z
  .object({
    antiPatterns: z
      .array(
        z
          .object({
            id: antiPatternIdSchema,
            quotes: z.array(quoteSchema).min(1).max(limits.quotesMaximum),
          })
          .strict(),
      )
      .max(limits.antiPatternsMaximum),
    confidence: z.enum(autonomousSourcingFitConfidences),
    mustHaves: z
      .array(
        z
          .object({
            basis: z.enum(autonomousSourcingFitBases),
            id: mustHaveIdSchema,
            inference: lineSchema(limits.inferenceLength).nullable(),
            quotes: z.array(quoteSchema).max(limits.quotesMaximum),
            reading: z.enum(autonomousSourcingReadings),
          })
          .strict(),
      )
      .max(limits.mustHavesMaximum),
    niceToHaves: z
      .array(
        z
          .object({
            id: niceToHaveIdSchema,
            quotes: z.array(quoteSchema).max(limits.quotesMaximum),
            reading: z.enum(autonomousSourcingReadings),
          })
          .strict(),
      )
      .max(limits.niceToHavesMaximum),
    reason: lineSchema(limits.reasonLength),
    stillToCheck: lineSchema(limits.stillToCheckLength),
    verdict: z.enum(autonomousSourcingVerdicts),
  })
  .strict();

export type AutonomousSourcingFitJudgeOutput = z.infer<
  typeof autonomousSourcingFitJudgeOutputSchema
>;

const quotesJsonSchema = (minimum: number) =>
  ({
    items: {
      maxLength: limits.quoteLength,
      minLength: 1,
      type: "string",
    },
    maxItems: limits.quotesMaximum,
    minItems: minimum,
    type: "array",
  }) as const;

/**
 * JSON Schema for one profile, sent unchanged to OpenAI in strict mode once a
 * prompt version holds it: every key is required and nothing else is allowed.
 * The Zod boundary above stays authoritative for what the provider returns.
 */
export const autonomousSourcingFitJudgeJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    antiPatterns: {
      items: {
        additionalProperties: false,
        properties: {
          id: { pattern: "^a[0-9]{1,2}$", type: "string" },
          quotes: quotesJsonSchema(1),
        },
        required: ["id", "quotes"],
        type: "object",
      },
      maxItems: limits.antiPatternsMaximum,
      type: "array",
    },
    confidence: {
      enum: [...autonomousSourcingFitConfidences],
      type: "string",
    },
    mustHaves: {
      items: {
        additionalProperties: false,
        properties: {
          basis: { enum: [...autonomousSourcingFitBases], type: "string" },
          id: { pattern: "^m[0-9]{1,2}$", type: "string" },
          inference: {
            maxLength: limits.inferenceLength,
            minLength: 1,
            type: ["string", "null"],
          },
          quotes: quotesJsonSchema(0),
          reading: { enum: [...autonomousSourcingReadings], type: "string" },
        },
        required: ["id", "reading", "basis", "quotes", "inference"],
        type: "object",
      },
      maxItems: limits.mustHavesMaximum,
      type: "array",
    },
    niceToHaves: {
      items: {
        additionalProperties: false,
        properties: {
          id: { pattern: "^n[0-9]{1,2}$", type: "string" },
          quotes: quotesJsonSchema(0),
          reading: { enum: [...autonomousSourcingReadings], type: "string" },
        },
        required: ["id", "reading", "quotes"],
        type: "object",
      },
      maxItems: limits.niceToHavesMaximum,
      type: "array",
    },
    reason: {
      maxLength: limits.reasonLength,
      minLength: 1,
      type: "string",
    },
    stillToCheck: {
      maxLength: limits.stillToCheckLength,
      minLength: 1,
      type: "string",
    },
    verdict: { enum: [...autonomousSourcingVerdicts], type: "string" },
  },
  required: [
    "mustHaves",
    "niceToHaves",
    "antiPatterns",
    "verdict",
    "reason",
    "stillToCheck",
    "confidence",
  ],
  type: "object",
} as const);

/**
 * Parses the model's output for one profile and resolves it with the real
 * protected attribute screen. Output that does not match the schema resolves to
 * `output_invalid` with no repair request, and nothing here throws on model
 * text.
 */
export function resolveAutonomousSourcingFitJudgeOutput(
  output: unknown,
  context: Readonly<{
    brief: AutonomousSourcingFitJudgeBrief;
    /** Every text of the profile the model was given. */
    profileTexts: readonly string[];
    seniorityFit: AutonomousSourcingSeniorityFit | null;
  }>,
): AutonomousSourcingFitResolution {
  const parsed = autonomousSourcingFitJudgeOutputSchema.safeParse(output);
  if (!parsed.success) {
    return Object.freeze({
      invalidReason: "output_invalid",
      outcome: "invalid",
      rejections: Object.freeze([
        Object.freeze({
          code: "output_invalid",
          id: null,
          quote: null,
          section: "answer",
        } as const),
      ]),
    });
  }
  return resolveAutonomousSourcingFitAnswer({
    answer: parsed.data,
    brief: context.brief,
    mentionsProtectedAttribute:
      autonomousSourcingTextMentionsProtectedAttribute,
    profileTexts: context.profileTexts,
    seniorityFit: context.seniorityFit,
  });
}
