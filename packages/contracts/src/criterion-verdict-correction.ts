import { z } from "zod";

import { sourcingProfileJudgementVerdicts } from "./sourcing-profile-judgement.ts";

/**
 * PRO-347. A Member's disagreement with the judge about one criterion of one
 * candidate, submitted with the Approve or Reject decision it was made on. The
 * verdict is in the judge's own vocabulary. Only a disagreement is stored, so
 * a correction that repeats the judge's verdict is refused by the database,
 * which alone knows what the judge said.
 *
 * `private.criterion_corrections_v1_valid` is the database's mirror of the
 * schemas below; change both together.
 */
export const criterionVerdictCorrectionNoteMaxLength = 2000;

/** The most judgement criteria a strategy version carries, so the most a
 * decision can correct. */
export const criterionVerdictCorrectionsMaximum = 12;

export const criterionVerdictCorrectionSchema = z
  .object({
    criterionEvaluationId: z.uuid(),
    humanVerdict: z.enum(sourcingProfileJudgementVerdicts),
    note: z
      .string()
      .trim()
      .min(1)
      .max(criterionVerdictCorrectionNoteMaxLength)
      .nullable(),
  })
  .strict();

export const criterionVerdictCorrectionsSchema = z
  .array(criterionVerdictCorrectionSchema)
  .max(criterionVerdictCorrectionsMaximum)
  .superRefine((corrections, context) => {
    const seen = new Set<string>();
    for (const [index, correction] of corrections.entries()) {
      const id = correction.criterionEvaluationId.toLowerCase();
      if (seen.has(id)) {
        context.addIssue({
          code: "custom",
          message: "A criterion can be corrected once.",
          path: [index, "criterionEvaluationId"],
        });
      }
      seen.add(id);
    }
  });

export type CriterionVerdictCorrection = z.infer<
  typeof criterionVerdictCorrectionSchema
>;
