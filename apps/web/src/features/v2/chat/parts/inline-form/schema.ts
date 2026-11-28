import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const inlineFormSchema = z.object({
  title: textSchema,
  fields: z
    .array(
      z.object({
        key: textSchema,
        label: textSchema,
        required: z.boolean(),
        value: z.string().optional(),
        placeholder: textSchema.optional(),
      }),
    )
    .min(1),
  submitLabel: textSchema,
});

export type InlineFormData = z.infer<typeof inlineFormSchema>;

export const inlineFormSkeleton: V2ChatSkeletonShape = "card";
