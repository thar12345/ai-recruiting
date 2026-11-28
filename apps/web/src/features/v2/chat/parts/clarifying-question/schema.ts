import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const clarifyingQuestionSchema = z.object({
  question: textSchema,
  options: z
    .array(
      z.object({
        label: textSchema,
        sub: textSchema.optional(),
        /** What the chat is asked when this option is chosen. */
        prompt: textSchema,
      }),
    )
    .min(2),
});

export type ClarifyingQuestionData = z.infer<typeof clarifyingQuestionSchema>;

export const clarifyingQuestionSkeleton: V2ChatSkeletonShape = "card";
