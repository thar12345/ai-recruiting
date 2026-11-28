import { z } from "zod";

import {
  textSchema,
  v2ChatTargetSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

const resultListItemSchema = z
  .object({
    title: textSchema,
    sub: textSchema.optional(),
    /** Where the row's "Open" link goes. */
    target: v2ChatTargetSchema.optional(),
    /** A prompt the row's "Ask this" button sends. */
    ask: textSchema.optional(),
  })
  .refine((item) => item.target === undefined || item.ask === undefined, {
    message: "A row opens a screen or asks a prompt, not both",
  });

export const resultListSchema = z.object({
  title: textSchema.optional(),
  items: z.array(resultListItemSchema).min(1),
});

export type ResultListData = z.infer<typeof resultListSchema>;

export const resultListSkeleton: V2ChatSkeletonShape = "list";
