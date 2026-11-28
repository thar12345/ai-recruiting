import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

/**
 * The four fields the contract fixes: `proposalId`, `title`, `changes` and
 * `quote`. A ticket may add optional fields but never rename or remove these.
 */
export const confirmationSchema = z.object({
  proposalId: textSchema,
  title: textSchema,
  changes: z.array(textSchema).min(1),
  quote: textSchema.optional(),
});

export type ConfirmationData = z.infer<typeof confirmationSchema>;

export const confirmationSkeleton: V2ChatSkeletonShape = "card";
