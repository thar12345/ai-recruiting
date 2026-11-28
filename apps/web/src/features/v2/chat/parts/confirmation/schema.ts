import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

/**
 * The four fields the contract fixes: `proposalId`, `title`, `changes` and
 * `quote`. A ticket may add optional fields but never rename or remove these.
 * The id is `<kind slug>.<name>`, the form every scripted proposal uses.
 */
export const confirmationSchema = z.object({
  proposalId: textSchema.regex(/^[a-z-]+\.[a-z0-9-]+$/u),
  title: textSchema,
  changes: z.array(textSchema).min(1),
  quote: textSchema.optional(),
});

export type ConfirmationData = z.infer<typeof confirmationSchema>;

export const confirmationSkeleton: V2ChatSkeletonShape = "card";
