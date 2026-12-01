import {
  autonomousSourcingMoveBand,
  autonomousSourcingMoveDirections,
  checkAutonomousSourcingMoveFactors,
  findPersonalDataMatches,
  type AutonomousSourcingMoveBand,
  type AutonomousSourcingMoveFact,
  type AutonomousSourcingMoveFactor,
  type AutonomousSourcingMoveReadInvalidReason,
} from "@provena/domain";
import { z } from "zod";

import { autonomousSourcingTextMentionsProtectedAttribute } from "./autonomous-sourcing-protected-attribute.ts";

/**
 * What the willingness read may return for one person: a score from 0 to 100 for how likely the
 * person is to move, up to five factors that each cite one fact the model was given and say whether
 * it makes a move more or less likely, and a one-line summary. The model never returns a band: code
 * computes it from the score. Output that does not match exactly is invalid. What valid output is
 * worth is decided in code afterwards (`resolveAutonomousSourcingMoveReadOutput`): a factor that
 * cites a fact that was not supplied is dropped, and an answer whose text names a protected
 * attribute or personal data is refused whole.
 */

export const autonomousSourcingMoveReadLimits = Object.freeze({
  factIdLength: 3,
  factorsMaximum: 5,
  noteLength: 160,
  scoreMaximum: 100,
  summaryLength: 200,
});

const limits = autonomousSourcingMoveReadLimits;

/** One trimmed, control-free line. */
function isSingleLine(value: string): boolean {
  return (
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

const lineSchema = (maximum: number) =>
  z
    .string()
    .max(maximum)
    .refine(isSingleLine, "A line must be one trimmed line.");

export const autonomousSourcingMoveReadOutputSchema = z
  .object({
    factors: z
      .array(
        z
          .object({
            // An id the model invents is dropped by the factor check; it does not spoil the answer.
            direction: z.enum(autonomousSourcingMoveDirections),
            factId: z.string().max(limits.factIdLength),
            note: lineSchema(limits.noteLength),
          })
          .strict(),
      )
      .min(1)
      .max(limits.factorsMaximum),
    score: z.number().int().min(0).max(limits.scoreMaximum),
    summary: lineSchema(limits.summaryLength),
  })
  .strict();

export type AutonomousSourcingMoveReadOutput = z.infer<
  typeof autonomousSourcingMoveReadOutputSchema
>;

/**
 * JSON Schema for one person, sent unchanged to OpenAI in strict mode once a prompt version holds
 * it: every key is required, nothing else is allowed and no property is nullable. The Zod boundary
 * above stays authoritative for what the provider returns.
 */
export const autonomousSourcingMoveReadJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    factors: {
      items: {
        additionalProperties: false,
        properties: {
          direction: {
            enum: [...autonomousSourcingMoveDirections],
            type: "string",
          },
          factId: { maxLength: limits.factIdLength, type: "string" },
          note: {
            maxLength: limits.noteLength,
            minLength: 1,
            type: "string",
          },
        },
        required: ["factId", "direction", "note"],
        type: "object",
      },
      maxItems: limits.factorsMaximum,
      minItems: 1,
      type: "array",
    },
    score: { maximum: limits.scoreMaximum, minimum: 0, type: "integer" },
    summary: {
      maxLength: limits.summaryLength,
      minLength: 1,
      type: "string",
    },
  },
  required: ["score", "factors", "summary"],
  type: "object",
} as const);

export type AutonomousSourcingMoveReadResolution =
  | Readonly<{
      status: "scored";
      score: number;
      band: AutonomousSourcingMoveBand;
      factors: readonly AutonomousSourcingMoveFactor[];
      summary: string;
      /** How many factors the check dropped: they cited nothing supplied, or repeated a citation. */
      droppedFactorCount: number;
    }>
  | Readonly<{
      status: "invalid";
      invalidReason: AutonomousSourcingMoveReadInvalidReason;
    }>;

function invalid(
  invalidReason: AutonomousSourcingMoveReadInvalidReason,
): AutonomousSourcingMoveReadResolution {
  return Object.freeze({ invalidReason, status: "invalid" });
}

/**
 * Parses the model's output for one person and resolves it with the real screens. Nothing here
 * throws on model text, and an answer is final: a rejected answer is stored invalid and never asked
 * again.
 */
export function resolveAutonomousSourcingMoveReadOutput(
  output: unknown,
  facts: readonly Pick<AutonomousSourcingMoveFact, "id">[],
): AutonomousSourcingMoveReadResolution {
  const parsed = autonomousSourcingMoveReadOutputSchema.safeParse(output);
  if (!parsed.success) return invalid("output_invalid");
  const { factors, score, summary } = parsed.data;
  const texts = [summary, ...factors.map((factor) => factor.note)];
  if (texts.some(autonomousSourcingTextMentionsProtectedAttribute)) {
    return invalid("protected_attribute");
  }
  if (texts.some((text) => findPersonalDataMatches(text).length > 0)) {
    return invalid("personal_data");
  }
  const checked = checkAutonomousSourcingMoveFactors(factors, facts);
  if (checked.kept.length === 0) return invalid("no_valid_factor");
  return Object.freeze({
    band: autonomousSourcingMoveBand(score),
    droppedFactorCount: checked.droppedCount,
    factors: Object.freeze(
      checked.kept.map((factor) =>
        Object.freeze({
          direction: factor.direction,
          factId: factor.factId,
          note: factor.note,
        }),
      ),
    ),
    score,
    status: "scored",
    summary,
  });
}
