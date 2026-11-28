import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const jobProgressSchema = z.object({
  title: textSchema,
  status: z.enum(["running", "completed", "failed"]),
  steps: z
    .array(
      z.object({
        label: textSchema,
        status: z.enum(["done", "inProgress", "pending", "failed"]),
        note: textSchema.optional(),
      }),
    )
    .min(1),
});

export type JobProgressData = z.infer<typeof jobProgressSchema>;

export const jobProgressSkeleton: V2ChatSkeletonShape = "list";
