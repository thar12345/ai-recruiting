import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const reviewBatchSchema = z.object({
  roleId: roleIdSchema,
  candidates: z.array(
    z
      .object({
        id: textSchema,
        name: textSchema,
        headline: textSchema,
        mustHavesMet: countSchema,
        mustHavesTotal: countSchema,
        verdict: z.enum(["strong", "maybe", "secondLook"]),
      })
      .refine(
        (candidate) => candidate.mustHavesMet <= candidate.mustHavesTotal,
      ),
  ),
});

export type ReviewBatchData = z.infer<typeof reviewBatchSchema>;

export const reviewBatchSkeleton: V2ChatSkeletonShape = "list";
