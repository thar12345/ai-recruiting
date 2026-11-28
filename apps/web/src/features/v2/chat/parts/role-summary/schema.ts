import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const roleSummarySchema = z.object({
  roleId: roleIdSchema,
  status: z.enum(["active", "paused", "draft"]),
  approvedThisWeek: countSchema,
  weeklyTarget: countSchema,
});

export type RoleSummaryData = z.infer<typeof roleSummarySchema>;

export const roleSummarySkeleton: V2ChatSkeletonShape = "card";
