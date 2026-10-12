import { z } from "zod";

import { sourcingProfileJudgementVerdicts } from "./sourcing-profile-judgement.ts";

/**
 * PRO-351. A Member's calibration label for one sampled profile: a verdict for
 * every judgement criterion of the strategy version the profile was judged
 * under, one overall answer to whether the Member would approve the profile for
 * the Role, and an optional note. The verdicts use the judge's own vocabulary.
 * Whether the criteria are exactly those of the version is known only to the
 * database, which refuses a set that differs.
 *
 * `private.sample_criterion_verdicts_v1_valid` is the database's mirror of the
 * criterion schemas below; change both together.
 */
export const sourcingSampleLabelNoteMaxLength = 2000;

/** The most judgement criteria a strategy version carries, so the most verdicts
 * a label holds. */
export const sourcingSampleCriterionVerdictsMaximum = 12;

export const sourcingSampleCriterionVerdictSchema = z
  .object({
    strategyCriterionId: z.uuid(),
    verdict: z.enum(sourcingProfileJudgementVerdicts),
  })
  .strict();

export const sourcingSampleCriterionVerdictsSchema = z
  .array(sourcingSampleCriterionVerdictSchema)
  .max(sourcingSampleCriterionVerdictsMaximum)
  .superRefine((verdicts, context) => {
    const seen = new Set<string>();
    for (const [index, entry] of verdicts.entries()) {
      const id = entry.strategyCriterionId.toLowerCase();
      if (seen.has(id)) {
        context.addIssue({
          code: "custom",
          message: "A criterion can be given one verdict.",
          path: [index, "strategyCriterionId"],
        });
      }
      seen.add(id);
    }
  });

export const sourcingSampleLabelSchema = z
  .object({
    sampleId: z.uuid(),
    strategyVersionId: z.uuid(),
    criterionVerdicts: sourcingSampleCriterionVerdictsSchema,
    overallWouldApprove: z.boolean(),
    note: z
      .string()
      .trim()
      .min(1)
      .max(sourcingSampleLabelNoteMaxLength)
      .nullable(),
  })
  .strict();

export type SourcingSampleCriterionVerdict = z.infer<
  typeof sourcingSampleCriterionVerdictSchema
>;
export type SourcingSampleLabel = z.infer<typeof sourcingSampleLabelSchema>;
