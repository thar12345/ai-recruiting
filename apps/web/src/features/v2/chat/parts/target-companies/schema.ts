import { z } from "zod";

import {
  roleIdSchema,
  scoreSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const targetCompaniesSchema = z.object({
  roleId: roleIdSchema,
  companies: z.array(
    z.object({ name: textSchema, why: textSchema, openness: scoreSchema }),
  ),
});

export type TargetCompaniesData = z.infer<typeof targetCompaniesSchema>;

export const targetCompaniesSkeleton: V2ChatSkeletonShape = "list";
