import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

/** The longest wait between two steps, in days. */
export const outreachSequenceMaxDelayDays = 30;

const stepSchema = z.object({
  subject: textSchema,
  /** Paragraphs separated by a blank line. Placeholders stay as written. */
  body: textSchema,
  delayDays: countSchema.max(outreachSequenceMaxDelayDays),
});

const sequenceFields = {
  roleId: roleIdSchema,
  version: z.number().int().min(1),
  steps: z.array(stepSchema).min(1).max(5),
};

/**
 * An approved sequence is sending. An awaiting one names the proposal that
 * approves it, so the card can show the approval once it is confirmed.
 * Step 1 goes out first; every later step waits at least a day.
 */
export const outreachSequenceSchema = z
  .discriminatedUnion("status", [
    z.object({ ...sequenceFields, status: z.literal("approved") }),
    z.object({
      ...sequenceFields,
      status: z.literal("awaitingApproval"),
      proposalId: textSchema,
    }),
  ])
  .superRefine((data, context) => {
    data.steps.forEach((step, index) => {
      const valid = index === 0 ? step.delayDays === 0 : step.delayDays >= 1;

      if (!valid) {
        context.addIssue({
          code: "custom",
          message:
            index === 0
              ? "The first step is sent first."
              : "A later step waits at least one day.",
          path: ["steps", index, "delayDays"],
        });
      }
    });
  });

export type OutreachSequenceData = z.infer<typeof outreachSequenceSchema>;

export const outreachSequenceSkeleton: V2ChatSkeletonShape = "card";
