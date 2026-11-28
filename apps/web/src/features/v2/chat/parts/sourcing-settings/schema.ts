import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const sourcingSettingsSchema = z.object({
  roleId: roleIdSchema,
  enabled: z.boolean(),
  approvalsPerCycle: countSchema,
  weeklySpendCapUsd: countSchema,
  /** The proposal the "Review a change" button opens, when one is offered. */
  proposalId: textSchema.optional(),
});

export type SourcingSettingsData = z.infer<typeof sourcingSettingsSchema>;

export const sourcingSettingsSkeleton: V2ChatSkeletonShape = "card";
