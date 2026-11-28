import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const candidateProfileSchema = z.object({
  name: textSchema,
  headline: textSchema,
  verdict: z.enum(["strong", "maybe", "secondLook"]),
  mustHaves: z.array(
    z.object({
      label: textSchema,
      status: z.enum(["met", "unclear", "notMet"]),
      quote: textSchema,
    }),
  ),
});

export type CandidateProfileData = z.infer<typeof candidateProfileSchema>;

export const candidateProfileSkeleton: V2ChatSkeletonShape = "card";
