import { z } from "zod";

import {
  roleIdSchema,
  textSchema,
  v2ChatTargetSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const needsYouDigestSchema = z.object({
  roleId: roleIdSchema,
  /** May be empty: nothing needs the person. */
  items: z.array(
    z.object({
      title: textSchema,
      reason: textSchema,
      urgent: z.boolean(),
      target: v2ChatTargetSchema,
    }),
  ),
});

export type NeedsYouDigestData = z.infer<typeof needsYouDigestSchema>;

export const needsYouDigestSkeleton: V2ChatSkeletonShape = "list";
