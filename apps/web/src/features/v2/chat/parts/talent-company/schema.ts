import { z } from "zod";

import {
  scoreSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const talentCompanySchema = z.object({
  name: textSchema,
  openness: scoreSchema,
  signals: z.array(
    z.object({
      title: textSchema,
      strength: z.enum(["low", "medium", "high"]),
      source: textSchema,
    }),
  ),
});

export type TalentCompanyData = z.infer<typeof talentCompanySchema>;

export const talentCompanySkeleton: V2ChatSkeletonShape = "card";
