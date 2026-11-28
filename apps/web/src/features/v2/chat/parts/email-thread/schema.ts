import { z } from "zod";

import {
  epochMsSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const emailThreadSchema = z.object({
  candidateName: textSchema,
  label: z.enum(["interested", "question", "other"]),
  messages: z
    .array(
      z.object({
        sender: z.enum(["us", "candidate", "ai"]),
        body: textSchema,
        sentAt: epochMsSchema,
      }),
    )
    .min(1),
});

export type EmailThreadData = z.infer<typeof emailThreadSchema>;

export const emailThreadSkeleton: V2ChatSkeletonShape = "list";
