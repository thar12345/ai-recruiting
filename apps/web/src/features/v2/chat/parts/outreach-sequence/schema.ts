import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const outreachSequenceSchema = z.object({
  roleId: roleIdSchema,
  status: z.enum(["approved", "awaitingApproval"]),
  steps: z
    .array(
      z.object({
        subject: textSchema,
        body: textSchema,
        delayDays: countSchema,
      }),
    )
    .min(1),
});

export type OutreachSequenceData = z.infer<typeof outreachSequenceSchema>;

export const outreachSequenceSkeleton: V2ChatSkeletonShape = "list";
