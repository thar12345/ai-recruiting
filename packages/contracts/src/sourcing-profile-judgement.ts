import { z } from "zod";

/**
 * F13 (PRO-263). What `sourcing_profile_judgement` v1 is allowed to return:
 * a batch of at most twenty-five profiles, each addressed by an opaque
 * per-batch ref (`p1`..`p25` -- never a name or a UUID, since profiles are
 * identity-stripped before they reach the model), one assessment per
 * supplied judgement criterion by its index, and one concise overall reason.
 *
 * `met`/`partly`/`not`/`not_enough_evidence` is the model's closed verdict
 * vocabulary; `packages/application/src/sourcing-judgement-blend.ts` maps it
 * to a fulfilment fraction, and `criterion_evaluations.outcome` stores it as
 * matched/partial/missed/unknown.
 */
export const sourcingProfileJudgementVerdicts = Object.freeze([
  "met",
  "partly",
  "not",
  "not_enough_evidence",
] as const);

export type SourcingProfileJudgementVerdict =
  (typeof sourcingProfileJudgementVerdicts)[number];

/** `p1`..`p25`: the batch-scoped opaque ref every returned assessment is
 * addressed by. Never a name or a UUID -- see `sourcing-profile-projection.ts`. */
export const sourcingProfileJudgementRefPattern = /^p([1-9]|1[0-9]|2[0-5])$/u;

const sourcingProfileJudgementAssessmentSchema = z
  .object({
    criterion: z.number().int().min(0).max(11),
    explanation: z.string().trim().min(1).max(300),
    verdict: z.enum(sourcingProfileJudgementVerdicts),
  })
  .strict();

export const sourcingProfileJudgementOutputSchema = z
  .object({
    profiles: z
      .array(
        z
          .object({
            assessments: z
              .array(sourcingProfileJudgementAssessmentSchema)
              .min(1)
              .max(12),
            reason: z.string().trim().min(1).max(400),
            ref: z.string().regex(sourcingProfileJudgementRefPattern),
          })
          .strict(),
      )
      .min(1)
      .max(25),
  })
  .strict();

export type SourcingProfileJudgementOutput = z.infer<
  typeof sourcingProfileJudgementOutputSchema
>;

/**
 * JSON Schema seeded with prompt version 1
 * (`20260920150000_sourcing_profile_judgement.sql`) and sent unchanged to
 * OpenAI. The runtime Zod boundary above remains authoritative for provider
 * responses; this mirror exists so a test can catch the two drifting.
 */
export const sourcingProfileJudgementJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    profiles: {
      items: {
        additionalProperties: false,
        properties: {
          assessments: {
            items: {
              additionalProperties: false,
              properties: {
                criterion: { maximum: 11, minimum: 0, type: "integer" },
                explanation: { maxLength: 300, minLength: 1, type: "string" },
                verdict: {
                  enum: [...sourcingProfileJudgementVerdicts],
                  type: "string",
                },
              },
              required: ["criterion", "verdict", "explanation"],
              type: "object",
            },
            maxItems: 12,
            minItems: 1,
            type: "array",
          },
          reason: { maxLength: 400, minLength: 1, type: "string" },
          ref: { pattern: "^p([1-9]|1[0-9]|2[0-5])$", type: "string" },
        },
        required: ["ref", "reason", "assessments"],
        type: "object",
      },
      maxItems: 25,
      minItems: 1,
      type: "array",
    },
  },
  required: ["profiles"],
  type: "object",
} as const);

/** `thresholds_version` the database enforces; the blend never emits another. */
export const sourcingProfileJudgementThresholdsVersion = 1 as const;

/** Tier boundaries PRD V1-SRC-8/9 fixes: >=80 tier 1, >=50 tier 2, else 3. */
export const sourcingProfileJudgementTierHighScore = 80 as const;
export const sourcingProfileJudgementTierMidScore = 50 as const;
