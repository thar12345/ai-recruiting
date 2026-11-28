import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

/**
 * Lower-case words joined by hyphens. A proposal id is built from these, and
 * the chat's proposal ids hold letters and hyphens only.
 */
const candidateIdSchema = z.string().regex(/^[a-z]+(?:-[a-z]+)*$/u);

export const reviewBatchSchema = z
  .object({
    roleId: roleIdSchema,
    /** Empty means nobody is waiting for review. */
    candidates: z.array(
      z
        .object({
          id: candidateIdSchema,
          name: textSchema,
          headline: textSchema,
          mustHavesMet: countSchema,
          mustHavesTotal: countSchema.min(1),
          verdict: z.enum(["strong", "maybe", "secondLook"]),
        })
        .refine(
          (candidate) => candidate.mustHavesMet <= candidate.mustHavesTotal,
        ),
    ),
  })
  .refine(
    ({ candidates }) =>
      new Set(candidates.map(({ id }) => id)).size === candidates.length,
  );

export type ReviewBatchData = z.infer<typeof reviewBatchSchema>;

export const reviewBatchSkeleton: V2ChatSkeletonShape = "list";
