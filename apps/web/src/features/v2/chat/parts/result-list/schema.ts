import { z } from "zod";

import {
  textSchema,
  v2ChatTargetSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const resultListSchema = z.object({
  title: textSchema.optional(),
  items: z
    .array(
      z.object({
        title: textSchema,
        sub: textSchema,
        target: v2ChatTargetSchema.optional(),
        /** A prompt the "Ask this" button sends. */
        ask: textSchema.optional(),
      }),
    )
    .min(1),
});

export type ResultListData = z.infer<typeof resultListSchema>;

export const resultListSkeleton: V2ChatSkeletonShape = "list";
