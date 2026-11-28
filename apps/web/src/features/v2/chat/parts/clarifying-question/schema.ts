import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const clarifyingQuestionSchema = z
  .object({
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
      .min(2)
      .max(8),
  })
  .superRefine(({ options }, context) => {
    for (const field of ["label", "prompt"] as const) {
      const seen = new Set<string>();

      options.forEach((option, index) => {
        const value = option[field].toLowerCase();

        if (seen.has(value)) {
          context.addIssue({
            code: "custom",
            message: `Option ${field}s must be unique`,
            path: ["options", index, field],
          });
        }
        seen.add(value);
      });
    }
  });

export type ClarifyingQuestionData = z.infer<typeof clarifyingQuestionSchema>;

export const clarifyingQuestionSkeleton: V2ChatSkeletonShape = "card";
