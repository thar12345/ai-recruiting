import {
  autonomousSourcingReadings,
  autonomousSourcingVerdicts,
} from "@provena/domain";
import { z } from "zod";

import { autonomousSourcingTextMentionsProtectedAttribute } from "./autonomous-sourcing-protected-attribute.ts";

/**
 * PRO-635. What the autonomous sourcing judge is allowed to return for one batch
 * of profiles: a reading for each must-have, the anti-patterns it found, a
 * verdict and a one-sentence reason. The model sees short ids (`p1`, `m1`, `a1`)
 * and never a person, result or Role Brain item identifier; code maps them back.
 *
 * Output that does not match exactly is invalid, never repaired. What the output
 * is worth is decided in code afterwards (`boundAutonomousVerdict`).
 */

export const autonomousSourcingJudgementLimits = Object.freeze({
  antiPatternsMaximum: 20,
  evidenceLength: 300,
  mustHavesMaximum: 20,
  profilesMaximum: 8,
  reasonLength: 300,
});

const limits = autonomousSourcingJudgementLimits;

/**
 * The version of the profile projection the judge is given. Any change to what
 * the judge sees of a profile bumps it, and each judgement stores it. Version 1
 * is `toJudgeProfile` with no employer description and school dates removed.
 */
export const autonomousJudgeProfileProjectionVersion = 1 as const;

export const autonomousSourcingJudgeRefPattern = /^p[1-8]$/u;
export const autonomousSourcingJudgeMustHaveIdPattern = /^m[0-9]{1,2}$/u;
export const autonomousSourcingJudgeAntiPatternIdPattern = /^a[0-9]{1,2}$/u;

/** One trimmed, control-free line. */
function isSingleLine(value: string): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

const refSchema = z.string().regex(autonomousSourcingJudgeRefPattern);
const mustHaveIdSchema = z
  .string()
  .regex(autonomousSourcingJudgeMustHaveIdPattern);
const antiPatternIdSchema = z
  .string()
  .regex(autonomousSourcingJudgeAntiPatternIdPattern);

/** An excerpt of the profile. It may run across a line break, so it is not a wire literal. */
const evidenceSchema = z.string().min(1).max(limits.evidenceLength);

const reasonSchema = z
  .string()
  .max(limits.reasonLength)
  .refine(isSingleLine, "A reason must be one trimmed line.");

export const autonomousSourcingJudgeOutputSchema = z
  .object({
    profiles: z
      .array(
        z
          .object({
            antiPatterns: z
              .array(
                z
                  .object({
                    evidence: evidenceSchema,
                    id: antiPatternIdSchema,
                  })
                  .strict(),
              )
              .max(limits.antiPatternsMaximum),
            mustHaves: z
              .array(
                z
                  .object({
                    evidence: evidenceSchema.nullable(),
                    id: mustHaveIdSchema,
                    reading: z.enum(autonomousSourcingReadings),
                  })
                  .strict(),
              )
              .max(limits.mustHavesMaximum),
            reason: reasonSchema,
            ref: refSchema,
            verdict: z.enum(autonomousSourcingVerdicts),
          })
          .strict(),
      )
      .min(1)
      .max(limits.profilesMaximum),
  })
  .strict();

export type AutonomousSourcingJudgeOutput = z.infer<
  typeof autonomousSourcingJudgeOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 1 and sent unchanged to OpenAI in
 * strict mode: every key is required and nothing else is allowed. The Zod
 * boundary above stays authoritative for what the provider returns.
 */
export const autonomousSourcingJudgeJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    profiles: {
      items: {
        additionalProperties: false,
        properties: {
          antiPatterns: {
            items: {
              additionalProperties: false,
              properties: {
                evidence: {
                  maxLength: limits.evidenceLength,
                  minLength: 1,
                  type: "string",
                },
                id: { pattern: "^a[0-9]{1,2}$", type: "string" },
              },
              required: ["id", "evidence"],
              type: "object",
            },
            maxItems: limits.antiPatternsMaximum,
            type: "array",
          },
          mustHaves: {
            items: {
              additionalProperties: false,
              properties: {
                evidence: {
                  maxLength: limits.evidenceLength,
                  minLength: 1,
                  type: ["string", "null"],
                },
                id: { pattern: "^m[0-9]{1,2}$", type: "string" },
                reading: {
                  enum: [...autonomousSourcingReadings],
                  type: "string",
                },
              },
              required: ["id", "reading", "evidence"],
              type: "object",
            },
            maxItems: limits.mustHavesMaximum,
            type: "array",
          },
          reason: {
            maxLength: limits.reasonLength,
            minLength: 1,
            type: "string",
          },
          ref: { pattern: "^p[1-8]$", type: "string" },
          verdict: { enum: [...autonomousSourcingVerdicts], type: "string" },
        },
        required: ["ref", "mustHaves", "antiPatterns", "verdict", "reason"],
        type: "object",
      },
      maxItems: limits.profilesMaximum,
      minItems: 1,
      type: "array",
    },
  },
  required: ["profiles"],
  type: "object",
} as const);

/** A must-have reading as stored in `must_have_readings_json`: exactly these keys. */
export const autonomousSourcingMustHaveReadingSchema = z
  .object({
    evidence: z.string().min(1).max(limits.evidenceLength).nullable(),
    modelReading: z.enum(autonomousSourcingReadings),
    reading: z.enum(autonomousSourcingReadings),
    stableKey: z.string().min(1).max(200),
  })
  .strict();

/** An anti-pattern hit as stored in `anti_patterns_json`: exactly these keys. */
export const autonomousSourcingAntiPatternHitSchema = z
  .object({
    evidence: z.string().min(1).max(limits.evidenceLength),
    stableKey: z.string().min(1).max(200),
  })
  .strict();

/**
 * Why an answer for one result was not kept: the closed set the judgements
 * table's invalid_reason check holds.
 */
export const autonomousSourcingJudgementInvalidReasons = Object.freeze([
  "output_invalid",
  "missing_from_answer",
  "must_have_coverage",
  "unknown_anti_pattern",
  "protected_attribute",
] as const);

export type AutonomousSourcingJudgementInvalidReason =
  (typeof autonomousSourcingJudgementInvalidReasons)[number];

export type AutonomousSourcingJudgementProtectedAttributeFinding = Readonly<{
  path: "reason";
}>;

/**
 * The one place the engine decides that a judge's reason states or asks for a
 * protected attribute. It is the screen a Role's learnings pass: age and gender
 * through the chat sourcing check, then race and ethnicity, religion, disability,
 * sexual orientation, pregnancy and marital or family status. Nationality and
 * language are not on it. Like the age and gender check it leans to refusing, so
 * a reason that shares a word with a category ("maternity cover") is refused and
 * the person is left unjudged. Evidence is not screened: it is an excerpt of a
 * profile that was scrubbed before it was stored.
 */
export function autonomousSourcingJudgementProtectedAttributeFindings(
  reason: string,
): readonly AutonomousSourcingJudgementProtectedAttributeFinding[] {
  return Object.freeze(
    autonomousSourcingTextMentionsProtectedAttribute(reason)
      ? [{ path: "reason" as const }]
      : [],
  );
}
